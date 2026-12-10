-- CreateEnum
CREATE TYPE "SettlementProvider" AS ENUM ('MTN', 'TELECEL');

-- CreateEnum
CREATE TYPE "SettlementAccountStatus" AS ENUM ('PENDING', 'ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "StoreSettlementStatus" AS ENUM ('PENDING', 'PROCESSING', 'SUCCESSFUL', 'FAILED', 'REVERSED', 'REQUIRES_RECONCILIATION');

-- CreateEnum
CREATE TYPE "SettlementEventType" AS ENUM ('CREATED', 'TRANSFER_INITIATED', 'TRANSFER_SUCCESS', 'TRANSFER_FAILED', 'TRANSFER_REVERSED', 'RETRY_SCHEDULED', 'RECONCILIATION_REQUIRED', 'RECONCILED');

-- AlterTable
ALTER TABLE "Conversation" ADD COLUMN     "store_id" TEXT;

-- AlterTable
ALTER TABLE "platform_settings" ADD COLUMN     "default_commission_rate" DECIMAL(5,2) NOT NULL DEFAULT 5.0;

-- AlterTable
ALTER TABLE "product_variants" DROP COLUMN "stock_quantity",
ADD COLUMN     "stockQuantity" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "stores" ADD COLUMN     "commission_rate_override" DECIMAL(5,2);

-- CreateTable
CREATE TABLE "store_settlement_accounts" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "provider" "SettlementProvider" NOT NULL,
    "account_name" TEXT NOT NULL,
    "encrypted_account_number" TEXT NOT NULL,
    "account_number_last4" TEXT NOT NULL,
    "paystack_recipient_code" TEXT,
    "status" "SettlementAccountStatus" NOT NULL DEFAULT 'PENDING',
    "verification_code_hash" TEXT,
    "verification_code_expires_at" TIMESTAMP(3),
    "verification_attempts" INTEGER NOT NULL DEFAULT 0,
    "verification_max_attempts" INTEGER NOT NULL DEFAULT 5,
    "verification_resend_count" INTEGER NOT NULL DEFAULT 0,
    "verification_sent_at" TIMESTAMP(3),
    "verification_locked_at" TIMESTAMP(3),
    "verification_provider_ref" TEXT,
    "verified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_settlement_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "store_settlements" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "account_id" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'GHS',
    "gross_amount" DECIMAL(12,2) NOT NULL,
    "commission_rate" DECIMAL(5,2) NOT NULL,
    "commission_amount" DECIMAL(12,2) NOT NULL,
    "net_amount" DECIMAL(12,2) NOT NULL,
    "status" "StoreSettlementStatus" NOT NULL DEFAULT 'PENDING',
    "provider" "SettlementProvider",
    "recipient_code" TEXT,
    "recipient_name" TEXT,
    "recipient_account_last4" TEXT,
    "transfer_reference" TEXT,
    "provider_transfer_code" TEXT,
    "idempotency_key" TEXT NOT NULL,
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_attempt_at" TIMESTAMP(3),
    "next_retry_at" TIMESTAMP(3),
    "failure_reason" TEXT,
    "initiated_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_settlements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "settlement_events" (
    "id" TEXT NOT NULL,
    "settlement_id" TEXT NOT NULL,
    "event_type" "SettlementEventType" NOT NULL,
    "reference" TEXT,
    "description" TEXT,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settlement_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "store_settlement_accounts_store_id_key" ON "store_settlement_accounts"("store_id");

-- CreateIndex
CREATE UNIQUE INDEX "store_settlement_accounts_paystack_recipient_code_key" ON "store_settlement_accounts"("paystack_recipient_code");

-- CreateIndex
CREATE UNIQUE INDEX "store_settlements_transfer_reference_key" ON "store_settlements"("transfer_reference");

-- CreateIndex
CREATE UNIQUE INDEX "store_settlements_provider_transfer_code_key" ON "store_settlements"("provider_transfer_code");

-- CreateIndex
CREATE UNIQUE INDEX "store_settlements_idempotency_key_key" ON "store_settlements"("idempotency_key");

-- CreateIndex
CREATE INDEX "store_settlements_store_id_status_idx" ON "store_settlements"("store_id", "status");

-- CreateIndex
CREATE INDEX "store_settlements_seller_id_idx" ON "store_settlements"("seller_id");

-- CreateIndex
CREATE INDEX "store_settlements_order_id_idx" ON "store_settlements"("order_id");

-- CreateIndex
CREATE INDEX "store_settlements_status_next_retry_at_idx" ON "store_settlements"("status", "next_retry_at");

-- CreateIndex
CREATE INDEX "store_settlements_status_created_at_idx" ON "store_settlements"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "store_settlements_store_id_order_id_key" ON "store_settlements"("store_id", "order_id");

-- CreateIndex
CREATE UNIQUE INDEX "settlement_events_reference_key" ON "settlement_events"("reference");

-- CreateIndex
CREATE INDEX "settlement_events_settlement_id_created_at_idx" ON "settlement_events"("settlement_id", "created_at");

-- AddForeignKey
ALTER TABLE "store_settlement_accounts" ADD CONSTRAINT "store_settlement_accounts_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlements" ADD CONSTRAINT "store_settlements_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlements" ADD CONSTRAINT "store_settlements_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlements" ADD CONSTRAINT "store_settlements_seller_id_fkey" FOREIGN KEY ("seller_id") REFERENCES "seller_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "store_settlements" ADD CONSTRAINT "store_settlements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "store_settlement_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_events" ADD CONSTRAINT "settlement_events_settlement_id_fkey" FOREIGN KEY ("settlement_id") REFERENCES "store_settlements"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_store_id_fkey" FOREIGN KEY ("store_id") REFERENCES "stores"("id") ON DELETE SET NULL ON UPDATE CASCADE;
