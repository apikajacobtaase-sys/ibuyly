-- Ensure the enum exists.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_type WHERE typname = 'SellerApplicationStatus'
    ) THEN
        CREATE TYPE "SellerApplicationStatus" AS ENUM (
            'DRAFT', 'PENDING', 'UNDER_REVIEW', 'NEEDS_INFO', 'APPROVED', 'REJECTED'
        );
    END IF;
END $$;

-- Conversation.
ALTER TABLE "Conversation"
ADD COLUMN IF NOT EXISTS "store_id" TEXT;

-- Seller application fields.
ALTER TABLE "seller_applications"
ADD COLUMN IF NOT EXISTS "business_address" TEXT,
ADD COLUMN IF NOT EXISTS "business_email" TEXT,
ADD COLUMN IF NOT EXISTS "business_phone" TEXT,
ADD COLUMN IF NOT EXISTS "business_registration_number" TEXT,
ADD COLUMN IF NOT EXISTS "legal_business_name" TEXT,
ADD COLUMN IF NOT EXISTS "proposed_store_description" TEXT,
ADD COLUMN IF NOT EXISTS "proposed_store_name" TEXT,
ADD COLUMN IF NOT EXISTS "submitted_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "website_url" TEXT;

-- Preserve existing application statuses.
ALTER TABLE "seller_applications"
ALTER COLUMN "status" DROP DEFAULT;

ALTER TABLE "seller_applications"
ALTER COLUMN "status" TYPE "SellerApplicationStatus"
USING "status"::TEXT::"SellerApplicationStatus";

ALTER TABLE "seller_applications"
ALTER COLUMN "status" SET DEFAULT 'PENDING';

-- Seller invitations.
ALTER TABLE "seller_invitations"
ADD COLUMN IF NOT EXISTS "accepted_by_id" TEXT,
ADD COLUMN IF NOT EXISTS "last_sent_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "send_count" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN IF NOT EXISTS "updated_at" TIMESTAMP(3);

UPDATE "seller_invitations"
SET "updated_at" = "created_at"
WHERE "updated_at" IS NULL;

ALTER TABLE "seller_invitations"
ALTER COLUMN "updated_at" SET NOT NULL;

-- Seller profiles.
ALTER TABLE "seller_profiles"
ALTER COLUMN "is_active" SET DEFAULT false;

-- Review history.
CREATE TABLE IF NOT EXISTS "seller_application_reviews" (
    "id" TEXT NOT NULL,
    "application_id" TEXT NOT NULL,
    "reviewer_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "previous_status" "SellerApplicationStatus",
    "new_status" "SellerApplicationStatus" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "seller_application_reviews_pkey" PRIMARY KEY ("id")
);

-- Indexes.
CREATE INDEX IF NOT EXISTS "seller_application_reviews_application_id_idx"
ON "seller_application_reviews"("application_id");

CREATE INDEX IF NOT EXISTS "seller_application_reviews_reviewer_id_idx"
ON "seller_application_reviews"("reviewer_id");

CREATE INDEX IF NOT EXISTS "seller_application_reviews_created_at_idx"
ON "seller_application_reviews"("created_at");

CREATE INDEX IF NOT EXISTS "seller_applications_status_idx"
ON "seller_applications"("status");

CREATE INDEX IF NOT EXISTS "seller_applications_status_submitted_at_idx"
ON "seller_applications"("status", "submitted_at");

CREATE INDEX IF NOT EXISTS "seller_applications_reviewed_by_idx"
ON "seller_applications"("reviewed_by");

CREATE INDEX IF NOT EXISTS "seller_invitations_accepted_by_id_idx"
ON "seller_invitations"("accepted_by_id");

CREATE INDEX IF NOT EXISTS "seller_invitations_expires_at_idx"
ON "seller_invitations"("expires_at");

CREATE INDEX IF NOT EXISTS "seller_invitations_redeemed_at_revoked_at_idx"
ON "seller_invitations"("redeemed_at", "revoked_at");

-- Foreign keys, added only when absent.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'seller_invitations_accepted_by_id_fkey'
    ) THEN
        ALTER TABLE "seller_invitations"
        ADD CONSTRAINT "seller_invitations_accepted_by_id_fkey"
        FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'Conversation_store_id_fkey'
    ) THEN
        ALTER TABLE "Conversation"
        ADD CONSTRAINT "Conversation_store_id_fkey"
        FOREIGN KEY ("store_id") REFERENCES "stores"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'seller_application_reviews_application_id_fkey'
    ) THEN
        ALTER TABLE "seller_application_reviews"
        ADD CONSTRAINT "seller_application_reviews_application_id_fkey"
        FOREIGN KEY ("application_id") REFERENCES "seller_applications"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'seller_application_reviews_reviewer_id_fkey'
    ) THEN
        ALTER TABLE "seller_application_reviews"
        ADD CONSTRAINT "seller_application_reviews_reviewer_id_fkey"
        FOREIGN KEY ("reviewer_id") REFERENCES "users"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;