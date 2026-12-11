 import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { initiateStoreSettlement } from "@/lib/settlements/paystack-transfer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const BATCH_SIZE = 2;

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;

  if (
    !cronSecret ||
    request.headers.get("authorization") !== `Bearer ${cronSecret}`
  ) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 },
    );
  }

  if (!process.env.PAYSTACK_SECRET_KEY) {
    return NextResponse.json(
      { error: "Paystack configuration is missing." },
      { status: 500 },
    );
  }

  const now = new Date();

  const errors: Array<{
    settlementId: string;
    error: string;
  }> = [];

  let initiated = 0;
  let scheduledRetries = 0;
  let examined = 0;

  try {
    const settlements = await db.storeSettlement.findMany({
      where: {
        status: "PENDING",
        attemptCount: {
          gt: 0,
          lt: 3,
        },
        nextRetryAt: {
          lte: now,
        },
        order: {
          status: "CONFIRMED",
        },
      },
      select: {
        id: true,
      },
      orderBy: {
        nextRetryAt: "asc",
      },
      take: BATCH_SIZE,
    });

    examined = settlements.length;

    for (const settlement of settlements) {
      try {
        await initiateStoreSettlement(settlement.id);
        initiated++;
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : "Unknown settlement retry error.";

        if (
          message.includes(
            "Insufficient Paystack balance. Settlement retry scheduled.",
          )
        ) {
          scheduledRetries++;
        } else {
          errors.push({
            settlementId: settlement.id,
            error: message,
          });
        }
      }
    }

    return NextResponse.json({
      success: true,
      examined,
      initiated,
      scheduledRetries,
      failedToInitiate: errors.length,
      errors,
      checkedAt: now.toISOString(),
    });
  } catch (error) {
    console.error("Settlement retry cron failed:", error);

    return NextResponse.json(
      {
        success: false,
        error:
          error instanceof Error
            ? error.message
            : "Settlement retry cron failed.",
      },
      { status: 500 },
    );
  }
}