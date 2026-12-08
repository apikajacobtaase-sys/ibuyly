 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { authorizeSeller } from "@/lib/seller-auth";
import { NextResponse } from "next/server";
import { z } from "zod";
import { randomUUID } from "crypto";

const SubmissionSchema = z.object({
  title: z.string().trim().min(2).max(200),
  description: z.string().trim().min(10).max(10000),
  categoryId: z.string().cuid(),
  price: z.number().positive().finite(),
  stockQuantity: z.number().int().min(0).max(100000),
  sellerSku: z.string().trim().min(2).max(100).optional().or(z.literal("")),
  images: z.array(
    z.object({
      url: z.string().url().refine(
  (value) => {
    try {
      const url = new URL(value);
      return (
        url.protocol === "https:" &&
        url.hostname === "res.cloudinary.com" &&
        url.pathname.includes("/ibuy/product-submissions/")
      );
    } catch {
      return false;
    }
  },
  { message: "Images must be uploaded through iBUY's image uploader." }
),
      altText: z.string().max(300).optional().nullable(),
    })
  ).min(1).max(10),
  aiQualityScore: z.number().int().min(0).max(100).optional(),
  aiSuggestions: z.array(z.string().max(300)).max(5).optional(),
  attributes: z.record(z.string(), z.unknown()).optional(),
  semanticTags: z.array(z.string().min(1).max(60)).max(20).optional(),
});

export async function GET() {
  try {
    const auth = await authorizeSeller("manage_products");

    if (!auth.authorized) return auth.response;

    const offers = await db.sellerOffer.findMany({
      where: { storeId: auth.storeId },
      select: {
        variantId: true,
        id: true,
        status: true,
        price: true,
        stockQuantity: true,
      },
    });

    const variantIds = offers.map((offer) => offer.variantId);

    const products = await db.product.findMany({
      where: {
        submittedBySellerId: auth.sellerId,
        variants: {
          some: {
            id: { in: variantIds },
          },
        },
      },
      select: {
        id: true,
        title: true,
        slug: true,
        status: true,
        reviewNote: true,
        reviewedAt: true,
        createdAt: true,
        category: {
          select: { name: true },
        },
        variants: {
          where: {
            id: { in: variantIds },
          },
          select: {
            id: true,
            sku: true,
            price: true,
            stockQuantity: true,
          },
        },
        images: {
          orderBy: { sortOrder: "asc" },
          select: {
            url: true,
            altText: true,
            isPrimary: true,
          },
        },
      },
      orderBy: { createdAt: "desc" },
    });

    const offersByVariant = new Map(
      offers.map((offer) => [offer.variantId, offer])
    );

    return NextResponse.json({
      submissions: products.map((product) => ({
        ...product,
        variants: product.variants.map((variant) => {
          const offer = offersByVariant.get(variant.id);

          return {
            ...variant,
            price: Number(variant.price),
            sellerOffers: offer
              ? [{
                  ...offer,
                  price: Number(offer.price),
                }]
              : [],
          };
        }),
      })),
    });
  } catch (error) {
    console.error("Seller submissions GET error:", error);

    return NextResponse.json(
      { error: "Failed to retrieve product submissions." },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizeSeller("manage_products");

    if (!auth.authorized) return auth.response;

    const body = await req.json();
    const validation = SubmissionSchema.safeParse(body);

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid product information.",
          details: validation.error.flatten().fieldErrors,
        },
        { status: 400 }
      );
    }

    const {
      title,
      description,
      categoryId,
      price,
      stockQuantity,
      sellerSku,
      images,
      aiQualityScore,
      aiSuggestions,
      attributes,
      semanticTags,
    } = validation.data;

    const category = await db.category.findUnique({
      where: { id: categoryId },
      select: { id: true, isActive: true },
    });

    if (!category || !category.isActive) {
      return NextResponse.json(
        { error: "Please select an active category." },
        { status: 400 }
      );
    }

    const duplicate = await db.product.findFirst({
      where: {
        submittedBySellerId: auth.sellerId,
        categoryId,
        title: { equals: title, mode: "insensitive" },
        status: { in: ["PENDING_REVIEW", "ACTIVE"] },
        variants: {
          some: {
            sellerOffers: {
              some: { storeId: auth.storeId },
            },
          },
        },
      },
      select: { id: true },
    });

    if (duplicate) {
      return NextResponse.json(
        { error: "You have already submitted this product." },
        { status: 409 }
      );
    }

    if (sellerSku) {
      const existingSku = await db.sellerOffer.findFirst({
        where: {
          sellerSku,
          storeId: auth.storeId,
        },
        select: { id: true },
      });

      if (existingSku) {
        return NextResponse.json(
          { error: "This seller SKU is already in use in this store." },
          { status: 409 }
        );
      }
    }

    const slugBase = title
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 150) || "product";

    const slug = `${slugBase}-${randomUUID().slice(0, 8)}`;
    const variantSku = `IBUY-${randomUUID().replace(/-/g, "").slice(0, 16).toUpperCase()}`;

    const normalizedImages = images.map((image, index) => ({
      url: image.url,
      altText: image.altText || null,
      sortOrder: index,
      isPrimary: index === 0,
    }));

    const product = await db.$transaction(async (tx) => {
      const created = await tx.product.create({
        data: {
          sellerId: auth.sellerId,
          submittedBySellerId: auth.sellerId,
          submissionStoreId: auth.storeId,
          title,
          description,
          slug,
          categoryId,
          status: "PENDING_REVIEW",
          aiQualityScore: aiQualityScore ?? null,
          aiSuggestions: aiSuggestions
            ? JSON.stringify(aiSuggestions)
            : null,
          attributes: attributes
            ? (attributes as Prisma.InputJsonValue)
            : undefined,
          semanticTags: semanticTags
            ? (semanticTags as Prisma.InputJsonValue)
            : undefined,
          variants: {
            create: {
              sku: variantSku,
              price,
              stockQuantity,
              isActive: false,
            },
          },
          images: {
            create: normalizedImages,
          },
        },
        include: {
          variants: true,
          images: true,
          category: {
            select: { id: true, name: true },
          },
        },
      });

      const variant = created.variants[0];

      await tx.sellerOffer.create({
        data: {
          sellerId: auth.sellerId,
          storeId: auth.storeId,
          variantId: variant.id,
          price,
          stockQuantity,
          sellerSku: sellerSku || null,
          condition: "NEW",
          status: "PAUSED",
        },
      });

      return created;
    }, {
      maxWait: 10000,
      timeout: 20000,
    });

    return NextResponse.json(
      {
        success: true,
        message: "Product submitted successfully. Awaiting admin review.",
        product,
      },
      { status: 201 }
    );
  } catch (error: any) {
    console.error("Seller product submission error:", error);

    if (error?.code === "P2002") {
      return NextResponse.json(
        { error: "A product SKU or seller SKU already exists." },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { error: "Failed to submit product." },
      { status: 500 }
    );
  }
}