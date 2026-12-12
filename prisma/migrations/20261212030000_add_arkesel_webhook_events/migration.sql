CREATE TABLE IF NOT EXISTS "arkesel_sms_webhook_events" (
    "id" TEXT NOT NULL,
    "webhook_id" TEXT NOT NULL,
    "sms_message_id" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "arkesel_sms_webhook_events_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "arkesel_sms_webhook_events_webhook_id_key"
ON "arkesel_sms_webhook_events"("webhook_id");

CREATE INDEX IF NOT EXISTS "arkesel_sms_webhook_events_sms_message_id_idx"
ON "arkesel_sms_webhook_events"("sms_message_id");