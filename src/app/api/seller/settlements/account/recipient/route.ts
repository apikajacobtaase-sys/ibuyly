import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { db } from "@/lib/db";
import {
  authorizeSellerOwner,
  ACTIVE_STORE_COOKIE,
} from "@/lib/seller-auth";

import { createSettlementRecipient } from "@/lib/settlements/paystack-recipient";

export const runtime = "nodejs";

export async function POST() {
  try {
    const access = await authorizeSellerOwner();

    if (!access.authorized) {
      return access.response;
    }

    const cookieStore = await cookies();
    const storeId = cookieStore.get(ACTIVE_STORE_COOKIE)?.value;

    if (!storeId) {
      return NextResponse.json(
        { error: "Select a store first." },
        { status: 400 },
      );
    }

    const store = await db.store.findFirst({
      where: {
        id: storeId,
        sellerId: access.sellerId,
      },
      select: {
        id: true,
        settlementAccount: true,
      },
    });

    if (!store || !store.settlementAccount) {
      return NextResponse.json(
        { error: "No settlement account found." },
        { status: 404 },
      );
    }

    const account = store.settlementAccount;

    if (!account.verifiedAt) {
      return NextResponse.json(
        { error: "Verify the wallet number before proceeding." },
        { status: 400 },
      );
    }

    if (account.status === "ACTIVE" && account.paystackRecipientCode) {
      return NextResponse.json({
        success: true,
        message: "Paystack recipient is already configured.",
        recipientCode: account.paystackRecipientCode,
      });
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
          error: "Recipient was created, but the account changed during setup. Retry to synchronize it.",
        },
        { status: 409 },
      );
    }

    return NextResponse.json({
      success: true,
      message: "Settlement wallet successfully connected to Paystack.",
      recipientCode: recipient.recipientCode,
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