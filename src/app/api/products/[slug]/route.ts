 // src/app/api/products/[slug]/route.ts

import { db } from "@/lib/db";
import { NextResponse } from "next/server";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  try {
    const eligibleOfferFilter = {
      status: "ACTIVE" as const,
      store: {
        isActive: true,
        approvalStatus: "APPROVED" as const,
        seller: {
          isActive: true,
          verificationStatus: "VERIFIED" as const,
        },
      },
    };

    const product = await db.product.findFirst({
      where: {
        slug,
        status: "ACTIVE",
        variants: {
          some: {
            isActive: true,
            sellerOffers: {
              some: eligibleOfferFilter,
            },
          },
        },
      },
      include: {
        images: {
          orderBy: { isPrimary: "desc" },
        },
        variants: {
          where: { isActive: true },
          include: {
            sellerOffers: {
              where: eligibleOfferFilter,
              include: {
                seller: {
                  select: {
                    id: true,
                    businessName: true,
                  },
                },
                store: {
                  select: {
                    id: true,
                    name: true,
                    logoUrl: true,
                    isActive: true,
                    approvalStatus: true,
                  },
                },
              },
              orderBy: { price: "asc" },
            },
          },
        },
        category: {
          select: {
            name: true,
            slug: true,
          },
        },
      },
    });

    if (!product) {
      return NextResponse.json(
        { error: "Product not found" },
        { status: 404 }
      );
    }

    const formattedVariants = product.variants.map((variant) => {
      const offers = variant.sellerOffers.map((offer) => ({
        offerId: offer.id,
        sellerId: offer.seller.id,
        sellerName: offer.seller.businessName,
        storeId: offer.store.id,
        storeName: offer.store.name,
        storeLogoUrl: offer.store.logoUrl,
        price: Number(offer.price),
        stockQuantity: offer.stockQuantity,
        status: offer.status,
      }));

      return {
        id: variant.id,
        name: variant.sku || "Default Variant",
        basePrice: parseFloat(variant.price.toString()),
        offers,
      };
    });

    return NextResponse.json({
      product: {
        id: product.id,
        title: product.title,
        slug: product.slug,
        description: product.description,
        images: product.images.map((image) => image.url),
        variants: formattedVariants,
        category: product.category,
      },
    });
  } catch (error) {
    console.error("Product details API error:", error);

    return NextResponse.json(
      { error: "Failed to fetch product" },
      { status: 500 }
    );
  }
}