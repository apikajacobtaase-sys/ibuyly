 import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import {
  calculateSellerBalance,
  type FinancialRecordType,
  type PayoutStatus,
} from "@/lib/finance/accounting";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { authorizeSeller } from "@/lib/seller-auth";

export const dynamic = "force-dynamic";

type FinanceDb = Prisma.TransactionClient | typeof db;

const PayoutRequestSchema = z
  .object({
    amount: z
      .number()
      .finite()
      .positive()
      .max(100000000)
      .refine(
        (value) => Number.isInteger(value * 100),
        "Amount must have at most two decimal places"
      ),

    paymentMethod: z.enum(["BANK_TRANSFER", "MOBILE_MONEY"]),

    paymentDetails: z
      .object({
        accountName: z.string().trim().min(2).max(100),
        accountNumber: z.string().trim().min(5).max(40),
        bankName: z.string().trim().min(2).max(100).optional(),
        network: z.string().trim().min(2).max(50).optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (
      data.paymentMethod === "BANK_TRANSFER" &&
      !data.paymentDetails.bankName
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentDetails", "bankName"],
        message: "Bank name is required for bank transfers",
      });
    }

    if (
      data.paymentMethod === "MOBILE_MONEY" &&
      !data.paymentDetails.network
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["paymentDetails", "network"],
        message: "Mobile money network is required",
      });
    }
  });

function amountOf(value: Prisma.Decimal | number | string): number {
  return Number(value);
}

function isFinancialRecordType(
  value: string
): value is FinancialRecordType {
  return [
    "SALE",
    "FEE",
    "DISCOUNT",
    "REFUND",
    "FEE_REVERSAL",
    "DISCOUNT_REVERSAL",
    "ADJUSTMENT",
    "PAYOUT",
  ].includes(value);
}

function isPayoutStatus(value: string): value is PayoutStatus {
  return [
    "PENDING",
    "APPROVED",
    "PROCESSING",
    "PAID",
    "REJECTED",
    "FAILED",
  ].includes(value);
}

// ==========================================
// FINANCE DATA
// ==========================================
async function getSellerFinanceData(
  sellerId: string,
  client: FinanceDb = db,
  storeId?: string
) {
  const [records, accountRecords, payouts] = await Promise.all([
    // Transactions for the selected store.
    client.sellerFinancialRecord.findMany({
      where: {
        sellerId,
        ...(storeId ? { storeId } : {}),
      },
      orderBy: { createdAt: "desc" },
    }),

    // All financial records for the consolidated seller account.
    storeId
      ? client.sellerFinancialRecord.findMany({
          where: { sellerId },
        })
      : Promise.resolve(null),

    // Payouts always belong to the consolidated seller account.
    client.payout.findMany({
      where: { sellerId },
      orderBy: { createdAt: "desc" },
    }),
  ]);

  const balanceRecords = (accountRecords ?? records).map((record) => {
    if (!isFinancialRecordType(record.type)) {
      throw new Error(`Unsupported financial record type: ${record.type}`);
    }

    return {
      id: record.id,
      type: record.type,
      amount: amountOf(record.amount),
    };
  });

  const balancePayouts = payouts.map((payout) => {
    if (!isPayoutStatus(payout.status)) {
      throw new Error(`Unsupported payout status: ${payout.status}`);
    }

    return {
      id: payout.id,
      amount: amountOf(payout.amount),
      status: payout.status,
    };
  });

  // Seller-wide balance controls withdrawals.
  const accountBalance = calculateSellerBalance(
    balanceRecords,
    balancePayouts
  );

  // Store-level earnings exclude seller-account payouts.
  const storeBalance = calculateSellerBalance(
    records
      .filter((record) => record.type !== "PAYOUT")
      .map((record) => {
        if (!isFinancialRecordType(record.type)) {
          throw new Error(`Unsupported financial record type: ${record.type}`);
        }

        return {
          id: record.id,
          type: record.type,
          amount: amountOf(record.amount),
        };
      }),
    []
  );

  const grossSales = records
    .filter((record) => record.type === "SALE")
    .reduce((total, record) => total + amountOf(record.amount), 0);

  const marketplaceFees = records
    .filter((record) => record.type === "FEE")
    .reduce(
      (total, record) => total + Math.abs(amountOf(record.amount)),
      0
    );

  return {
    sellerId,
    storeId: storeId ?? null,
    grossSales: Number(grossSales.toFixed(2)),
    marketplaceFees: Number(marketplaceFees.toFixed(2)),
    netBalance: Number(storeBalance.earnedBalance.toFixed(2)),
    totalPaidOut: storeId ? null : Number(accountBalance.paidOut.toFixed(2)),
    availableBalance: storeId ? null : Number(accountBalance.availableBalance.toFixed(2)),
    payoutScope: "SELLER_ACCOUNT",
    currency: "GHS",

    records: records.map((record) => ({
      id: record.id,
      sellerId: record.sellerId,
      storeId: record.storeId,
      orderId: record.orderId,
      type: record.type,
      amount: amountOf(record.amount),
      description: record.description,
      createdAt: record.createdAt.toISOString(),
    })),

    pendingPayouts: storeId ? [] : payouts
      .filter((payout) =>
        ["PENDING", "APPROVED", "PROCESSING"].includes(payout.status)
      )
      .map((payout) => ({
        id: payout.id,
        amount: amountOf(payout.amount),
        paymentMethod: payout.paymentMethod || "UNKNOWN",
        status: payout.status,
        createdAt: payout.createdAt.toISOString(),
      })),
  };
}
// ==========================================
// GET: Seller financial records
// ==========================================
export async function GET(req: Request) {
  try {
    const access = await authorizeSeller("view_finances");

    if (!access.authorized) {
      return access.response;
    }

    const { searchParams } = new URL(req.url);

    const requestedStoreId =
      searchParams.get("storeId")?.trim() || undefined;

    // Never allow a user to request another store's finances
    // by manipulating the storeId query parameter.
    if (
      requestedStoreId &&
      requestedStoreId !== access.storeId
    ) {
      return NextResponse.json(
        { error: "You do not have access to this store's finances" },
        { status: 403 }
      );
    }

    // Every user views finances for their currently selected store.
const storeId = access.isOwner ? requestedStoreId : access.storeId;

    const finances = await getSellerFinanceData(
      access.sellerId,
      db,
      storeId
    );

    return NextResponse.json(finances);
  } catch (error) {
    console.error("[SELLER FINANCES] GET error:", error);

    return NextResponse.json(
      { error: "Failed to fetch seller finances" },
      { status: 500 }
    );
  }
}

