 CREATE TABLE "stores" (
    "id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "description" TEXT,
    "logo_url" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stores_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "store_memberships" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'STAFF',
    "can_manage_products" BOOLEAN NOT NULL DEFAULT false,
    "can_manage_inventory" BOOLEAN NOT NULL DEFAULT false,
    "can_manage_orders" BOOLEAN NOT NULL DEFAULT false,
    "can_view_finances" BOOLEAN NOT NULL DEFAULT false,
    "can_manage_reviews" BOOLEAN NOT NULL DEFAULT false,
    "can_manage_settings" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "invited_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "store_memberships_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stores_slug_key" ON "stores"("slug");
CREATE INDEX "stores_seller_id_idx" ON "stores"("seller_id");

CREATE UNIQUE INDEX "store_memberships_user_id_store_id_key"
ON "store_memberships"("user_id", "store_id");

CREATE INDEX "store_memberships_store_id_idx"
ON "store_memberships"("store_id");

CREATE INDEX "store_memberships_user_id_idx"
ON "store_memberships"("user_id");

ALTER TABLE "stores"
ADD CONSTRAINT "stores_seller_id_fkey"
FOREIGN KEY ("seller_id") REFERENCES "seller_profiles"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "store_memberships"
ADD CONSTRAINT "store_memberships_user_id_fkey"
FOREIGN KEY ("user_id") REFERENCES "users"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "store_memberships"
ADD CONSTRAINT "store_memberships_store_id_fkey"
FOREIGN KEY ("store_id") REFERENCES "stores"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

-- Create one initial store for every existing seller account.
INSERT INTO "stores" (
    "id",
    "seller_id",
    "name",
    "slug",
    "description",
    "logo_url",
    "is_active",
    "created_at",
    "updated_at"
)
SELECT
    'store_' || s."id",
    s."id",
    s."business_name",
    COALESCE(
        NULLIF(
            TRIM(BOTH '-' FROM REGEXP_REPLACE(
                LOWER(TRIM(s."business_name")),
                '[^a-z0-9]+',
                '-',
                'g'
            )),
            ''
        ),
        'store'
    ) || '-' || s."id",
    s."description",
    s."logo_url",
    s."is_active",
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "seller_profiles" s
WHERE NOT EXISTS (
    SELECT 1
    FROM "stores" st
    WHERE st."seller_id" = s."id"
);