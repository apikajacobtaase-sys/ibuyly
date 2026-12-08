 import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { NextResponse } from "next/server";
import { z } from "zod";

export async function GET() {
  try {
    const { error } = await requireAdmin();
    if (error) return error;

    const products = await db.product.findMany({
      where: {
        status: "PENDING_REVIEW",
      },
      include: {
        seller: {
          select: {
            businessName: true,
          },
        },
        category: {
          select: {
            id: true,
            name: true,
          },
        },
        variants: {
          include: {
            sellerOffers: {
              select: {
                id: true,
                sellerId: true,
                storeId: true,
                price: true,
                stockQuantity: true,
                sellerSku: true,
                status: true,
              },
            },
          },
        },
        images: {
          orderBy: {
            sortOrder: "asc",
          },
        },
      },
      orderBy: {
        createdAt: "asc",
      },
      take: 100,
    });

    return NextResponse.json({
      submissions: products.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => ({
          ...variant,
          price: Number(variant.price),
          compareAtPrice: variant.compareAtPrice
            ? Number(variant.compareAtPrice)
            : null,
          costPrice: variant.costPrice
            ? Number(variant.costPrice)
            : null,
          sellerOffers: variant.sellerOffers.map((offer) => ({
            ...offer,
            price: Number(offer.price),
          })),
        })),
      })),
    });
  } catch (error) {
    console.error("Admin submissions GET error:", error);

    return NextResponse.json(
      { error: "Failed to retrieve product submissions." },
      { status: 500 }
    );
  }
}

const ReviewSchema = z.discriminatedUnion("action", [
  z.object({
    productId: z.string().cuid(),
    action: z.literal("APPROVE"),
  }),
  z.object({
    productId: z.string().cuid(),
    action: z.literal("REJECT"),
    reason: z.string().trim().min(5).max(2000),
  }),
]);

