CREATE TABLE "store_settlement_verifications" (
    "id" TEXT NOT NULL,
    "store_id" TEXT NOT NULL,
    "provider" "SettlementProvider" NOT NULL,
    "account_name" TEXT NOT NULL,
    "encrypted_account_number" TEXT NOT NULL,
    "account_number_last4" TEXT NOT NULL,
    "phone_number" TEXT NOT NULL,
    "otp_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "resend_count" INTEGER NOT NULL DEFAULT 0,
    "last_sent_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "store_settlement_verifications_pkey"
        PRIMARY KEY ("id"),

    CONSTRAINT "store_settlement_verifications_store_id_fkey"
        FOREIGN KEY ("store_id")
        REFERENCES "stores"("id")
        ON DELETE CASCADE
        ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "store_settlement_verifications_store_id_key"
ON "store_settlement_verifications"("store_id");

CREATE INDEX "store_settlement_verifications_expires_at_idx"
ON "store_settlement_verifications"("expires_at");