 import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import { extractBudget, isWithinBudget } from "@/lib/concierge-ranking";
import {
  generateComparisonAnalysis,
  resolveComparisonProducts,
} from "@/lib/concierge-ai";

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

const eligibleProductWhere = {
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

export async function POST(req: Request) {
  try {
    const body = await req.json();
    let productIds = body?.productIds;
    let comparisonCriteria: string[] = [];

    // Natural-language product discovery
    if (typeof body?.message === "string") {
      const message = body.message.trim();
      const budget = extractBudget(message);

      if (!message || message.length > 1000) {
        return NextResponse.json(
          { error: "Enter a valid comparison request." },
          { status: 400 }
        );
      }

      const stopWords = new Set([
        "compare", "between", "with", "and", "the", "for",
        "find", "best", "show", "me", "please", "want",
        "would", "like", "products", "product", "based",
        "on", "under", "below", "above", "around", "gh",
        "ghc", "need", "looking", "search", "get", "buy",
        "purchase", "some", "any", "good", "suitable",
        "recommend", "recommendation", "that", "this",
        "my", "a", "an", "to", "in", "of", "is",
        "can", "could", "help", "i",
      ]);

      const normalizedMessage = message.toLowerCase();

      const criteriaWords = new Set([
        "performance", "battery", "life", "camera",
        "price", "quality", "durability", "speed",
        "display", "screen", "storage", "memory",
        "ram", "processor", "portability", "design",
      ]);

      const words: string[] =
        normalizedMessage.match(/[a-z0-9]+/g) ?? [];

      const terms = [...new Set(words)].filter(
        (word) =>
          word.length > 1 &&
          !stopWords.has(word) &&
          !criteriaWords.has(word) &&
          !/^\d+$/.test(word)
      );

      const termAliases: Record<string, string> = {
        smartphones: "smartphone",
        phones: "phone",
        laptops: "laptop",
        tablets: "tablet",
        cameras: "camera",
        headphones: "headphone",
      };

      const normalizedTerms = terms.map(
        (term) => termAliases[term] ?? term
      );

      const useCaseMappings: Record<string, string[]> = {
        programming: ["laptop", "computer", "desktop"],
        coding: ["laptop", "computer", "desktop"],
        development: ["laptop", "computer", "desktop"],
        gaming: ["gaming", "laptop", "computer", "console"],
        photography: ["camera", "phone", "smartphone"],
        video: ["camera", "laptop", "computer"],
        editing: ["laptop", "computer", "monitor"],
        studying: ["laptop", "tablet", "computer"],
        school: ["laptop", "tablet", "computer"],
        business: ["laptop", "computer", "printer"],
        office: ["laptop", "computer", "printer"],
        music: ["headphone", "speaker", "audio"],
        travel: ["phone", "smartphone", "laptop"],
        fitness: ["watch", "fitness", "smartwatch"],
        exercise: ["fitness", "watch", "smartwatch"],
        communication: ["phone", "smartphone"],
      };

      const intentTerms = [
        ...new Set(
          Object.entries(useCaseMappings)
            .filter(([keyword]) =>
              normalizedMessage.includes(keyword)
            )
            .flatMap(([, categories]) => categories)
        ),
      ];

      // Only discover products with eligible, available offers.
      const candidates = await db.product.findMany({
        where: eligibleProductWhere,
        include: {
          category: {
            select: {
              name: true,
              slug: true,
            },
          },
          images: {
            select: {
              url: true,
            },
          },
          variants: {
            where: {
              isActive: true,
            },
            include: {
              sellerOffers: {
                where: eligibleOfferWhere,
                select: {
                  price: true,
                  stockQuantity: true,
                },
              },
            },
          },
        },
        take: 200,
      });

      const searchableText = (value: unknown): string => {
        if (value === null || value === undefined) return "";

        if (
          typeof value === "string" ||
          typeof value === "number" ||
          typeof value === "boolean"
        ) {
          return String(value).toLowerCase();
        }

        if (Array.isArray(value)) {
          return value.map(searchableText).join(" ");
        }

        if (typeof value === "object") {
          return Object.entries(value as Record<string, unknown>)
            .map(([key, item]) => `${key} ${searchableText(item)}`)
            .join(" ");
        }

        return "";
      };

      const rankedCandidates = candidates
        .map((product) => {
          const title = product.title.toLowerCase();
          const description = (product.description ?? "").toLowerCase();
          const category = product.category.name.toLowerCase();
          const tags = searchableText(product.semanticTags);
          const attributes = searchableText(product.attributes);

          const fullText =
            `${title} ${description} ${category} ${tags} ${attributes}`;

          let score = 0;

          for (const term of normalizedTerms) {
            if (title.includes(term)) score += 15;
            if (category.includes(term)) score += 12;
            if (tags.includes(term)) score += 9;
            if (attributes.includes(term)) score += 7;
            if (description.includes(term)) score += 4;
          }

          for (const term of intentTerms) {
            if (title.includes(term)) score += 10;
            if (category.includes(term)) score += 12;
            if (tags.includes(term)) score += 7;
            if (fullText.includes(term)) score += 2;
          }

          return { product, score, fullText };
        })
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score);

      const eligibleCandidates = rankedCandidates.filter(
        ({ product }) => {
          const offers = product.variants.flatMap((variant) =>
            variant.sellerOffers.map((offer) => ({
              price: Number(offer.price),
            }))
          );

          if (offers.length === 0) return false;

          if (
            budget.minPrice === null &&
            budget.maxPrice === null
          ) {
            return true;
          }

          return offers.some((offer) =>
            isWithinBudget(offer.price, budget)
          );
        }
      );

      // Build suggestions from eligible catalogue data.
      const suggestionPool =
        eligibleCandidates.length > 0
          ? eligibleCandidates
          : rankedCandidates;

      const categoryMap = new Map<
        string,
        {
          name: string;
          slug: string;
          productCount: number;
          products: {
            id: string;
            title: string;
            price: number | null;
          }[];
        }
      >();

      for (const { product } of suggestionPool) {
        const key = product.category.slug;

        if (!categoryMap.has(key)) {
          categoryMap.set(key, {
            name: product.category.name,
            slug: product.category.slug,
            productCount: 0,
            products: [],
          });
        }

        const category = categoryMap.get(key)!;
        category.productCount++;

        const cheapestOffer = product.variants
          .flatMap((variant) =>
            variant.sellerOffers.map((offer) => Number(offer.price))
          )
          .sort((a, b) => a - b)[0];

        if (category.products.length < 3) {
          category.products.push({
            id: product.id,
            title: product.title,
            price: cheapestOffer ?? null,
          });
        }
      }

      const suggestedCategories = [...categoryMap.values()]
        .sort((a, b) => b.productCount - a.productCount)
        .slice(0, 5);

      const suggestedProducts = suggestionPool
        .slice(0, 8)
        .map(({ product }) => ({
          id: product.id,
          title: product.title,
          imageUrl: product.images?.[0]?.url ?? null,
          categoryName: product.category.name,
          categorySlug: product.category.slug,
          price:
            product.variants
              .flatMap((variant) =>
                variant.sellerOffers.map((offer) =>
                  Number(offer.price)
                )
              )
              .sort((a, b) => a - b)[0] ?? null,
        }));

      // Not enough products: return useful catalogue suggestions.
      if (eligibleCandidates.length < 2) {
        return NextResponse.json({
          products: [],
          criteria: [],
          clarification:
            eligibleCandidates.length === 1
              ? "I found one matching product. Here are some related products and categories you can explore."
              : "I couldn't find enough exact matches, but here are some products and categories you might find useful.",
          suggestedCategories,
          suggestedProducts,
        });
      }

      let resolved;

      try {
        resolved = await resolveComparisonProducts({
          message,
          candidates: eligibleCandidates.slice(0, 80).map(
            ({ product }) => ({
              id: product.id,
              title: product.title,
              description: product.description,
              attributes: product.attributes,
              semanticTags: product.semanticTags,
              category: product.category,
              offers: product.variants.flatMap((variant) =>
                variant.sellerOffers.map((offer) => ({
                  price: Number(offer.price),
                  stockQuantity: offer.stockQuantity,
                }))
              ),
            })
          ),
        });
      } catch (error) {
        console.error("Product resolution error:", error);
        resolved = {
          productIds: [],
          criteria: [],
          clarification: null,
        };
      }

      // Only accept IDs from the eligible candidate list.
      const resolvedIds = (resolved.productIds ?? []).filter(
        (id: string) =>
          eligibleCandidates.some(
            ({ product }) => product.id === id
          )
      );

      productIds =
        resolvedIds.length >= 2
          ? resolvedIds.slice(0, 4)
          : eligibleCandidates.slice(0, 4).map(
              ({ product }) => product.id
            );

      comparisonCriteria = resolved.criteria ?? [];
    }

    const hydrateOnly = body?.hydrateOnly === true;
    const minProducts = hydrateOnly ? 1 : 2;

    if (
      !Array.isArray(productIds) ||
      productIds.length < minProducts ||
      productIds.length > 4 ||
      !productIds.every(
        (id: unknown) =>
          typeof id === "string" && id.trim().length > 0
      )
    ) {
      return NextResponse.json(
        {
          error: `Provide between ${minProducts} and 4 valid product IDs.`,
        },
        { status: 400 }
      );
    }

    const uniqueIds: string[] = [
      ...new Set<string>(
        productIds.map((id: string) => id.trim())
      ),
    ];

    if (uniqueIds.length < minProducts) {
      return NextResponse.json(
        {
          error: `Select at least ${minProducts} different product${minProducts === 1 ? "" : "s"}.`,
        },
        { status: 400 }
      );
    }

    // Load only products that still have eligible offers.
    const records = await db.product.findMany({
      where: {
        id: { in: uniqueIds },
        ...eligibleProductWhere,
      },
      include: {
        variants: {
          where: {
            isActive: true,
          },
          include: {
            sellerOffers: {
              where: eligibleOfferWhere,
              include: {
                store: {
                  select: {
                    id: true,
                    name: true,
                    logoUrl: true,
                  },
                },
                seller: {
                  select: {
                    id: true,
                    businessName: true,
                    logoUrl: true,
                    verificationStatus: true,
                    trustMetric: {
                      select: {
                        overallTrustScore: true,
                        averageRating: true,
                        fulfillmentRate: true,
                        returnRate: true,
                        totalOrders: true,
                      },
                    },
                  },
                },
              },
            },
          },
        },
        images: {
          where: {
            isPrimary: true,
          },
          take: 1,
        },
        category: {
          select: {
            name: true,
            slug: true,
          },
        },
        reviews: {
          select: {
            rating: true,
          },
        },
      },
    });

    const productMap = new Map(
      records.map((product) => {
        const offers = product.variants
          .flatMap((variant) =>
            variant.sellerOffers.map((offer) => ({
              offer,
              variant,
            }))
          )
          .sort((a, b) => {
            const difference =
              Number(a.offer.price) - Number(b.offer.price);

            return difference !== 0
              ? difference
              : a.offer.createdAt.getTime() -
                  b.offer.createdAt.getTime();
          });

        const best = offers[0];

        const avgRating =
          product.reviews.length > 0
            ? product.reviews.reduce(
                (sum, review) => sum + review.rating,
                0
              ) / product.reviews.length
            : null;

        const seller = best?.offer.seller;
        const trust = seller?.trustMetric;

        return [
          product.id,
          {
            id: product.id,
            title: product.title,
            slug: product.slug,
            description: product.description,
            imageUrl: product.images[0]?.url ?? null,

            // Every eligible store offer.
            offers: offers.map(({ offer, variant }) => ({
              offerId: offer.id,
              variantId: variant.id,
              storeId: offer.store.id,
              storeName: offer.store.name,
              storeLogoUrl: offer.store.logoUrl,

              sellerId: offer.seller.id,
              sellerName: offer.store.name,
              sellerVerified:
                offer.seller.verificationStatus === "VERIFIED",

              sellerTrustScore: offer.seller.trustMetric
                ? Number(
                    offer.seller.trustMetric.overallTrustScore
                  )
                : null,

              sellerRating: offer.seller.trustMetric
                ? Number(
                    offer.seller.trustMetric.averageRating
                  )
                : null,

              sellerFulfillmentRate: offer.seller.trustMetric
                ? Number(
                    offer.seller.trustMetric.fulfillmentRate
                  )
                : null,

              sellerReturnRate: offer.seller.trustMetric
                ? Number(
                    offer.seller.trustMetric.returnRate
                  )
                : null,

              sellerTotalOrders:
                offer.seller.trustMetric?.totalOrders ?? 0,

              price: Number(offer.price),

              originalPrice: variant.compareAtPrice
                ? Number(variant.compareAtPrice)
                : null,

              stockQuantity: offer.stockQuantity,
              condition: offer.condition,
              sellerSku: offer.sellerSku,
              variantSku: variant.sku,
              variantAttributes: variant.attributes ?? {},
            })),

            // Preserve existing cheapest-offer fields.
            price: best ? Number(best.offer.price) : null,

            compareAtPrice: best?.variant.compareAtPrice
              ? Number(best.variant.compareAtPrice)
              : null,

            stockQuantity: best?.offer.stockQuantity ?? 0,
            bestOfferId: best?.offer.id ?? null,
            bestVariantId: best?.variant.id ?? null,

            attributes: product.attributes ?? {},

            sellerName:
              best?.offer.store.name ??
              seller?.businessName ??
              null,

            sellerLogoUrl:
              best?.offer.store.logoUrl ??
              seller?.logoUrl ??
              null,

            sellerId: seller?.id ?? null,

            sellerVerified:
              seller?.verificationStatus === "VERIFIED",

            sellerTrustScore: trust
              ? Number(trust.overallTrustScore)
              : null,

            sellerRating: trust
              ? Number(trust.averageRating)
              : null,

            sellerFulfillmentRate: trust
              ? Number(trust.fulfillmentRate)
              : null,

            sellerReturnRate: trust
              ? Number(trust.returnRate)
              : null,

            sellerTotalOrders: trust?.totalOrders ?? 0,

            categoryName: product.category.name,
            categorySlug: product.category.slug,

            avgRating:
              avgRating === null
                ? null
                : Math.round(avgRating * 10) / 10,

            reviewCount: product.reviews.length,
            createdAt: product.createdAt,
          },
        ] as const;
      })
    );

    const products = uniqueIds
      .map((id) => productMap.get(id))
      .filter((product) => product !== undefined);

    if (body?.includeAnalysis === true && !hydrateOnly) {
      if (products.length < 2) {
        return NextResponse.json({
          products,
          criteria: comparisonCriteria,
          analysis: null,
          analysisError:
            "At least 2 active products are required for analysis.",
        });
      }

      try {
        const analysis = await generateComparisonAnalysis({
          products,
        });

        return NextResponse.json({
          products,
          criteria: comparisonCriteria,
          analysis,
          analysisError: null,
        });
      } catch (error) {
        console.error("AI comparison analysis error:", error);

        return NextResponse.json({
          products,
          criteria: comparisonCriteria,
          analysis: null,
          analysisError:
            "AI analysis is temporarily unavailable. You can still compare the products below.",
        });
      }
    }

    return NextResponse.json({
      products,
      criteria: comparisonCriteria,
    });
  } catch (error) {
    console.error("Compare API error:", error);

    return NextResponse.json(
      { error: "Failed to fetch comparison data." },
      { status: 500 }
    );
  }
}