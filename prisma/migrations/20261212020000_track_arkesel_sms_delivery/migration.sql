ALTER TABLE "store_settlement_verifications"
ADD COLUMN IF NOT EXISTS "sms_message_id" TEXT,
ADD COLUMN IF NOT EXISTS "sms_status" TEXT NOT NULL DEFAULT 'PENDING',
ADD COLUMN IF NOT EXISTS "sms_status_updated_at" TIMESTAMP(3),
ADD COLUMN IF NOT EXISTS "sms_provider_error" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "store_settlement_verifications_sms_message_id_key"
ON "store_settlement_verifications"("sms_message_id");