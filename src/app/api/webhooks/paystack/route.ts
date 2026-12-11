 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { confirmSuccessfulPayment } from "@/lib/payments/confirm-successful-payment";
import crypto from "crypto";
import { finalizeRefundOperation } from "@/lib/refunds/finalize-refund-operation";
import { handleFailedPayment } from "@/lib/payments/handle-failed-payment";

export const runtime = "nodejs";

type PaystackEventData = {
  reference?: string;
  status?: string;
  amount?: string | number;
  currency?: string;
  gateway_response?: string;
  transfer_code?: string;
  [key: string]: unknown;
};

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function verifySignature(
  rawBody: Buffer,
  headers: Headers
): boolean {
  const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const legacySecret = process.env.PAYSTACK_SECRET_KEY;

  const modernHeader = headers.get("paystack-signature");

  // Modern timestamped Paystack signature.
  if (modernHeader && webhookSecret) {
    let timestamp: number | null = null;

    const signatures: string[] = [];

    for (const part of modernHeader.split(",")) {
      const separator = part.indexOf("=");

      if (separator === -1) continue;

      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();

      if (key === "t") {
        if (
          timestamp !== null ||
          !/^\d+$/.test(value)
        ) {
          return false;
        }

        timestamp = Number(value);
      }

      if (key === "v1") {
        const colon = value.indexOf(":");

        if (colon === -1) continue;

        const keyId = value.slice(0, colon);
        const signature = value.slice(colon + 1);

        if (
          !/^whk_[a-zA-Z0-9_-]+$/.test(keyId) ||
          !/^[a-f0-9]{128}$/.test(signature)
        ) {
          continue;
        }

        signatures.push(signature);
      }
    }

    if (
      timestamp === null ||
      signatures.length === 0
    ) {
      return false;
    }

    const now = Math.floor(Date.now() / 1000);

    if (Math.abs(now - timestamp) > 300) {
      return false;
    }

    const expected = crypto
      .createHmac("sha512", webhookSecret)
      .update(`${timestamp}.`)
      .update(rawBody)
      .digest();

    return signatures.some((signature) => {
      const received = Buffer.from(signature, "hex");

      return (
        received.length === expected.length &&
        crypto.timingSafeEqual(received, expected)
      );
    });
  }

  // Legacy Paystack signature.
  const legacySignature = headers
    .get("x-paystack-signature")
    ?.trim();

  if (legacySignature && legacySecret) {
    if (!/^[a-f0-9]{128}$/i.test(legacySignature)) {
      return false;
    }

    const expected = crypto
      .createHmac("sha512", legacySecret)
      .update(rawBody)
      .digest();

    const received = Buffer.from(
      legacySignature,
      "hex"
    );

    return (
      received.length === expected.length &&
      crypto.timingSafeEqual(received, expected)
    );
  }

  return false;
}
function validateSuccessfulTransaction(
  data: PaystackEventData,
  payment: {
    amount: { toNumber(): number };
    currency: string;
  },
  reference: string
): boolean {
  if (data.reference !== reference || data.status !== "success") {
    return false;
  }

  if (
    typeof data.amount !== "number" ||
    !Number.isSafeInteger(data.amount) ||
    data.amount <= 0
  ) {
    return false;
  }

  if (
    typeof data.currency !== "string" ||
    data.currency.toUpperCase() !== payment.currency.toUpperCase()
  ) {
    return false;
  }

  const expectedCents = Math.round(payment.amount.toNumber() * 100);

  return data.amount === expectedCents;
}

// -----------------------------------------------------
// CUSTOMER PAYMENT SUCCESS
// -----------------------------------------------------

