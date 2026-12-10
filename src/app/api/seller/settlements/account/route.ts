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
import { sendArkeselSms } from "@/lib/arkesel";

export const runtime = "nodejs";

const accountSchema = z.object({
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

export async function GET() {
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

    const cookieStore = await cookies();
    const storeId = cookieStore.get(ACTIVE_STORE_COOKIE)?.value;

    if (!storeId) {
      return NextResponse.json(
        { error: "Select a store first." },
        { status: 400 },
      );
    }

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
          error: "Maximum OTP resends reached. Try again after the current verification expires.",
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
      },
    });

    const smsResult = await sendArkeselSms(
      phoneNumber,
      `Your iBUY settlement account verification code is ${otp}. It expires in ${OTP_EXPIRY_MINUTES} minutes. Do not share this code.`,
    );

    if (!smsResult.success) {
      await db.storeSettlementVerification.deleteMany({
        where: {
          storeId,
          otpHash,
        },
      });

      console.error(
        "Settlement OTP delivery failed:",
        smsResult.error,
      );

      return NextResponse.json(
        {
          error: "Unable to send verification code. Please try again.",
        },
        { status: 502 },
      );
    }

    return NextResponse.json(
      {
        success: true,
        message: "Verification code sent successfully.",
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