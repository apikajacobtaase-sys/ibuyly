import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export type ProductSort =
  | "newest"
  | "price_asc"
  | "price_desc"
  | "rating";

export interface ProductDiscoveryParams {
  query?: string;
  categoryId?: string;
  categorySlug?: string;
  productIds?: string[];
  minPrice?: number;
  maxPrice?: number;
  sort?: ProductSort;
  page?: number;
  limit?: number;
}

interface ProductDiscoveryRow {
  id: string;
  title: string;
  slug: string;
  description: string;
  createdAt: Date;

  price: number | null;
  originalPrice: number | null;

  stockQuantity: number;
  bestOfferId: string | null;
  bestVariantId: string | null;
  storeId: string | null;

  imageUrl: string | null;

  sellerName: string;
  sellerId: string;
  sellerLogoUrl: string | null;

  categoryId: string;
  categoryName: string;
  categorySlug: string;

  avgRating: number;
  reviewCount: number;
}

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "by",
  "for",
  "to",
  "of",
  "in",
  "on",
  "with",
  "is",
  "are",
  "me",
  "i",
  "want",
  "need",
  "looking",
  "find",
  "show",
  "get",
  "buy",
  "please",
  "some",
  "any",
]);

// These words describe the intended audience or usage.
// They help refine results but should not independently
// determine the identity of a product.
const MODIFIER_WORDS = new Set([
  "men",
  "mens",
  "man",
  "male",
  "women",
  "womens",
  "woman",
  "female",
  "unisex",
  "day",
  "night",
  "daily",
]);

function normaliseSearchQuery(query?: string) {
  const normalisedQuery =
    query
      ?.toLowerCase()
      .replace(/[^\p{L}\p{N}\s]/gu, " ")
      .replace(/\s+/g, " ")
      .trim() ?? "";

  const tokens = [
    ...new Set(
      normalisedQuery
        .split(" ")
        .filter(
          (token) =>
            token.length >= 2 &&
            !STOP_WORDS.has(token)
        )
    ),
  ];

  const coreTokens = tokens.filter(
    (token) => !MODIFIER_WORDS.has(token)
  );

  return {
    normalisedQuery,
    tokens,
    coreTokens,
  };
}

function buildExactTokenCondition(token: string) {
  const term = `%${token}%`;

  return Prisma.sql`(
    p.title ILIKE ${term}
    OR p.description ILIKE ${term}
    OR c.name ILIKE ${term}
    OR p.semantic_tags::text ILIKE ${term}
    OR p.attributes::text ILIKE ${term}
  )`;
}

// Uses individual catalogue words rather than comparing
// the query against an entire product title.
// This makes spelling correction more precise.
function buildFuzzyTokenCondition(token: string) {
  if (token.length < 4) {
    return Prisma.sql`FALSE`;
  }

  return Prisma.sql`EXISTS (
    SELECT 1
    FROM regexp_split_to_table(
      CONCAT(
        COALESCE(LOWER(p.title), ''),
        ' ',
        COALESCE(LOWER(p.semantic_tags::text), '')
      ),
      '[^[:alnum:]]+'
    ) AS candidate(word)
    WHERE
      LENGTH(candidate.word) >= 4
      AND public.similarity(candidate.word::text, ${token}::text) >= 0.35
  )`;
}

function buildSearchTokenCondition(token: string) {
  return Prisma.sql`(
    ${buildExactTokenCondition(token)}
    OR ${buildFuzzyTokenCondition(token)}
  )`;
}

function buildTokenRank(token: string) {
  const term = `%${token}%`;

  const fuzzyMatch = buildFuzzyTokenCondition(token);

  return Prisma.sql`(
    CASE
      WHEN p.title ILIKE ${term} THEN 24
      WHEN p.semantic_tags::text ILIKE ${term} THEN 22
      WHEN p.attributes::text ILIKE ${term} THEN 18
      WHEN c.name ILIKE ${term} THEN 15
      WHEN p.description ILIKE ${term} THEN 10
      WHEN ${fuzzyMatch} THEN 12
      ELSE 0
    END
  )`;
}

