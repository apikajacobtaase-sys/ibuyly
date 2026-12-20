-- CreateEnum
CREATE TYPE "SellerApplicationStatus" AS ENUM ('DRAFT', 'PENDING', 'UNDER_REVIEW', 'NEEDS_INFO', 'APPROVED', 'REJECTED');

-- DropIndex
DROP INDEX "categories_slug_key";

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "store_id" TEXT;

-- AlterTable
ALTER TABLE "categories" DROP COLUMN "slug";

-- AlterTable
ALTER TABLE "payouts" DROP COLUMN "paid_at";

-- AlterTable
ALTER TABLE "seller_applications" ADD COLUMN     "business_address" TEXT,
ADD COLUMN     "business_email" TEXT,
ADD COLUMN     "business_phone" TEXT,
ADD COLUMN     "business_registration_number" TEXT,
ADD COLUMN     "legal_business_name" TEXT,
ADD COLUMN     "proposed_store_description" TEXT,
ADD COLUMN     "proposed_store_name" TEXT,
ADD COLUMN     "submitted_at" TIMESTAMP(3),
ADD COLUMN     "website_url" TEXT,
DROP COLUMN "status",
ADD COLUMN     "status" "SellerApplicationStatus" NOT NULL DEFAULT 'PENDING';

-- AlterTable
ALTER TABLE "seller_invitations" ADD COLUMN     "accepted_by_id" TEXT,
ADD COLUMN     "last_sent_at" TIMESTAMP(3),
ADD COLUMN     "send_count" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "seller_profiles" ALTER COLUMN "is_active" SET DEFAULT false;

-- CreateTable
CREATE TABLE "seller_application_reviews" (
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

-- CreateIndex
CREATE INDEX "seller_application_reviews_application_id_idx" ON "seller_application_reviews"("application_id");

-- CreateIndex
CREATE INDEX "seller_application_reviews_reviewer_id_idx" ON "seller_application_reviews"("reviewer_id");

-- CreateIndex
CREATE INDEX "seller_application_reviews_created_at_idx" ON "seller_application_reviews"("created_at");

-- CreateIndex
CREATE INDEX "seller_applications_status_idx" ON "seller_applications"("status");

-- CreateIndex
CREATE INDEX "seller_applications_status_submitted_at_idx" ON "seller_applications"("status", "submitted_at");

-- CreateIndex
CREATE INDEX "seller_applications_reviewed_by_idx" ON "seller_applications"("reviewed_by");

-- CreateIndex
CREATE INDEX "seller_invitations_accepted_by_id_idx" ON "seller_invitations"("accepted_by_id");

-- CreateIndex
CREATE INDEX "seller_invitations_expires_at_idx" ON "seller_invitations"("expires_at");

-- CreateIndex
CREATE INDEX "seller_invitations_redeemed_at_revoked_at_idx" ON "seller_invitations"("redeemed_at", "revoked_at");

-- AddForeignKey
ALTER TABLE "seller_invitations" ADD CONSTRAINT "seller_invitations_accepted_by_id_fkey" FOREIGN KEY ("accepted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_application_reviews" ADD CONSTRAINT "seller_application_reviews_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "seller_applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "seller_application_reviews" ADD CONSTRAINT "seller_application_reviews_reviewer_id_fkey" FOREIGN KEY ("reviewer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