export async function PATCH(req: Request) {
  try {
    const { user, error } = await requireAdmin();
    if (error) return error;

    if (!user) {
      return NextResponse.json(
        { error: "Unauthorized." },
        { status: 401 }
      );
    }

    const validation = ReviewSchema.safeParse(await req.json());

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid review information.",
          details: validation.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const data = validation.data;

    const result = await db.$transaction(
      async (tx) => {
        const product = await tx.product.findUnique({
          where: {
            id: data.productId,
          },
          include: {
            variants: {
              include: {
                sellerOffers: true,
              },
            },
          },
        });

        if (!product) {
          throw new Error("PRODUCT_NOT_FOUND");
        }

        if (product.status !== "PENDING_REVIEW") {
          throw new Error("PRODUCT_ALREADY_REVIEWED");
        }

        if (!product.submittedBySellerId) {
          throw new Error("SUBMISSION_SELLER_MISSING");
        }

        // Historical submissions without an originating store
        // must not be assigned to an arbitrary store.
        if (!product.submissionStoreId) {
          throw new Error("INVALID_SUBMISSION_STORE");
        }

        const submissionStoreId = product.submissionStoreId;

        // Verify that the recorded originating store belongs
        // to the seller who submitted this product.
        const submissionStore = await tx.store.findFirst({
          where: {
            id: submissionStoreId,
            sellerId: product.submittedBySellerId,
          },
          select: {
            id: true,
          },
        });

        if (!submissionStore) {
          throw new Error("INVALID_SUBMISSION_STORE");
        }

        // Identify only the offers belonging to the originating store.
        const submissionOffers = product.variants.flatMap((variant) =>
          variant.sellerOffers.filter(
            (offer) =>
              offer.sellerId === product.submittedBySellerId &&
              offer.storeId === submissionStoreId
          )
        );

        const offersByVariant = new Map(
          submissionOffers.map((offer) => [offer.variantId, offer])
        );

        const hasInvalidOffers =
          submissionOffers.length !== product.variants.length ||
          offersByVariant.size !== product.variants.length ||
          product.variants.some(
            (variant) => !offersByVariant.has(variant.id)
          );

        if (hasInvalidOffers) {
          throw new Error("INVALID_SUBMISSION_STORE");
        }

        const now = new Date();

        // REJECT SUBMISSION
        if (data.action === "REJECT") {
          await tx.product.update({
            where: {
              id: product.id,
            },
            data: {
              status: "REJECTED",
              reviewNote: data.reason,
              reviewedAt: now,
              reviewedById: user.id,
            },
          });

          await tx.productVariant.updateMany({
            where: {
              productId: product.id,
            },
            data: {
              isActive: false,
            },
          });

          // Pause only offers belonging to the originating store.
          for (const offer of submissionOffers) {
            await tx.sellerOffer.update({
              where: {
                id: offer.id,
                storeId: submissionStoreId,
              },
              data: {
                status: "PAUSED",
              },
            });
          }

          await tx.auditLog.create({
            data: {
              userId: user.id,
              action: "PRODUCT_SUBMISSION_REJECTED",
              resourceType: "Product",
              resourceId: product.id,
              metadata: {
                title: product.title,
                sellerId: product.submittedBySellerId,
                storeId: submissionStoreId,
                reason: data.reason,
              },
            },
          });

          return {
            action: "REJECTED",
            productId: product.id,
            reviewNote: data.reason,
          };
        }

        // Prevent duplicate catalogue products.
        const duplicate = await tx.product.findFirst({
          where: {
            id: { not: product.id },
            categoryId: product.categoryId,
            title: {
              equals: product.title,
              mode: "insensitive",
            },
            status: {
              in: ["ACTIVE", "OUT_OF_STOCK"],
            },
          },
          select: {
            id: true,
            title: true,
          },
        });

        if (duplicate) {
          throw new Error("DUPLICATE_CATALOGUE_PRODUCT");
        }

        const totalStock = product.variants.reduce(
          (total, variant) => total + variant.stockQuantity,
          0
        );

        const productStatus =
          totalStock > 0 ? "ACTIVE" : "OUT_OF_STOCK";

        // Approve the shared catalogue product.
        await tx.product.update({
          where: {
            id: product.id,
          },
          data: {
            sellerId: null,
            status: productStatus,
            reviewNote: null,
            reviewedAt: now,
            reviewedById: user.id,
          },
        });

        // Update global variant availability and only the
        // originating store's corresponding seller offer.
        for (const variant of product.variants) {
          const hasStock = variant.stockQuantity > 0;

          await tx.productVariant.update({
            where: {
              id: variant.id,
            },
            data: {
              isActive: hasStock,
            },
          });

          const offer = offersByVariant.get(variant.id);

          if (!offer) {
            throw new Error("INVALID_SUBMISSION_STORE");
          }

          await tx.sellerOffer.update({
            where: {
              id: offer.id,
              storeId: submissionStoreId,
            },
            data: {
              status: hasStock ? "ACTIVE" : "OUT_OF_STOCK",
            },
          });
        }

        await tx.auditLog.create({
          data: {
            userId: user.id,
            action: "PRODUCT_SUBMISSION_APPROVED",
            resourceType: "Product",
            resourceId: product.id,
            metadata: {
              title: product.title,
              sellerId: product.submittedBySellerId,
              storeId: submissionStoreId,
              productStatus,
              totalStock,
            },
          },
        });

        return {
          action: "APPROVED",
          productId: product.id,
          productStatus,
        };
      },
      {
        maxWait: 10000,
        timeout: 20000,
      }
    );

    return NextResponse.json({
      success: true,
      ...result,
    });
  } catch (error: any) {
    console.error("Admin product review error:", error);

    if (error.message === "PRODUCT_NOT_FOUND") {
      return NextResponse.json(
        { error: "Product submission not found." },
        { status: 404 }
      );
    }

    if (error.message === "PRODUCT_ALREADY_REVIEWED") {
      return NextResponse.json(
        { error: "This product has already been reviewed." },
        { status: 409 }
      );
    }

    if (error.message === "DUPLICATE_CATALOGUE_PRODUCT") {
      return NextResponse.json(
        {
          error:
            "A catalogue product with this title and category already exists. Review the existing product before approving this submission.",
        },
        { status: 409 }
      );
    }

    if (
      error.message === "SUBMISSION_SELLER_MISSING" ||
      error.message === "INVALID_SUBMISSION_STORE"
    ) {
      return NextResponse.json(
        {
          error:
            "Invalid seller or store assignment for this submission.",
        },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "Failed to process product review." },
      { status: 500 }
    );
  }
}