export async function discoverProducts(
  params: ProductDiscoveryParams = {}
) {
  const page = Math.max(
    1,
    Math.floor(params.page ?? 1)
  );

  const limit = Math.min(
    50,
    Math.max(1, Math.floor(params.limit ?? 20))
  );

  const skip = (page - 1) * limit;

  const query = params.query?.trim();
  const categoryId = params.categoryId?.trim();
  const categorySlug = params.categorySlug?.trim();

  const productIds =
    params.productIds !== undefined
      ? [
          ...new Set(
            params.productIds
              .filter((id) => typeof id === "string")
              .map((id) => id.trim())
              .filter(Boolean)
          ),
        ]
      : undefined;

  const minPrice =
    typeof params.minPrice === "number" &&
    Number.isFinite(params.minPrice)
      ? params.minPrice
      : undefined;

  const maxPrice =
    typeof params.maxPrice === "number" &&
    Number.isFinite(params.maxPrice)
      ? params.maxPrice
      : undefined;

  if (
    minPrice !== undefined &&
    maxPrice !== undefined &&
    minPrice > maxPrice
  ) {
    throw new Error(
      "Minimum price cannot exceed maximum price."
    );
  }

  const {
    normalisedQuery,
    tokens: searchTokens,
    coreTokens,
  } = normaliseSearchQuery(query);

  const conditions: Prisma.Sql[] = [
    Prisma.sql`p.status = 'ACTIVE'`,
  ];

  // Optional product ID restriction.
  if (productIds !== undefined) {
    if (productIds.length === 0) {
      conditions.push(Prisma.sql`FALSE`);
    } else {
      conditions.push(
        Prisma.sql`p.id IN (${Prisma.join(productIds)})`
      );
    }
  }

  // Intelligent product search.
  if (query) {
    if (searchTokens.length === 0) {
      conditions.push(Prisma.sql`FALSE`);
    } else {
      const phraseTerm = `%${normalisedQuery}%`;

      const phraseCondition = Prisma.sql`(
        p.title ILIKE ${phraseTerm}
        OR p.description ILIKE ${phraseTerm}
        OR p.semantic_tags::text ILIKE ${phraseTerm}
        OR p.attributes::text ILIKE ${phraseTerm}
      )`;

      // Core product terms determine whether a product
      // qualifies for the search.
      //
      // Modifiers such as men, women and day refine
      // relevance without independently matching products.
      const qualifyingTokens =
        coreTokens.length > 0
          ? coreTokens
          : searchTokens;

      const tokenConditions = qualifyingTokens.map(
        buildSearchTokenCondition
      );

      conditions.push(
        Prisma.sql`(
          ${phraseCondition}
          OR (${Prisma.join(tokenConditions, " OR ")})
        )`
      );
    }
  }

  // Category filters.
  if (categoryId) {
    conditions.push(
      Prisma.sql`p.category_id = ${categoryId}`
    );
  } else if (categorySlug) {
    conditions.push(
      Prisma.sql`c.slug = ${categorySlug}`
    );
  }

  // Price filters.
  if (minPrice !== undefined) {
    conditions.push(
      Prisma.sql`bo.best_price >= ${minPrice}`
    );
  }

  if (maxPrice !== undefined) {
    conditions.push(
      Prisma.sql`bo.best_price <= ${maxPrice}`
    );
  }

  if (
    minPrice !== undefined ||
    maxPrice !== undefined
  ) {
    conditions.push(
      Prisma.sql`bo.best_price IS NOT NULL`
    );
  }

  const whereClause = Prisma.join(
    conditions,
    " AND "
  );

  // Relevance scoring.
  const searchRank =
    query && searchTokens.length > 0
      ? (() => {
          const phraseTerm = `%${normalisedQuery}%`;

          const rankingTokens =
            coreTokens.length > 0
              ? coreTokens
              : searchTokens;

          const tokenRanks = rankingTokens.map(
            buildTokenRank
          );

          const modifierRanks = searchTokens
            .filter((token) =>
              MODIFIER_WORDS.has(token)
            )
            .map((token) => {
              const term = `%${token}%`;

              return Prisma.sql`(
                CASE
                  WHEN p.title ILIKE ${term} THEN 5
                  WHEN p.semantic_tags::text ILIKE ${term} THEN 4
                  WHEN p.attributes::text ILIKE ${term} THEN 3
                  ELSE 0
                END
              )`;
            });

          const allRanks = [
            ...tokenRanks,
            ...modifierRanks,
          ];

          return Prisma.sql`(
            CASE
              WHEN p.title ILIKE ${phraseTerm} THEN 100
              WHEN p.semantic_tags::text ILIKE ${phraseTerm} THEN 90
              WHEN p.attributes::text ILIKE ${phraseTerm} THEN 75
              WHEN p.description ILIKE ${phraseTerm} THEN 60
              ELSE 0
            END
            +
            ${Prisma.join(allRanks, " + ")}
          )`;
        })()
      : Prisma.sql`0`;

  // Store-aware offer selection.
  // Each product can have a separate best offer
  // for each approved, active store.
  const offerCTE = Prisma.sql`
    WITH ranked_offers AS (
      SELECT
        pv.product_id,
        pv.id AS variant_id,
        pv.compare_at_price,

        so.id AS offer_id,
        so.store_id,
        so.price,
        so.stock_quantity,

        sp.id AS seller_id,

        st.name AS store_name,
        st.logo_url AS store_logo_url,

        ROW_NUMBER() OVER (
          PARTITION BY pv.product_id, so.store_id
          ORDER BY
            so.price ASC,
            so.created_at ASC,
            so.id ASC
        ) AS offer_rank

      FROM product_variants pv

      INNER JOIN seller_offers so
        ON so.variant_id = pv.id

      INNER JOIN seller_profiles sp
        ON sp.id = so.seller_id

      INNER JOIN stores st
        ON st.id = so.store_id

      WHERE
        pv.is_active = TRUE
        AND so.status = 'ACTIVE'
        AND so.stock_quantity > 0
        AND sp.is_active = TRUE
        AND sp.verification_status = 'VERIFIED'
        AND st.is_active = TRUE
        AND st.approval_status = 'APPROVED'
    ),

    best_offers AS (
      SELECT
        product_id,
        variant_id,
        compare_at_price,
        offer_id,
        store_id,
        price AS best_price,
        stock_quantity,
        seller_id,
        store_name,
        store_logo_url

      FROM ranked_offers
      WHERE offer_rank = 1
    )
  `;

  // Sorting.
  const orderBy = (() => {
    switch (params.sort) {
      case "price_asc":
        return Prisma.sql`
          bo.best_price ASC NULLS LAST,
          p.created_at DESC
        `;

      case "price_desc":
        return Prisma.sql`
          bo.best_price DESC NULLS LAST,
          p.created_at DESC
        `;

      case "rating":
        return Prisma.sql`
          COALESCE(rs.avg_rating, 0) DESC,
          COALESCE(rs.review_count, 0) DESC,
          p.created_at DESC
        `;

      case "newest":
        return Prisma.sql`
          p.created_at DESC
        `;

      default:
        return query
          ? Prisma.sql`
              "searchRank" DESC,
              p.created_at DESC
            `
          : Prisma.sql`
              p.created_at DESC
            `;
    }
  })();

  const diagnostic = await db.$queryRaw`
    SELECT
      current_database() AS database_name,
      current_schema() AS schema_name,
      current_setting('search_path') AS search_path,
      to_regprocedure('public.similarity(text,text)')::text AS similarity_function
  `;

  console.log(
    "PRODUCT DISCOVERY DB DIAGNOSTIC:",
    diagnostic
  );

  const [rows, countResult] = await Promise.all([
    db.$queryRaw<ProductDiscoveryRow[]>(Prisma.sql`
      ${offerCTE},

      review_stats AS (
        SELECT
          product_id,
          AVG(rating)::FLOAT AS avg_rating,
          COUNT(*)::INT AS review_count

        FROM reviews
        GROUP BY product_id
      )

      SELECT
        p.id,
        p.title,
        p.slug,
        p.description,
        p.created_at AS "createdAt",

        ${searchRank} AS "searchRank",

        bo.best_price AS price,
        bo.compare_at_price AS "originalPrice",
        bo.stock_quantity AS "stockQuantity",

        bo.offer_id AS "bestOfferId",
        bo.variant_id AS "bestVariantId",
        bo.store_id AS "storeId",

        COALESCE(
          primary_image.url,
          (
            SELECT pi.url
            FROM product_images pi
            WHERE pi.product_id = p.id
            ORDER BY pi.sort_order ASC
            LIMIT 1
          )
        ) AS "imageUrl",

        COALESCE(
          bo.store_name,
          ps.business_name,
          'iBUY Marketplace'
        ) AS "sellerName",

        COALESCE(
          bo.seller_id,
          ps.id,
          'unknown'
        ) AS "sellerId",

        COALESCE(
          bo.store_logo_url,
          ps.logo_url
        ) AS "sellerLogoUrl",

        c.id AS "categoryId",
        c.name AS "categoryName",
        c.slug AS "categorySlug",

        COALESCE(
          rs.avg_rating,
          0
        )::FLOAT AS "avgRating",

        COALESCE(
          rs.review_count,
          0
        )::INT AS "reviewCount"

      FROM products p

      INNER JOIN categories c
        ON c.id = p.category_id

      LEFT JOIN best_offers bo
        ON bo.product_id = p.id

      LEFT JOIN seller_profiles ps
        ON ps.id = p.seller_id
        AND ps.is_active = TRUE

      LEFT JOIN review_stats rs
        ON rs.product_id = p.id

      LEFT JOIN LATERAL (
        SELECT pi.url

        FROM product_images pi

        WHERE
          pi.product_id = p.id
          AND pi.is_primary = TRUE

        ORDER BY pi.sort_order ASC
        LIMIT 1

      ) primary_image ON TRUE

      WHERE ${whereClause}

      ORDER BY ${orderBy}

      LIMIT ${limit}
      OFFSET ${skip}
    `),

    db.$queryRaw<{ total: number }[]>(Prisma.sql`
      ${offerCTE}

      SELECT COUNT(*)::INT AS total

      FROM products p

      INNER JOIN categories c
        ON c.id = p.category_id

      LEFT JOIN best_offers bo
        ON bo.product_id = p.id

      WHERE ${whereClause}
    `),
  ]);

  const total = Number(
    countResult[0]?.total ?? 0
  );

  const products = rows.map((product) => {
    const price =
      product.price === null
        ? null
        : Number(product.price);

    const originalPrice =
      product.originalPrice === null
        ? null
        : Number(product.originalPrice);

    const discountPercent =
      price !== null &&
      originalPrice !== null &&
      originalPrice > price
        ? Math.round(
            ((originalPrice - price) /
              originalPrice) *
              100
          )
        : 0;

    return {
      id: product.id,
      title: product.title || "Untitled Product",
      slug: product.slug || "",
      description: product.description,

      price,
      originalPrice,
      discountPercent,

      stockQuantity: Number(
        product.stockQuantity ?? 0
      ),

      bestOfferId: product.bestOfferId,
      bestVariantId: product.bestVariantId,
      storeId: product.storeId,

      imageUrl: product.imageUrl,

      sellerName: product.sellerName,
      sellerId: product.sellerId,
      sellerLogoUrl: product.sellerLogoUrl,

      categoryId: product.categoryId,
      categoryName: product.categoryName,
      categorySlug: product.categorySlug,

      category: {
        id: product.categoryId,
        name: product.categoryName,
        slug: product.categorySlug,
      },

      avgRating: Number(
        product.avgRating ?? 0
      ),

      reviewCount: Number(
        product.reviewCount ?? 0
      ),

      // Compatibility with existing customer components.
      rating: Number(product.avgRating ?? 0),
      soldCount: 0,

      inStock: Boolean(product.bestOfferId),
    };
  });

  return {
    products,
    total,
    page,
    limit,
    hasMore: total > skip + limit,
  };
}