// ==========================================
// POST: Request seller-account payout
// ==========================================
export async function POST(req: Request) {
  try {
    const access = await authorizeSeller("view_finances");

    if (!access.authorized) {
      return access.response;
    }

    if (!access.isOwner) {
      return NextResponse.json(
        { error: "Only the seller owner can request payouts" },
        { status: 403 }
      );
    }

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body" },
        { status: 400 }
      );
    }

    const parsed = PayoutRequestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid payout request",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const {
      amount,
      paymentMethod,
      paymentDetails,
    } = parsed.data;

    const result = await db.$transaction(async (tx) => {
      // Lock the seller profile to prevent concurrent payout
      // requests from spending the same available balance.
      const sellers = await tx.$queryRaw<Array<{ id: string }>>`
        SELECT id
        FROM seller_profiles
        WHERE id = ${access.sellerId}
          AND user_id = ${access.userId}
          AND is_active = true
          AND verification_status = 'VERIFIED'
        FOR UPDATE
      `;

      if (sellers.length === 0) {
        return {
          error: "Verified seller profile not found",
          status: 403,
        } as const;
      }

      // Payout requests use the consolidated seller account.
      const finances = await getSellerFinanceData(
        access.sellerId,
        tx
      );

      if (
        amount >
        (finances.availableBalance ?? 0) + 0.000001
      ) {
        return {
          error: "Insufficient available balance",
          availableBalance: finances.availableBalance,
          currency: "GHS",
          status: 400,
        } as const;
      }

      const payout = await tx.payout.create({
        data: {
          sellerId: access.sellerId,
          amount,
          currency: "GHS",
          status: "PENDING",
          paymentMethod,
          paymentDetails,
        },
      });

      return {
        payoutId: payout.id,
      } as const;
    });

    if ("error" in result) {
      return NextResponse.json(
        {
          error: result.error,
          ...("availableBalance" in result
            ? {
                availableBalance: result.availableBalance,
                currency: result.currency,
              }
            : {}),
        },
        { status: result.status }
      );
    }

    return NextResponse.json(
      {
        success: true,
        payoutId: result.payoutId,
        message: "Payout request submitted successfully",
      },
      { status: 201 }
    );
  } catch (error) {
    console.error("[SELLER FINANCES] POST error:", error);

    return NextResponse.json(
      { error: "Failed to request payout" },
      { status: 500 }
    );
  }
}
