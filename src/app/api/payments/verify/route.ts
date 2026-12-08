 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { confirmSuccessfulPayment } from "@/lib/payments/confirm-successful-payment";
import { handleFailedPayment } from "@/lib/payments/handle-failed-payment";

export const runtime = "nodejs";

type PaystackVerificationResponse = {
  status?: boolean;
  message?: string;
  data?: {
    reference?: string;
    status?: string;
    amount?: number;
    currency?: string;
    gateway_response?: string;
    [key: string]: unknown;
  };
};

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function toCents(value: number): number {
  if (!Number.isFinite(value)) {
    throw new Error("Invalid monetary value.");
  }

  return Math.round(value * 100);
}

export async function POST(req: Request) {
  try {
    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return jsonError("A valid JSON request body is required.", 400);
    }

    if (
      typeof body !== "object" ||
      body === null ||
      !("reference" in body) ||
      typeof body.reference !== "string" ||
      body.reference.trim().length === 0 ||
      body.reference.length > 200
    ) {
      return jsonError("A valid payment reference is required.", 400);
    }

    const paymentReference = body.reference.trim();

    const order = await db.order.findUnique({
      where: {
        paymentReference,
      },
      include: {
        payment: true,
      },
    });

    if (!order) {
      return jsonError("Order not found for this payment reference.", 404);
    }

    if (!order.payment) {
      return jsonError("No payment record exists for this order.", 409);
    }

    if (order.payment.status === "SUCCESSFUL") {
      return NextResponse.json({
        success: true,
        alreadyVerified: true,
        orderId: order.id,
        message: "Payment has already been verified.",
      });
    }

    if (order.payment.status !== "PENDING") {
      return NextResponse.json(
        {
          error: "This payment is no longer pending.",
          paymentStatus: order.payment.status,
        },
        { status: 409 }
      );
    }

    if (order.status !== "PENDING") {
      return jsonError("This order is no longer pending.", 409);
    }

    const secretKey = process.env.PAYSTACK_SECRET_KEY;

    if (!secretKey) {
      console.error(
        "[PAYMENT VERIFY] PAYSTACK_SECRET_KEY is not configured."
      );

      return jsonError(
        "Payment verification is temporarily unavailable.",
        500
      );
    }

    let paystackResponse: Response;

    try {
      paystackResponse = await fetch(
        `https://api.paystack.co/transaction/verify/${encodeURIComponent(
          paymentReference
        )}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${secretKey}`,
            "Content-Type": "application/json",
          },
          cache: "no-store",
          signal: AbortSignal.timeout(15000),
        }
      );
    } catch {
      return NextResponse.json(
        {
          error: "Unable to reach Paystack. Please retry verification.",
        },
        { status: 503 }
      );
    }

    let paystackResult: PaystackVerificationResponse;

    try {
      paystackResult =
        (await paystackResponse.json()) as PaystackVerificationResponse;
    } catch {
      return jsonError(
        "Paystack returned an invalid verification response.",
        502
      );
    }

    if (
      !paystackResponse.ok ||
      paystackResult.status !== true ||
      !paystackResult.data
    ) {
      return NextResponse.json(
        {
          error:
            "Paystack could not verify this transaction. Please retry.",
        },
        { status: 502 }
      );
    }

    const transaction = paystackResult.data;

    if (transaction.reference !== paymentReference) {
      return jsonError(
        "Paystack transaction reference does not match the order.",
        400
      );
    }

    if (
      transaction.status !== "success" &&
      transaction.status !== "failed"
    ) {
      return NextResponse.json(
        {
          error: "Payment has not reached a final status.",
          transactionStatus: transaction.status ?? "UNKNOWN",
          message: "Please retry verification later.",
        },
        { status: 409 }
      );
    }

    if (
      typeof transaction.amount !== "number" ||
      !Number.isSafeInteger(transaction.amount) ||
      transaction.amount <= 0
    ) {
      return jsonError(
        "Paystack returned an invalid transaction amount.",
        400
      );
    }

    if (
      typeof transaction.currency !== "string" ||
      transaction.currency.trim().length === 0
    ) {
      return jsonError(
        "Paystack returned an invalid transaction currency.",
        400
      );
    }

    const expectedAmountCents = toCents(
      order.payment.amount.toNumber()
    );

    if (transaction.amount !== expectedAmountCents) {
      console.error(
        `[PAYMENT VERIFY] Amount mismatch for order ${order.id}.`
      );

      return jsonError(
        "The transaction amount does not match the order payment.",
        400
      );
    }

    if (
      transaction.currency.toUpperCase() !==
      order.payment.currency.toUpperCase()
    ) {
      console.error(
        `[PAYMENT VERIFY] Currency mismatch for order ${order.id}.`
      );

      return jsonError(
        "The transaction currency does not match the order payment.",
        400
      );
    }

    const responseJson = JSON.parse(
      JSON.stringify(transaction)
    ) as Prisma.InputJsonValue;

    // Handle confirmed failed transactions.
    if (transaction.status === "failed") {
      const failureReason =
        typeof transaction.gateway_response === "string"
          ? transaction.gateway_response
          : "Payment failed";

      const result = await handleFailedPayment({
        orderId: order.id,
        paystackResponse: responseJson,
        failureReason,
        verifiedVia: "verify",
      });

      const latestState = await db.order.findUnique({
        where: {
          id: order.id,
        },
        select: {
          status: true,
          payment: {
            select: {
              status: true,
            },
          },
        },
      });

      if (
        result.processed ||
        (latestState?.payment?.status === "FAILED" &&
          latestState.status === "CANCELLED")
      ) {
        console.info(
          `[PAYMENT VERIFY] Failed payment processed and reservations released for order ${order.id}.`
        );

        return NextResponse.json({
          success: false,
          paymentStatus: "FAILED",
          orderStatus: "CANCELLED",
          orderId: order.id,
          message:
            "Payment failed. Inventory and reservations have been restored.",
        });
      }

      return NextResponse.json(
        {
          error: "Payment state changed during failure processing.",
          paymentStatus:
            latestState?.payment?.status ?? "UNKNOWN",
          orderStatus: latestState?.status ?? "UNKNOWN",
        },
        { status: 409 }
      );
    }

    // Handle confirmed successful transactions.
    const result = await confirmSuccessfulPayment({
      reference: paymentReference,
      verifiedVia: "verify",
      paystackResponse: responseJson,
    });

    if (!result.claimed) {
      const latestPayment = await db.payment.findUnique({
        where: {
          orderId: order.id,
        },
        select: {
          status: true,
        },
      });

      if (latestPayment?.status === "SUCCESSFUL") {
        return NextResponse.json({
          success: true,
          alreadyVerified: true,
          orderId: order.id,
          message: "Payment has already been verified.",
        });
      }

      return NextResponse.json(
        {
          error:
            "The payment state changed during verification. Please check the order and retry if necessary.",
          paymentStatus: latestPayment?.status ?? "UNKNOWN",
        },
        { status: 409 }
      );
    }

    console.info(
      `[PAYMENT VERIFY] Payment confirmed successfully for order ${order.id}.`
    );

    return NextResponse.json({
      success: true,
      alreadyVerified: false,
      orderId: order.id,
      message: "Payment verified and order confirmed.",
    });
  } catch (error: unknown) {
    console.error("[PAYMENT VERIFY] Verification error:", error);

    return jsonError(
      "Payment verification failed. Please retry or contact support.",
      500
    );
  }
}