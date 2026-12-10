// src/app/api/home/route.ts

import { db } from "@/lib/db";
import { NextResponse } from "next/server";

const eligibleOfferWhere = {
  status: "ACTIVE" as const,
  stockQuantity: { gt: 0 },
  store: {
    isActive: true,
    approvalStatus: "APPROVED" as const,
    seller: {
      isActive: true,
      verificationStatus: "VERIFIED" as const,
    },
  },
};

const availableProductWhere = {
  status: "ACTIVE" as const,
  variants: {
    some: {
      isActive: true,
      sellerOffers: {
        some: eligibleOfferWhere,
      },
    },
  },
};

const availableCategoryWhere = {
  OR: [
    {
      products: {
        some: availableProductWhere,
      },
    },
    {
      children: {
        some: {
          isActive: true,
          products: {
            some: availableProductWhere,
          },
        },
      },
    },
  ],
};

export async function GET() {
  try {
    // 1. Fetch categories with publicly available products.
    const categories = await db.category.findMany({
      where: {
        isActive: true,
        ...availableCategoryWhere,
      },
      take: 6,
      orderBy: { id: "asc" },
    });

    // 2. Fetch Flash Sale products.
    const flashSaleProducts = await db.product.findMany({
      where: availableProductWhere,
      include: {
        variants: {
          where: { isActive: true },
          take: 1,
          include: {
            sellerOffers: {
              where: eligibleOfferWhere,
              orderBy: { price: "asc" },
              take: 1,
              include: {
                store: {
                  select: {
                    name: true,
                    logoUrl: true,
                  },
                },
              },
            },
          },
        },
        images: {
          where: { isPrimary: true },
          take: 1,
        },
      },
      take: 4,
      orderBy: { createdAt: "desc" },
    });

    // 3. Fetch Recommended products.
    const recommendedProducts = await db.product.findMany({
      where: availableProductWhere,
      include: {
        variants: {
          where: { isActive: true },
          take: 1,
          include: {
            sellerOffers: {
              where: eligibleOfferWhere,
              orderBy: { price: "asc" },
              take: 1,
              include: {
                store: {
                  select: {
                    name: true,
                    logoUrl: true,
                  },
                },
              },
            },
          },
        },
        images: {
          where: { isPrimary: true },
          take: 1,
        },
        reviews: {
          select: { rating: true },
        },
      },
      take: 8,
      orderBy: { createdAt: "desc" },
    });

    return NextResponse.json({
      categories,

      flashSaleProducts: flashSaleProducts.map((product) => {
        const variant = product.variants[0];
        const offer = variant?.sellerOffers[0];

        return {
          id: product.id,
          title: product.title,
          slug: product.slug,
          price: offer ? Number(offer.price) : 0,
          compareAtPrice: variant?.compareAtPrice
            ? Number(variant.compareAtPrice)
            : null,
          imageUrl: product.images[0]?.url ?? null,
          sellerName: offer?.store.name ?? null,
          sellerLogoUrl: offer?.store.logoUrl ?? null,
          stockQuantity: offer?.stockQuantity ?? 0,
        };
      }),

      recommendedProducts: recommendedProducts.map((product) => {
        const variant = product.variants[0];
        const offer = variant?.sellerOffers[0];

        const avgRating =
          product.reviews.length > 0
            ? Math.round(
                (product.reviews.reduce(
                  (sum, review) => sum + review.rating,
                  0
                ) /
                  product.reviews.length) *
                  10
              ) / 10
            : null;

        return {
          id: product.id,
          title: product.title,
          slug: product.slug,
          price: offer ? Number(offer.price) : 0,
          compareAtPrice: variant?.compareAtPrice
            ? Number(variant.compareAtPrice)
            : null,
          imageUrl: product.images[0]?.url ?? null,
          sellerName: offer?.store.name ?? null,
          sellerLogoUrl: offer?.store.logoUrl ?? null,
          stockQuantity: offer?.stockQuantity ?? 0,
          avgRating,
          reviewCount: product.reviews.length,
        };
      }),
    });
  } catch (error) {
    console.error("Homepage API error:", error);

    return NextResponse.json(
      { error: "Failed to fetch homepage data" },
      { status: 500 }
    );
  }
}