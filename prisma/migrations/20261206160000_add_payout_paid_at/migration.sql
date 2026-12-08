ALTER TABLE "payouts"
ADD COLUMN "paid_at" TIMESTAMP(3);

UPDATE "payouts"
SET "paid_at" = "processed_at"
WHERE "status" = 'PAID'
AND "paid_at" IS NULL;