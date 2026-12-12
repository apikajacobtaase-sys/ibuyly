
import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { z } from "zod";

import { db } from "@/lib/db";
import {
  authorizeSellerOwner,
  ACTIVE_STORE_COOKIE,
} from "@/lib/seller-auth";

import {
  generateOtp,
  hashOtp,
  OTP_EXPIRY_MINUTES,
  OTP_MAX_RESENDS,
} from "@/lib/cod/otp";

import { encryptSettlementAccount } from "@/lib/settlements/encryption";
import { sendBmsOtpSms } from "@/lib/mnotify";
import { sendEmail } from "@/lib/email";

export const runtime = "nodejs";

const accountSchema = z.object({
  storeId: z.string().min(1).max(100).optional(),
  provider: z.enum(["MTN", "TELECEL"]),
  accountName: z.string().trim().min(2).max(100),
  accountNumber: z.string().trim().min(10).max(15),
  phoneNumber: z.string().trim().min(10).max(15),
});

function normalizeGhanaPhone(value: string): string | null {
  const digits = value.replace(/\D/g, "");

  let normalized = digits;

  if (digits.startsWith("0") && digits.length === 10) {
    normalized = `233${digits.slice(1)}`;
  } else if (digits.startsWith("233") && digits.length === 12) {
    normalized = digits;
  } else {
    return null;
  }

  if (!/^233[235]\d{8}$/.test(normalized)) {
    return null;
  }

  return normalized;
}

async function resolveStoreId(
  suppliedStoreId?: string,
): Promise<string | undefined> {
  if (suppliedStoreId) return suppliedStoreId;

  const cookieStore = await cookies();
  return cookieStore.get(ACTIVE_STORE_COOKIE)?.value;
}

