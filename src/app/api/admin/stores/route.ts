 // src/app/api/admin/stores/route.ts

import { NextResponse } from "next/server";
import { z } from "zod";

import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { logAudit } from "@/lib/audit";

const StoreReviewSchema = z.object({
  storeId: z.string().min(1).max(100),
  action: z.enum(["APPROVE", "REJECT"]),
  reason: z.string().trim().max(1000).optional(),
});

class StoreReviewError extends Error {
  constructor(
    message: string,
    public statusCode: number,
  ) {
    super(message);
    this.name = "StoreReviewError";
  }
}

export async function GET() {
  try {
    const { error } = await requireAdmin();

    if (error) return error;

    const stores = await db.store.findMany({
      where: {
        approvalStatus: {
          in: ["PENDING_REVIEW", "APPROVED", "REJECTED"],
        },
      },
      include: {
        seller: {
          select: {
            id: true,
            businessName: true,
            businessType: true,
            verificationStatus: true,
            user: {
              select: {
                id: true,
                email: true,
                firstName: true,
                lastName: true,
              },
            },
          },
        },
        settlementAccount: {
          select: {
            status: true,
            verifiedAt: true,
            paystackRecipientCode: true,
          },
        },
      },
      orderBy: {
        submittedAt: "desc",
      },
    });

    const safeStores = stores.map(
      ({ settlementAccount, ...store }) => ({
        ...store,
        settlementAccount: settlementAccount
          ? {
              status: settlementAccount.status,
              verifiedAt: settlementAccount.verifiedAt,
              recipientConfigured: Boolean(
                settlementAccount.paystackRecipientCode,
              ),
            }
          : null,
      }),
    );

    return NextResponse.json(
      {
        stores: safeStores,
        count: safeStores.length,
      },
      {
        headers: {
          "Cache-Control": "no-store, private",
        },
      },
    );
  } catch (error) {
    console.error("Fetch store applications error:", error);

    return NextResponse.json(
      { error: "Failed to fetch store applications." },
      { status: 500 },
    );
  }
}

export async function POST(req: Request) {
  try {
    const { user, error } = await requireAdmin();

    if (error) return error;

    if (user.role !== "SUPER_ADMIN") {
      return NextResponse.json(
        {
          error: "Only SUPER_ADMIN can approve or reject additional stores.",
        },
        { status: 403 },
      );
    }

    const validation = StoreReviewSchema.safeParse(await req.json());

    if (!validation.success) {
      return NextResponse.json(
        {
          error: "Invalid store review data.",
          details: validation.error.flatten(),
        },
        { status: 400 },
      );
    }

    const { storeId, action, reason } = validation.data;

    if (action === "REJECT" && !reason) {
      return NextResponse.json(
        { error: "A rejection reason is required." },
        { status: 400 },
      );
    }

    const reviewedAt = new Date();

    const result = await db.$transaction(
      async (tx) => {
        const store = await tx.store.findUnique({
          where: { id: storeId },
          include: {
            seller: {
              select: {
                id: true,
                userId: true,
                businessName: true,
                isActive: true,
                verificationStatus: true,
                user: {
                  select: {
                    email: true,
                  },
                },
              },
            },
            settlementAccount: {
              select: {
                status: true,
                verifiedAt: true,
                paystackRecipientCode: true,
              },
            },
          },
        });

        if (!store) {
          throw new StoreReviewError("Store not found.", 404);
        }

        if (store.approvalStatus !== "PENDING_REVIEW") {
          throw new StoreReviewError(
            "This store has already been reviewed.",
            409,
          );
        }

        if (action === "APPROVE") {
          if (
            !store.seller.isActive ||
            store.seller.verificationStatus !== "VERIFIED"
          ) {
            throw new StoreReviewError(
              "The seller must be active and verified before this store can be approved.",
              409,
            );
          }

          const account = store.settlementAccount;

          if (
            !account ||
            account.status !== "ACTIVE" ||
            !account.verifiedAt ||
            !account.paystackRecipientCode
          ) {
            throw new StoreReviewError(
              "The store must have a verified and active Paystack settlement account before approval.",
              409,
            );
          }
        }

        const newStatus =
          action === "APPROVE" ? "APPROVED" : "REJECTED";

        const updated = await tx.store.updateMany({
          where: {
            id: storeId,
            approvalStatus: "PENDING_REVIEW",
            isActive: false,
          },
          data: {
            approvalStatus: newStatus,
            isActive: action === "APPROVE",
            reviewedAt,
            reviewedById: user.id,
            reviewNote:
              action === "REJECT"
                ? reason!
                : "Store approved by SUPER_ADMIN.",
          },
        });

        if (updated.count !== 1) {
          throw new StoreReviewError(
            "This store was modified or reviewed concurrently. Refresh and try again.",
            409,
          );
        }

        return {
          id: store.id,
          name: store.name,
          sellerId: store.seller.id,
          sellerUserId: store.seller.userId,
          sellerEmail: store.seller.user.email,
          businessName: store.seller.businessName,
          approvalStatus: newStatus,
          isActive: action === "APPROVE",
        };
      },
      {
        isolationLevel: "Serializable",
      },
    );

    await logAudit({
      userId: user.id,
      action:
        action === "APPROVE"
          ? "STORE_APPROVED"
          : "STORE_REJECTED",
      resourceType: "Store",
      resourceId: storeId,
      metadata: {
        storeName: result.name,
        sellerId: result.sellerId,
        sellerUserId: result.sellerUserId,
        action,
        ...(reason ? { reason } : {}),
      },
    });

    return NextResponse.json({
      success: true,
      message:
        action === "APPROVE"
          ? "Store approved and activated successfully."
          : "Store rejected successfully.",
      store: result,
    });
  } catch (error) {
    if (error instanceof StoreReviewError) {
      return NextResponse.json(
        { error: error.message },
        { status: error.statusCode },
      );
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === "P2034"
    ) {
      return NextResponse.json(
        {
          error:
            "The store was modified concurrently. Refresh and try again.",
        },
        { status: 409 },
      );
    }

    console.error("Store review error:", error);

    return NextResponse.json(
      { error: "Failed to process store review." },
      { status: 500 },
    );
  }
}