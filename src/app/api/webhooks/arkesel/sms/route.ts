 import { NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";

import { db } from "@/lib/db";

export const runtime = "nodejs";

const TERMINAL_STATUSES = new Set([
  "DELIVERED",
  "NOT_DELIVERED",
  "PROHIBITED",
  "EXPIRED",
]);

const FAILURE_STATUSES = new Set([
  "NOT_DELIVERED",
  "PROHIBITED",
  "EXPIRED",
]);

const STATUS_PRIORITY: Record<string, number> = {
  PENDING: 0,
  SUBMITTED: 1,
  QUEUED: 2,
};

export function verifyArkeselSignature(
  params: Record<string, string>,
  timestamp: string,
  signatureHeader: string,
  secret: string
): boolean {
  if (!/^\d+$/.test(timestamp) || !secret || !signatureHeader) {
    return false;
  }

  const timestampSeconds = Number(timestamp);

  if (!Number.isSafeInteger(timestampSeconds)) {
    return false;
  }

  if (Math.abs(Date.now() / 1000 - timestampSeconds) > 300) {
    return false;
  }

  const sortedPayload = Object.fromEntries(
    Object.entries(params).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
  );

  const canonicalPayload = JSON.stringify(sortedPayload);
  const signedPayload = `${timestamp}.${canonicalPayload}`;

  const expectedSignature = createHmac("sha256", secret)
    .update(signedPayload)
    .digest();

  const signatures = signatureHeader
    .split(",")
    .map((part) => part.trim())
    .filter((part) => part.startsWith("v1="))
    .map((part) => part.slice(3));

  return signatures.some((signature) => {
    if (!/^[a-f0-9]{64}$/i.test(signature)) {
      return false;
    }

    const received = Buffer.from(signature, "hex");

    return (
      expectedSignature.length === received.length &&
      timingSafeEqual(expectedSignature, received)
    );
  });
}

export async function GET(request: Request) {
  try {
    const secret = process.env.ARKESEL_WEBHOOK_SECRET;

    if (!secret) {
      console.error("Arkesel webhook secret is not configured.");

      return NextResponse.json(
        { error: "Webhook configuration unavailable." },
        { status: 503 }
      );
    }

    const url = new URL(request.url);

    const params = Object.fromEntries(url.searchParams.entries());

    const smsMessageId = params.sms_id?.trim();
    const status = params.status?.trim().toUpperCase();

    const timestamp =
      request.headers.get("X-Arkesel-Webhook-Timestamp") ?? "";

    const signature =
      request.headers.get("X-Arkesel-Webhook-Signature") ?? "";

    const webhookId =
      request.headers.get("X-Arkesel-Webhook-Id")?.trim();

    if (
      !smsMessageId ||
      smsMessageId.length > 255 ||
      !status ||
      status.length > 64 ||
      !webhookId ||
      webhookId.length > 255
    ) {
      return NextResponse.json(
        { error: "Invalid webhook parameters." },
        { status: 400 }
      );
    }

    if (
      !verifyArkeselSignature(
        params,
        timestamp,
        signature,
        secret
      )
    ) {
      console.warn("Rejected invalid Arkesel webhook signature.");

      return NextResponse.json(
        { error: "Invalid webhook signature." },
        { status: 401 }
      );
    }

    const result = await db.$transaction(async (tx) => {
      // Record every authenticated callback for audit and deduplication.
      await tx.arkeselSmsWebhookEvent.create({
        data: {
          webhookId,
          smsMessageId,
          status,
        },
      });

      const verification =
        await tx.storeSettlementVerification.findFirst({
          where: {
            smsMessageId,
          },
          select: {
            id: true,
            smsStatus: true,
          },
        });

      if (!verification) {
        return "UNKNOWN_MESSAGE";
      }

      // Preserve terminal delivery states.
      if (TERMINAL_STATUSES.has(verification.smsStatus)) {
        return "ALREADY_FINAL";
      }

      // Preserve unfamiliar statuses in the event log,
      // but do not apply them to the verification record.
      if (!(status in STATUS_PRIORITY) && !TERMINAL_STATUSES.has(status)) {
        return "UNKNOWN_STATUS";
      }

      // Do not allow older progress states to overwrite newer ones.
      const currentPriority =
        STATUS_PRIORITY[verification.smsStatus] ?? -1;

      const incomingPriority =
        STATUS_PRIORITY[status] ?? -1;

      if (
        incomingPriority !== -1 &&
        currentPriority > incomingPriority
      ) {
        return "STALE_STATUS";
      }

      await tx.storeSettlementVerification.update({
        where: {
          id: verification.id,
        },
        data: {
          smsStatus: status,
          smsStatusUpdatedAt: new Date(),
          smsProviderError: FAILURE_STATUSES.has(status)
            ? status
            : null,
        },
      });

      return "UPDATED";
    });

    return NextResponse.json(
      {
        received: true,
        updated: result === "UPDATED",
        ignored: result === "UNKNOWN_MESSAGE" ||
          result === "UNKNOWN_STATUS" ||
          result === "STALE_STATUS",
        alreadyFinal: result === "ALREADY_FINAL",
        reason: result,
      },
      { status: 200 }
    );
  } catch (error) {
    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        {
          received: true,
          duplicate: true,
        },
        { status: 200 }
      );
    }

    console.error("Arkesel webhook processing error:", error);

    return NextResponse.json(
      { error: "Unable to process delivery report." },
      { status: 500 }
    );
  }
}