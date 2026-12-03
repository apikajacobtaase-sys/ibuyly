-- CreateTable
CREATE TABLE "cod_delivery_otps" (
    "id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "max_attempts" INTEGER NOT NULL DEFAULT 5,
    "resend_count" INTEGER NOT NULL DEFAULT 0,
    "verified_at" TIMESTAMP(3),
    "invalidated_at" TIMESTAMP(3),
    "provider_message_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cod_delivery_otps_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cod_delivery_otps_order_id_key" ON "cod_delivery_otps"("order_id");

-- CreateIndex
CREATE INDEX "cod_delivery_otps_expires_at_idx" ON "cod_delivery_otps"("expires_at");

-- AddForeignKey
ALTER TABLE "cod_delivery_otps" ADD CONSTRAINT "cod_delivery_otps_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
