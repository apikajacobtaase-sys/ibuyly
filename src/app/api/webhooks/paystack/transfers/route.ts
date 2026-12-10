
import { NextResponse } from "next/server";
import {
  createHmac,
  timingSafeEqual,
} from "node:crypto";

import { db } from "@/lib/db";

export const runtime = "nodejs";

interface PaystackTransferEvent {
  event: string;
  data: {
    reference: string;
    transfer_code?: string;
    amount: number;
    currency: string;
    status: string;
    id?: number;
  };
}

function verifySignature(
  rawBody: Buffer,
  headers: Headers,
): boolean {
  const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const legacySecret = process.env.PAYSTACK_SECRET_KEY;

  const modernSignature = headers.get("paystack-signature");
  const legacySignature = headers.get("x-paystack-signature");

  if (modernSignature && webhookSecret) {
    const parts = modernSignature.split(",");
    const timestampPart = parts.find((part) =>
      part.startsWith("t="),
    );

    const timestamp = timestampPart?.slice(2);

    if (!timestamp || !/^\d+$/.test(timestamp)) {
      return false;
    }

    const age = Math.abs(
      Math.floor(Date.now() / 1000) - Number(timestamp),
    );

    if (age > 300) {
      return false;
    }

    const signatures = parts
      .filter((part) => part.startsWith("v1="))
      .map((part) => part.slice(3).split(":").pop() ?? "");

    const expected = createHmac("sha512", webhookSecret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest();

    return signatures.some((signature) => {
      if (!/^[a-f0-9]{128}$/i.test(signature)) {
        return false;
      }

      const received = Buffer.from(signature, "hex");

      return (
        received.length === expected.length &&
        timingSafeEqual(received, expected)
      );
    });
  }

  if (legacySignature && legacySecret) {
    if (!/^[a-f0-9]{128}$/i.test(legacySignature)) {
      return false;
    }

    const expected = createHmac("sha512", legacySecret)
      .update(rawBody)
      .digest();

    const received = Buffer.from(legacySignature, "hex");

    return (
      received.length === expected.length &&
      timingSafeEqual(received, expected)
    );
  }

  return false;
}

export async function POST(request: Request) {
  try {
    const rawBody = Buffer.from(await request.arrayBuffer());

    if (!verifySignature(rawBody, request.headers)) {
      return NextResponse.json(
        { error: "Invalid webhook signature." },
        { status: 401 },
      );
    }

    let event: PaystackTransferEvent;

    try {
      event = JSON.parse(
        rawBody.toString("utf8"),
      ) as PaystackTransferEvent;
    } catch {
      return NextResponse.json(
        { error: "Invalid webhook payload." },
        { status: 400 },
      );
    }

    const supportedEvents = [
      "transfer.success",
      "transfer.failed",
      "transfer.reversed",
    ];

    if (!supportedEvents.includes(event.event)) {
      return NextResponse.json({
        received: true,
        ignored: true,
      });
    }

    const transfer = event.data;

    if (
      !transfer ||
      typeof transfer.reference !== "string" ||
      !transfer.reference ||
      !Number.isSafeInteger(transfer.amount) ||
      transfer.amount <= 0 ||
      transfer.currency !== "GHS"
    ) {
      return NextResponse.json(
        { error: "Invalid transfer details." },
        { status: 400 },
      );
    }

    const settlement = await db.storeSettlement.findUnique({
      where: {
        transferReference: transfer.reference,
      },
    });

    if (!settlement) {
      console.error(
        "Paystack webhook: unknown transfer reference",
        transfer.reference,
      );

      return NextResponse.json(
        { error: "Unknown transfer reference." },
        { status: 404 },
      );
    }

    const expectedAmount = Math.round(
      Number(settlement.netAmount.toString()) * 100,
    );

    if (transfer.amount !== expectedAmount) {
      await db.$transaction(async (tx) => {
        await tx.storeSettlement.updateMany({
          where: {
            id: settlement.id,
            status: {
              in: ["PROCESSING", "SUCCESSFUL", "FAILED"],
            },
          },
          data: {
            status: "REQUIRES_RECONCILIATION",
            failureReason:
              "Paystack webhook amount does not match settlement amount.",
          },
        });

        await tx.settlementEvent.create({
          data: {
            settlementId: settlement.id,
            eventType: "RECONCILIATION_REQUIRED",
            description:
              "Transfer webhook amount mismatch.",
            metadata: {
              reference: transfer.reference,
              expectedAmount,
              receivedAmount: transfer.amount,
              event: event.event,
            },
          },
        });
      });

      return NextResponse.json({
        received: true,
        reconciliationRequired: true,
      });
    }

    if (
      settlement.status === "SUCCESSFUL" &&
      event.event === "transfer.success"
    ) {
      return NextResponse.json({
        received: true,
        duplicate: true,
      });
    }

    if (
      settlement.status === "REVERSED" &&
      event.event === "transfer.reversed"
    ) {
      return NextResponse.json({
        received: true,
        duplicate: true,
      });
    }

    if (
      settlement.status === "FAILED" &&
      event.event === "transfer.failed"
    ) {
      return NextResponse.json({
        received: true,
        duplicate: true,
      });
    }

    if (settlement.status !== "PROCESSING") {
      return NextResponse.json(
        {
          error: "Settlement is not awaiting transfer confirmation.",
          status: settlement.status,
        },
        { status: 409 },
      );
    }

    const newStatus =
      event.event === "transfer.success"
        ? "SUCCESSFUL"
        : event.event === "transfer.failed"
          ? "FAILED"
          : "REVERSED";

    const eventType =
      event.event === "transfer.success"
        ? "TRANSFER_SUCCESS"
        : event.event === "transfer.failed"
          ? "TRANSFER_FAILED"
          : "TRANSFER_REVERSED";

    await db.$transaction(async (tx) => {
      const updated = await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: "PROCESSING",
          transferReference: transfer.reference,
        },
        data: {
          status: newStatus,
          providerTransferCode:
            transfer.transfer_code ?? undefined,
          completedAt:
            newStatus === "SUCCESSFUL" ? new Date() : undefined,
          failureReason:
            newStatus === "SUCCESSFUL"
              ? null
              : `Paystack transfer event: ${event.event}`,
        },
      });

      if (updated.count !== 1) {
        throw new Error("SETTLEMENT_STATE_CHANGED");
      }

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType,
          description: `Paystack confirmed ${event.event}.`,
          metadata: {
            reference: transfer.reference,
            transferCode: transfer.transfer_code ?? null,
            amount: transfer.amount,
            currency: transfer.currency,
            providerStatus: transfer.status,
          },
        },
      });

      if (newStatus === "REVERSED") {
        await tx.settlementEvent.create({
          data: {
            settlementId: settlement.id,
            eventType: "RECONCILIATION_REQUIRED",
            description:
              "Transfer was reversed. Store balance recovery and reconciliation are required.",
            metadata: {
              reference: transfer.reference,
            },
          },
        });
      }
    });

    return NextResponse.json({
      received: true,
      settlementId: settlement.id,
      status: newStatus,
    });
  } catch (error) {
    console.error("Paystack transfer webhook error:", error);

    return NextResponse.json(
      { error: "Unable to process transfer webhook." },
      { status: 500 },
    );
  }
}