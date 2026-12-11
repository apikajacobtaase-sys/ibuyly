 import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin";
import { db } from "@/lib/db";
import { verifyStoreSettlementTransfer } from "@/lib/settlements/verify-paystack-transfer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{
    settlementId: string;
  }>;
}

export async function POST(
  _request: Request,
  { params }: RouteContext,
) {
  const auth = await requireAdmin();

  if (auth.error) return auth.error;

  try {
    const { settlementId } = await params;

    if (!settlementId || settlementId.length > 100) {
      return NextResponse.json(
        { error: "Invalid settlement ID." },
        { status: 400 },
      );
    }

    // Confirm the settlement exists and is eligible for verification.
    const settlement = await db.storeSettlement.findUnique({
      where: { id: settlementId },
      select: {
        id: true,
        status: true,
        transferReference: true,
      },
    });

    if (!settlement) {
      return NextResponse.json(
        { error: "Settlement not found." },
        { status: 404 },
      );
    }

    if (
      settlement.status !== "PROCESSING" &&
      settlement.status !== "REQUIRES_RECONCILIATION"
    ) {
      return NextResponse.json(
        {
          error: "Only processing or reconciliation-required settlements can be verified.",
          status: settlement.status,
        },
        { status: 409 },
      );
    }

    if (!settlement.transferReference) {
      return NextResponse.json(
        { error: "Settlement has no Paystack transfer reference." },
        { status: 409 },
      );
    }

    // Verify directly against Paystack.
    const result = await verifyStoreSettlementTransfer(settlement.id);

    // Record the administrator's verification action.
    await db.auditLog.create({
      data: {
        userId: auth.user.id,
        action: "STORE_SETTLEMENT_VERIFIED",
        resourceType: "StoreSettlement",
        resourceId: settlement.id,
        metadata: {
          reference: result.reference,
          previousStatus: settlement.status,
          newStatus: result.status,
          providerStatus: result.providerStatus,
          message: result.message,
        },
      },
    });

    return NextResponse.json({
      success: result.success,
      message: result.message,
      settlement: {
        id: result.settlementId,
        reference: result.reference,
        status: result.status,
        providerStatus: result.providerStatus,
      },
    });
  } catch (error) {
    console.error("Admin settlement verification error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to verify settlement.",
      },
      { status: 502 },
    );
  }
}