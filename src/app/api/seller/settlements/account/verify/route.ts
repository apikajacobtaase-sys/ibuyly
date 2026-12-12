 import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db";
import { authorizeSellerOwner } from "@/lib/seller-auth";

import {
  verifyOtpHash,
  OTP_MAX_ATTEMPTS,
} from "@/lib/cod/otp";

export const runtime = "nodejs";

const verifySchema = z.object({
  storeId: z.string().min(1).max(100),
  otp: z.string().regex(/^\d{6}$/, "Enter a valid six-digit OTP."),
});

const storeEmailSchema = z
  .string()
  .trim()
  .email()
  .max(254);

function hasAcceptedDelivery(challenge: {
  smsStatus: string;
  emailStatus: string;
}): boolean {
  return (
    challenge.smsStatus === "SUBMITTED" ||
    challenge.emailStatus === "SUBMITTED"
  );
}

export async function POST(request: Request) {
  try {
    const access = await authorizeSellerOwner();

    if (!access.authorized) {
      return access.response;
    }

    const body = await request.json();
    const parsed = verifySchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Enter a valid store ID and six-digit verification code.",
        },
        { status: 400 },
      );
    }

    const { storeId, otp } = parsed.data;

    const store = await db.store.findFirst({
      where: {
        id: storeId,
        sellerId: access.sellerId,
      },
      select: {
        id: true,
        approvalStatus: true,
        isActive: true,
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

    const canConfigureSettlement =
      store.approvalStatus === "PENDING_REVIEW" ||
      (store.approvalStatus === "APPROVED" && store.isActive);

    if (!canConfigureSettlement) {
      return NextResponse.json(
        {
          error:
            "Settlement account verification is only available for stores awaiting review or approved active stores.",
        },
        { status: 403 },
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

    // At least one delivery channel must have accepted the OTP.
    if (!hasAcceptedDelivery(challenge)) {
      return NextResponse.json(
        {
          error:
            "The verification code was not successfully submitted through either channel. Please register the wallet again.",
        },
        { status: 409 },
      );
    }

    if (challenge.expiresAt <= new Date()) {
      await db.storeSettlementVerification.deleteMany({
        where: {
          storeId,
          id: challenge.id,
        },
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

    const isValid = verifyOtpHash(otp, challenge.otpHash);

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
      const currentStore = await tx.store.findFirst({
        where: {
          id: storeId,
          sellerId: access.sellerId,
        },
        select: {
          approvalStatus: true,
          isActive: true,
          settlementAccount: {
            select: {
              status: true,
            },
          },
        },
      });

      if (!currentStore) {
        throw new Error("STORE_NOT_FOUND_OR_ACCESS_DENIED");
      }

      const stillEligible =
        currentStore.approvalStatus === "PENDING_REVIEW" ||
        (currentStore.approvalStatus === "APPROVED" &&
          currentStore.isActive);

      if (!stillEligible) {
        throw new Error("STORE_NOT_ELIGIBLE");
      }

      if (currentStore.settlementAccount?.status === "ACTIVE") {
        throw new Error("SETTLEMENT_ACCOUNT_ALREADY_ACTIVE");
      }

      const currentChallenge =
        await tx.storeSettlementVerification.findUnique({
          where: { storeId },
        });

      if (
        !currentChallenge ||
        currentChallenge.id !== challenge.id ||
        !hasAcceptedDelivery(currentChallenge) ||
        currentChallenge.expiresAt <= new Date() ||
        currentChallenge.attempts >= OTP_MAX_ATTEMPTS
      ) {
        throw new Error("VERIFICATION_EXPIRED_OR_INVALID");
      }

      // Save the store email only when the email provider accepted
      // the OTP submission and the stored address is valid.
      const emailResult = storeEmailSchema.safeParse(
        currentChallenge.emailAddress,
      );

      if (
        currentChallenge.emailStatus === "SUBMITTED" &&
        emailResult.success
      ) {
        await tx.store.update({
          where: {
            id: storeId,
          },
          data: {
            email: emailResult.data.toLowerCase(),
          },
        });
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
    if (error instanceof Error) {
      if (error.message === "VERIFICATION_EXPIRED_OR_INVALID") {
        return NextResponse.json(
          {
            error:
              "Verification expired or is no longer valid. Request a new code.",
          },
          { status: 409 },
        );
      }

      if (error.message === "STORE_NOT_FOUND_OR_ACCESS_DENIED") {
        return NextResponse.json(
          { error: "Store not found or access denied." },
          { status: 404 },
        );
      }

      if (error.message === "STORE_NOT_ELIGIBLE") {
        return NextResponse.json(
          {
            error: "This store is no longer eligible for settlement setup.",
          },
          { status: 403 },
        );
      }

      if (error.message === "SETTLEMENT_ACCOUNT_ALREADY_ACTIVE") {
        return NextResponse.json(
          { error: "This settlement account is already active." },
          { status: 409 },
        );
      }
    }

    console.error("Settlement OTP verification error:", error);

    return NextResponse.json(
      { error: "Unable to verify settlement account." },
      { status: 500 },
    );
  }
}