async function handleChargeSuccess(data: PaystackEventData) {
  const reference = data.reference;

  if (!reference || typeof reference !== "string") {
    throw new Error("Successful Paystack event has no reference.");
  }

  const order = await db.order.findUnique({
    where: { paymentReference: reference },
    include: { payment: true },
  });

  if (!order || !order.payment) {
    throw new Error(`Order or payment not found for reference ${reference}.`);
  }

  if (order.payment.status === "SUCCESSFUL") return;

  if (order.payment.status !== "PENDING") {
    console.warn(
      `Ignoring successful event for non-pending payment ${reference}: ${order.payment.status}`
    );
    return;
  }

  if (!validateSuccessfulTransaction(data, order.payment, reference)) {
    console.error(
      `Paystack transaction validation failed for order ${order.id}.`
    );

    throw new Error(
      "Paystack transaction details did not match the order."
    );
  }

  const result = await confirmSuccessfulPayment({
    reference,
    verifiedVia: "webhook",
    paystackResponse: JSON.parse(
      JSON.stringify(data)
    ) as Prisma.InputJsonValue,
  });

  if (result.claimed) {
    console.info(
      `Paystack success event processed for order ${result.orderId}.`
    );
  }
}

// -----------------------------------------------------
// CUSTOMER PAYMENT FAILURE
// -----------------------------------------------------

