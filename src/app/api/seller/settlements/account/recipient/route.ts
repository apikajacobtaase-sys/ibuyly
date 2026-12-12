 import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db";
import { authorizeSellerOwner } from "@/lib/seller-auth";

import { createSettlementRecipient } from "@/lib/settlements/paystack-recipient";

export const runtime = "nodejs";

const recipientSchema = z.object({
  storeId: z.string().min(1).max(100),
});

export async function POST(request: Request) {
  try {
    const access = await authorizeSellerOwner();

    if (!access.authorized) {
      return access.response;
    }

    const body = await request.json();
    const parsed = recipientSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        { error: "A valid store ID is required." },
        { status: 400 },
      );
    }

    const { storeId } = parsed.data;

    const store = await db.store.findFirst({
      where: {
        id: storeId,
        sellerId: access.sellerId,
      },
      select: {
        id: true,
        approvalStatus: true,
        isActive: true,
        settlementAccount: true,
      },
    });

    if (!store) {
      return NextResponse.json(
        { error: "Store not found or access denied." },
        { status: 404 },
      );
    }

    const canConfigureSettlement =
      store.approvalStatus === "PENDING_REVIEW" ||
      (store.approvalStatus === "APPROVED" && store.isActive);

    if (!canConfigureSettlement) {
      return NextResponse.json(
        {
          error:
            "Settlement recipient setup is only available for stores awaiting review or approved active stores.",
        },
        { status: 403 },
      );
    }

    if (!store.settlementAccount) {
      return NextResponse.json(
        { error: "No settlement account found." },
        { status: 404 },
      );
    }

    const account = store.settlementAccount;

    if (account.status === "ACTIVE" && account.paystackRecipientCode) {
      return NextResponse.json({
        success: true,
        message: "Paystack recipient is already configured.",
      });
    }

    if (!account.verifiedAt) {
      return NextResponse.json(
        { error: "Verify the wallet number before proceeding." },
        { status: 400 },
      );
    }

    if (account.status !== "PENDING") {
      return NextResponse.json(
        { error: "This settlement account cannot be configured." },
        { status: 409 },
      );
    }

    const recipient = await createSettlementRecipient({
      provider: account.provider,
      accountName: account.accountName,
      encryptedAccountNumber: account.encryptedAccountNumber,
    });

    if (!recipient.active) {
      return NextResponse.json(
        {
          error: "Paystack created the recipient, but it is not active.",
        },
        { status: 409 },
      );
    }

    const updated = await db.storeSettlementAccount.updateMany({
      where: {
        id: account.id,
        store: {
          sellerId: access.sellerId,
          OR: [
            { approvalStatus: "PENDING_REVIEW" },
            { approvalStatus: "APPROVED", isActive: true },
          ],
        },
        status: "PENDING",
        verifiedAt: { not: null },
      },
      data: {
        paystackRecipientCode: recipient.recipientCode,
        status: "ACTIVE",
      },
    });

    if (updated.count !== 1) {
      return NextResponse.json(
        {
          error:
            "Recipient was created, but the account or store status changed during setup. Please retry or contact support.",
        },
        { status: 409 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "Settlement wallet successfully connected to Paystack.",
    });
  } catch (error) {
    console.error("Paystack recipient setup error:", error);

    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Unable to configure Paystack recipient.",
      },
      { status: 502 },
    );
  }
}