import { NextResponse } from "next/server";
import { cookies } from "next/headers";

import { db } from "@/lib/db";
import {
  authorizeSellerOwner,
  ACTIVE_STORE_COOKIE,
} from "@/lib/seller-auth";

import {
  verifyOtpHash,
  OTP_MAX_ATTEMPTS,
} from "@/lib/cod/otp";

import { z } from "zod";

export const runtime = "nodejs";

const verifySchema = z.object({
  otp: z.string().regex(/^\d{6}$/, "Enter a valid six-digit OTP."),
});

export async function POST(request: Request) {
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

    const body = await request.json();
    const parsed = verifySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Enter a valid six-digit verification code.",
        },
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
        settlementAccount: {
          select: {
            id: true,
            status: true,
          },
        },
      },
    });

    if (!store) {
      return NextResponse.json(
        { error: "Store not found or access denied." },
        { status: 404 },
      );
    }

    if (store.settlementAccount?.status === "ACTIVE") {
      return NextResponse.json(
        { error: "This settlement account is already active." },
        { status: 409 },
      );
    }

    const challenge = await db.storeSettlementVerification.findUnique({
      where: { storeId },
    });

    if (!challenge) {
      return NextResponse.json(
        {
          error: "No pending verification found. Register the wallet first.",
        },
        { status: 404 },
      );
    }

    if (challenge.expiresAt <= new Date()) {
      await db.storeSettlementVerification.deleteMany({
        where: { storeId, id: challenge.id },
      });

      return NextResponse.json(
        {
          error: "Verification code expired. Register the wallet again.",
        },
        { status: 410 },
      );
    }

    if (challenge.attempts >= OTP_MAX_ATTEMPTS) {
      return NextResponse.json(
        {
          error: "Maximum verification attempts reached. Request a new code.",
        },
        { status: 429 },
      );
    }

    const isValid = verifyOtpHash(
      parsed.data.otp,
      challenge.otpHash,
    );

    if (!isValid) {
      await db.storeSettlementVerification.updateMany({
        where: {
          id: challenge.id,
          attempts: { lt: OTP_MAX_ATTEMPTS },
        },
        data: {
          attempts: { increment: 1 },
        },
      });

      return NextResponse.json(
        {
          error: "Incorrect verification code.",
          remainingAttempts: Math.max(
            0,
            OTP_MAX_ATTEMPTS - challenge.attempts - 1,
          ),
        },
        { status: 400 },
      );
    }
    const result = await db.$transaction(async (tx) => {
      const currentChallenge =
        await tx.storeSettlementVerification.findUnique({
          where: { storeId },
        });

      if (
        !currentChallenge ||
        currentChallenge.id !== challenge.id ||
        currentChallenge.expiresAt <= new Date() ||
        currentChallenge.attempts >= OTP_MAX_ATTEMPTS
      ) {
        throw new Error("VERIFICATION_EXPIRED_OR_INVALID");
      }

      const account = await tx.storeSettlementAccount.upsert({
        where: { storeId },
        create: {
          storeId,
          provider: currentChallenge.provider,
          accountName: currentChallenge.accountName,
          encryptedAccountNumber:
            currentChallenge.encryptedAccountNumber,
          accountNumberLast4:
            currentChallenge.accountNumberLast4,
          status: "PENDING",
          verifiedAt: new Date(),
        },
        update: {
          provider: currentChallenge.provider,
          accountName: currentChallenge.accountName,
          encryptedAccountNumber:
            currentChallenge.encryptedAccountNumber,
          accountNumberLast4:
            currentChallenge.accountNumberLast4,
          status: "PENDING",
          verifiedAt: new Date(),
          paystackRecipientCode: null,
        },
        select: {
          id: true,
          provider: true,
          accountName: true,
          accountNumberLast4: true,
          status: true,
          verifiedAt: true,
        },
      });

      await tx.storeSettlementVerification.delete({
        where: { storeId },
      });

      return account;
    });

    return NextResponse.json({
      success: true,
      message:
        "Wallet number verified successfully. The settlement account is pending recipient setup.",
      settlementAccount: result,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "VERIFICATION_EXPIRED_OR_INVALID"
    ) {
      return NextResponse.json(
        {
          error: "Verification expired or is no longer valid. Request a new code.",
        },
        { status: 409 },
      );
    }

    console.error("Settlement OTP verification error:", error);

    return NextResponse.json(
      { error: "Unable to verify settlement account." },
      { status: 500 },
    );
  }
}