export async function GET(request: Request) {
  try {
    const access = await authorizeSellerOwner();

    if (!access.authorized) {
      return access.response;
    }

    const { searchParams } = new URL(request.url);
    const suppliedStoreId = searchParams.get("storeId") ?? undefined;

    const storeId = await resolveStoreId(suppliedStoreId);

    if (!storeId) {
      return NextResponse.json(
        { error: "A store must be selected." },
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
        name: true,
        settlementAccount: {
          select: {
            id: true,
            provider: true,
            accountName: true,
            accountNumberLast4: true,
            status: true,
            verifiedAt: true,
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

    return NextResponse.json({
      store: {
        id: store.id,
        name: store.name,
      },
      settlementAccount: store.settlementAccount,
    });
  } catch (error) {
    console.error("Settlement account GET error:", error);

    return NextResponse.json(
      { error: "Unable to retrieve settlement account." },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  try {
    const access = await authorizeSellerOwner();

    if (!access.authorized) {
      return access.response;
    }

    // Retrieve the authenticated seller owner's registered email.
    // Never accept the email address from the client.
    const owner = await db.user.findUnique({
      where: { id: access.userId },
      select: { email: true },
    });

    const ownerEmail = owner?.email?.trim() || null;

    const body = await request.json();
    const parsed = accountSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid settlement account details.",
          details: parsed.error.flatten(),
        },
        { status: 400 },
      );
    }

    const storeId = await resolveStoreId(parsed.data.storeId);

    if (!storeId) {
      return NextResponse.json(
        { error: "A store must be selected." },
        { status: 400 },
      );
    }

    const { provider, accountName } = parsed.data;

    const accountNumber = normalizeGhanaPhone(
      parsed.data.accountNumber,
    );

    const phoneNumber = normalizeGhanaPhone(
      parsed.data.phoneNumber,
    );

    if (!accountNumber || !phoneNumber) {
      return NextResponse.json(
        { error: "Enter a valid Ghanaian mobile money number." },
        { status: 400 },
      );
    }

    if (accountNumber !== phoneNumber) {
      return NextResponse.json(
        {
          error: "The wallet number and OTP phone number must match.",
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
            "Settlement account setup is only available for stores awaiting review or approved active stores.",
        },
        { status: 403 },
      );
    }

    if (store.settlementAccount?.status === "ACTIVE") {
      return NextResponse.json(
        {
          error:
            "This store already has an active settlement account. Use the account-change verification process.",
        },
        { status: 409 },
      );
    }

    const existingChallenge =
      await db.storeSettlementVerification.findUnique({
        where: { storeId },
        select: {
          id: true,
          resendCount: true,
          expiresAt: true,
        },
      });

    if (
      existingChallenge &&
      existingChallenge.expiresAt > new Date() &&
      existingChallenge.resendCount >= OTP_MAX_RESENDS
    ) {
      return NextResponse.json(
        {
          error:
            "Maximum OTP resends reached. Try again after the current verification expires.",
        },
        { status: 429 },
      );
    }

    const otp = generateOtp();
    const otpHash = hashOtp(otp);

    const encryptedAccountNumber =
      encryptSettlementAccount(accountNumber);

    const expiresAt = new Date(
      Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000,
    );

    const last4 = accountNumber.slice(-4);

    await db.storeSettlementVerification.upsert({
      where: { storeId },
      create: {
        storeId,
        provider,
        accountName,
        encryptedAccountNumber,
        accountNumberLast4: last4,
        phoneNumber,
        otpHash,
        expiresAt,
        attempts: 0,
        resendCount: 0,
        lastSentAt: new Date(),

        smsStatus: "PENDING",

        emailAddress: ownerEmail,
        emailStatus: "PENDING",
      },
      update: {
        provider,
        accountName,
        encryptedAccountNumber,
        accountNumberLast4: last4,
        phoneNumber,
        otpHash,
        expiresAt,
        attempts: 0,
        resendCount: {
          increment: 1,
        },
        lastSentAt: new Date(),

        smsMessageId: null,
        smsStatus: "PENDING",
        smsStatusUpdatedAt: null,
        smsProviderError: null,

        emailAddress: ownerEmail,
        emailMessageId: null,
        emailStatus: "PENDING",
        emailStatusUpdatedAt: null,
        emailProviderError: null,
      },
    });

    // Send the same OTP through SMS and email independently.
    const [smsResult, emailResult] = await Promise.all([
      sendBmsOtpSms(
        phoneNumber,
        `Your iBUY settlement account verification code is ${otp}. It expires in ${OTP_EXPIRY_MINUTES} minutes. Do not share this code.`,
      ).catch((error) => ({
        success: false as const,
        error:
          error instanceof Error
            ? error.message
            : "BMS SMS submission failed.",
      })),

      ownerEmail
        ? sendEmail({
            to: ownerEmail,
            subject: "iBUY Settlement Account Verification",
            html: `
              <div style="font-family:Arial,sans-serif;max-width:520px;margin:auto;padding:24px;color:#222">
                <h2>Verify your settlement account</h2>
                <p>Your iBUY settlement account verification code is:</p>
                <div style="font-size:32px;font-weight:bold;letter-spacing:8px;padding:16px;background:#f5f5f5;text-align:center">
                  ${otp}
                </div>
                <p>This code expires in ${OTP_EXPIRY_MINUTES} minutes.</p>
                <p>Do not share this code with anyone.</p>
                <p>iBUY Africa</p>
              </div>
            `,
          }).catch((error) => ({
            success: false as const,
            error:
              error instanceof Error
                ? error.message
                : "Email submission failed.",
          }))
        : Promise.resolve({
            success: false as const,
            error: "Seller owner's registered email address is unavailable.",
          }),
    ]);

    const smsAccepted =
      smsResult.success &&
      "messageId" in smsResult &&
      !!smsResult.messageId;

    const emailAccepted =
      emailResult.success &&
      "id" in emailResult &&
      !!emailResult.id;

    // Save delivery results independently.
    await db.storeSettlementVerification.updateMany({
      where: {
        storeId,
        otpHash,
      },
      data: {
        smsMessageId: smsAccepted ? smsResult.messageId : null,
        smsStatus: smsAccepted ? "SUBMITTED" : "FAILED",
        smsStatusUpdatedAt: new Date(),
        smsProviderError: smsAccepted
          ? null
          : smsResult.error || "BMS SMS submission failed.",

        emailAddress: ownerEmail,
        emailMessageId: emailAccepted ? emailResult.id : null,
        emailStatus: emailAccepted ? "SUBMITTED" : "FAILED",
        emailStatusUpdatedAt: new Date(),
        emailProviderError: emailAccepted
          ? null
          : emailResult.error || "Email submission failed.",
      },
    });

    // The OTP remains valid if either channel accepted it.
    if (!smsAccepted && !emailAccepted) {
      return NextResponse.json(
        {
          error:
            "Unable to deliver the verification code through SMS or email. Please try again later.",
        },
        { status: 502 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Verification code submitted successfully.",
        delivery: {
          sms: smsAccepted ? "SUBMITTED" : "FAILED",
          email: emailAccepted ? "SUBMITTED" : "FAILED",
        },
        expiresInMinutes: OTP_EXPIRY_MINUTES,
        destination: `*******${last4}`,
      },
      { status: 200 },
    );
  } catch (error) {
    console.error("Settlement account registration error:", error);

    return NextResponse.json(
      { error: "Unable to register settlement account." },
      { status: 500 },
    );
  }
}