async function handleChargeFailed(data: PaystackEventData) {
  const reference = data.reference;

  if (!reference || typeof reference !== "string") {
    throw new Error("Failed Paystack event has no reference.");
  }

  const order = await db.order.findUnique({
    where: { paymentReference: reference },
    include: {
      payment: true,
      items: true,
    },
  });

  if (!order || !order.payment) {
    throw new Error(`Order or payment not found for reference ${reference}.`);
  }

  if (
    order.payment.status !== "PENDING" ||
    order.status !== "PENDING"
  ) {
    return;
  }

  const secretKey = process.env.PAYSTACK_SECRET_KEY;

  if (!secretKey) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured.");
  }

  let verificationResponse: Response;

  try {
    verificationResponse = await fetch(
      `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
      {
        method: "GET",
        headers: {
          Authorization: `Bearer ${secretKey}`,
          Accept: "application/json",
        },
        cache: "no-store",
        signal: AbortSignal.timeout(15000),
      }
    );
  } catch (error) {
    throw new Error(
      `Could not verify failed transaction ${reference} with Paystack: ${
        error instanceof Error ? error.message : "Unknown network error"
      }`
    );
  }

  if (!verificationResponse.ok) {
    throw new Error(
      `Paystack verification returned HTTP ${verificationResponse.status} for ${reference}.`
    );
  }

  let verificationResult: {
    status?: boolean;
    message?: string;
    data?: PaystackEventData;
  };

  try {
    verificationResult = await verificationResponse.json();
  } catch {
    throw new Error(
      `Paystack returned invalid verification JSON for ${reference}.`
    );
  }

  if (
    verificationResult.status !== true ||
    !verificationResult.data ||
    typeof verificationResult.data !== "object"
  ) {
    throw new Error(
      `Paystack could not verify the current state of transaction ${reference}.`
    );
  }

  const transaction = verificationResult.data;

  if (transaction.reference !== reference) {
    throw new Error(
      `Paystack verification reference mismatch for ${reference}.`
    );
  }

  if (transaction.status === "success") {
    await handleChargeSuccess(transaction);
    return;
  }

  if (transaction.status !== "failed") {
    throw new Error(
      `Paystack transaction ${reference} is not confirmed failed; current status: ${
        transaction.status ?? "unknown"
      }.`
    );
  }

  if (
    typeof transaction.amount !== "number" ||
    !Number.isSafeInteger(transaction.amount) ||
    transaction.amount <= 0
  ) {
    throw new Error(
      `Paystack returned an invalid amount for failed transaction ${reference}.`
    );
  }

  if (
    typeof transaction.currency !== "string" ||
    transaction.currency.toUpperCase() !==
      order.payment.currency.toUpperCase()
  ) {
    throw new Error(
      `Paystack returned an unexpected currency for failed transaction ${reference}.`
    );
  }

  const expectedCents = Math.round(order.payment.amount.toNumber() * 100);

  if (transaction.amount !== expectedCents) {
    throw new Error(
      `Paystack returned an unexpected amount for failed transaction ${reference}.`
    );
  }

  const result = await handleFailedPayment({
    orderId: order.id,
    paystackResponse: JSON.parse(
      JSON.stringify(transaction)
    ) as Prisma.InputJsonValue,
    failureReason:
      typeof transaction.gateway_response === "string"
        ? transaction.gateway_response
        : typeof data.gateway_response === "string"
          ? data.gateway_response
          : "Payment failed",
    verifiedVia: "webhook-and-api",
  });

  if (!result.processed) {
    console.info(
      `Paystack failure event was already processed or order is no longer pending: ${order.id}.`
    );
    return;
  }

  console.info(
    `Paystack failure event verified and processed for order ${order.id}.`
  );
}

// -----------------------------------------------------
// STORE SETTLEMENT TRANSFER EVENTS
// -----------------------------------------------------

async function handleSettlementTransfer(
  eventName: string,
  data: PaystackEventData
) {
  const reference = data.reference;

  if (!reference || typeof reference !== "string") {
    throw new Error("Paystack transfer event has no reference.");
  }

  if (
    typeof data.amount !== "number" ||
    !Number.isSafeInteger(data.amount) ||
    data.amount <= 0
  ) {
    throw new Error("Invalid Paystack transfer amount.");
  }

  if (
    typeof data.currency !== "string" ||
    data.currency.toUpperCase() !== "GHS"
  ) {
    throw new Error("Unexpected Paystack transfer currency.");
  }

  const settlement = await db.storeSettlement.findUnique({
    where: {
      transferReference: reference,
    },
  });

  if (!settlement) {
    throw new Error(
      `Settlement not found for transfer reference ${reference}.`
    );
  }

  const expectedAmount = Math.round(
    Number(settlement.netAmount.toString()) * 100
  );

  // Amount mismatch requires reconciliation.
  if (data.amount !== expectedAmount) {
    await db.$transaction(async (tx) => {
      const updated = await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: {
            in: ["PROCESSING", "SUCCESSFUL", "FAILED"],
          },
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason:
            "Paystack transfer webhook amount does not match settlement amount.",
        },
      });

      if (updated.count !== 1) {
        return;
      }

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description: "Paystack transfer amount mismatch.",
          metadata: {
            reference,
            expectedAmount,
            receivedAmount: data.amount,
            event: eventName,
          },
        },
      });
    });

    console.error(
      `Settlement amount mismatch for ${reference}.`
    );

    return;
  }

  let newStatus:
    | "SUCCESSFUL"
    | "FAILED"
    | "REVERSED";

  let eventType:
    | "TRANSFER_SUCCESS"
    | "TRANSFER_FAILED"
    | "TRANSFER_REVERSED";

  if (eventName === "transfer.success") {
    newStatus = "SUCCESSFUL";
    eventType = "TRANSFER_SUCCESS";
  } else if (eventName === "transfer.failed") {
    newStatus = "FAILED";
    eventType = "TRANSFER_FAILED";
  } else if (eventName === "transfer.reversed") {
    newStatus = "REVERSED";
    eventType = "TRANSFER_REVERSED";
  } else {
    throw new Error(`Unsupported transfer event: ${eventName}`);
  }

  // Ignore duplicate terminal notifications.
  if (
    settlement.status === "SUCCESSFUL" &&
    newStatus === "SUCCESSFUL"
  ) {
    return;
  }

  if (
    settlement.status === "FAILED" &&
    newStatus === "FAILED"
  ) {
    return;
  }

  if (
    settlement.status === "REVERSED" &&
    newStatus === "REVERSED"
  ) {
    return;
  }

  // A reversal can arrive after a successful transfer.
  const validTransition =
    (settlement.status === "PROCESSING" &&
      (newStatus === "SUCCESSFUL" || newStatus === "FAILED")) ||
    (settlement.status === "SUCCESSFUL" &&
      newStatus === "REVERSED");

  if (!validTransition) {
    // Conflicting terminal events require reconciliation.
    if (
      settlement.status === "SUCCESSFUL" ||
      settlement.status === "FAILED" ||
      settlement.status === "REVERSED"
    ) {
      await db.$transaction(async (tx) => {
        const updated = await tx.storeSettlement.updateMany({
          where: {
            id: settlement.id,
            status: settlement.status,
          },
          data: {
            status: "REQUIRES_RECONCILIATION",
            failureReason:
              "Conflicting or out-of-order Paystack transfer event.",
          },
        });

        if (updated.count !== 1) {
          return;
        }

        await tx.settlementEvent.create({
          data: {
            settlementId: settlement.id,
            eventType: "RECONCILIATION_REQUIRED",
            description:
              "Conflicting Paystack transfer notification requires reconciliation.",
            metadata: {
              reference,
              currentStatus: settlement.status,
              receivedEvent: eventName,
            },
          },
        });
      });

      return;
    }

    console.warn(
      `Ignoring transfer event ${eventName} for settlement ${settlement.id} in state ${settlement.status}.`
    );

    return;
  }

  // Update settlement and record its event atomically.
  await db.$transaction(async (tx) => {
    const updated = await tx.storeSettlement.updateMany({
      where: {
        id: settlement.id,
        status: settlement.status,
        transferReference: reference,
      },
      data: {
        status: newStatus,
        providerTransferCode:
          typeof data.transfer_code === "string"
            ? data.transfer_code
            : undefined,
        completedAt:
          newStatus === "SUCCESSFUL"
            ? new Date()
            : undefined,
        failureReason:
          newStatus === "SUCCESSFUL"
            ? null
            : newStatus === "FAILED"
              ? "Paystack confirmed transfer failure."
              : "Paystack reversed the transfer. Reconciliation required.",
      },
    });

    if (updated.count !== 1) {
      throw new Error("Settlement state changed during webhook processing.");
    }

    // Do not set the event's unique reference here.
    // The transfer reference is already associated with
    // the settlement's initiation event.
    await tx.settlementEvent.create({
      data: {
        settlementId: settlement.id,
        eventType,
        description: `Paystack confirmed ${eventName}.`,
        metadata: {
          reference,
          transferCode:
            typeof data.transfer_code === "string"
              ? data.transfer_code
              : null,
          amount: data.amount,
          currency: data.currency,
          providerStatus: data.status ?? null,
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
            reference,
            amount: data.amount,
          },
        },
      });
    }
  });

  console.info(
    `Settlement ${settlement.id} updated to ${newStatus}.`
  );
}

// -----------------------------------------------------
// MAIN PAYSTACK WEBHOOK
// -----------------------------------------------------

export async function POST(req: Request) {
  const webhookSecret = process.env.PAYSTACK_WEBHOOK_SECRET;
  const legacySecret = process.env.PAYSTACK_SECRET_KEY;

  if (!webhookSecret && !legacySecret) {
    console.error("Paystack webhook secrets are not configured.");

    return jsonError(
      "Webhook processing is unavailable.",
      500
    );
  }

  try {
    // Preserve the exact raw request body for signature verification.
    const rawBody = Buffer.from(await req.arrayBuffer());

    if (!verifySignature(rawBody, req.headers)) {
      return jsonError("Invalid signature.", 401);
    }

    let event: {
      event?: string;
      data?: PaystackEventData;
    };

    try {
      event = JSON.parse(
        rawBody.toString("utf8")
      );
    } catch {
      return jsonError("Invalid JSON payload.", 400);
    }

    if (
      !event ||
      typeof event.event !== "string" ||
      !event.data ||
      typeof event.data !== "object"
    ) {
      return jsonError("Invalid webhook payload.", 400);
    }

    const data = event.data;

    switch (event.event) {
      case "charge.success":
        await handleChargeSuccess(data);
        break;

      case "charge.failed":
        await handleChargeFailed(data);
        break;

      case "transfer.success":
      case "transfer.failed":
      case "transfer.reversed":
        await handleSettlementTransfer(event.event, data);
        break;

      case "refund.pending":
      case "refund.processing":
      case "refund.processed":
      case "refund.failed":
      case "refund.needs-attention": {
        const expectedStatus = event.event.slice(
          "refund.".length
        );

        if (
          data.status?.toLowerCase() !== expectedStatus
        ) {
          throw new Error(
            "Paystack refund event/status mismatch."
          );
        }

        await finalizeRefundOperation(data);
        break;
      }

      default:
        return NextResponse.json({
          received: true,
          ignored: true,
        });
    }

    return NextResponse.json({
      received: true,
    });
  } catch (error) {
    console.error(
      "Paystack webhook processing failed:",
      error
    );

    return jsonError(
      "Webhook processing failed.",
      500
    );
  }
}
