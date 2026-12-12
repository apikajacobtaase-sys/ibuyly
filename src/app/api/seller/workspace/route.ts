 import { NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";

export const dynamic = "force-dynamic";

function response(data: Record<string, unknown>, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return response({ error: "Authentication required." }, 401);
    }

    const user = await db.user.findUnique({
      where: { id: session.user.id },
      select: {
        id: true,
        isActive: true,
        accountStatus: true,
        sellerProfile: {
          select: {
            id: true,
            businessName: true,
            verificationStatus: true,
            isActive: true,
            stores: {
              select: {
                id: true,
                name: true,
                approvalStatus: true,
                isActive: true,
                reviewNote: true,
                submittedAt: true,
                reviewedAt: true,
                settlementAccount: {
                  select: {
                    status: true,
                    verifiedAt: true,
                    paystackRecipientCode: true,
                  },
                },
                settlementVerification: {
                  select: {
                    expiresAt: true,
                  },
                },
              },
              orderBy: { createdAt: "desc" },
            },
          },
        },
      },
    });

    if (!user || !user.isActive || user.accountStatus !== "ACTIVE") {
      return response({ error: "Your account is not active." }, 403);
    }

    const application = user.sellerProfile
      ? null
      : await db.sellerApplication.findFirst({
          where: { userId: user.id },
          orderBy: { updatedAt: "desc" },
          select: {
            id: true,
            businessName: true,
            status: true,
            adminNotes: true,
            rejectionReason: true,
            requestedQuestions: true,
            submittedAnswers: true,
            createdAt: true,
            updatedAt: true,
            reviewedAt: true,
          },
        });

    const memberships = user.sellerProfile
      ? []
      : await db.storeMembership.findMany({
          where: {
            userId: user.id,
            isActive: true,
          },
          select: {
            id: true,
            role: true,
            store: {
              select: {
                id: true,
                name: true,
                approvalStatus: true,
                isActive: true,
              },
            },
          },
        });

    if (user.sellerProfile) {
      const profile = user.sellerProfile;
      const stores = profile.stores.map((store) => ({
        id: store.id,
        name: store.name,
        approvalStatus: store.approvalStatus,
        isActive: store.isActive,
        reviewNote: store.reviewNote,
        submittedAt: store.submittedAt,
        reviewedAt: store.reviewedAt,
        settlementAccount: store.settlementAccount
          ? {
              status: store.settlementAccount.status,
              verifiedAt: store.settlementAccount.verifiedAt,
              recipientConfigured: Boolean(
                store.settlementAccount.paystackRecipientCode,
              ),
            }
          : null,
        settlementVerificationPending: Boolean(
          store.settlementVerification &&
            store.settlementVerification.expiresAt > new Date(),
        ),
      }));

      const hasApprovedStore = stores.some(
        (store) =>
          store.approvalStatus === "APPROVED" && store.isActive,
      );

      let state = "NO_STORE";

      if (profile.verificationStatus === "SUSPENDED") {
        state = "PROFILE_SUSPENDED";
      } else if (profile.verificationStatus === "REJECTED") {
        state = "PROFILE_REJECTED";
      } else if (
        profile.verificationStatus !== "VERIFIED" ||
        !profile.isActive
      ) {
        state = "PROFILE_REVIEW";
      } else if (hasApprovedStore) {
        state = "ACTIVE";
      } else if (
        stores.some((store) => store.approvalStatus === "PENDING_REVIEW")
      ) {
        state = "STORE_PENDING";
      } else if (
        stores.some((store) => store.approvalStatus === "REJECTED")
      ) {
        state = "STORE_REJECTED";
      } else if (
        stores.some((store) => store.approvalStatus === "SUSPENDED")
      ) {
        state = "STORE_SUSPENDED";
      }

      return response({
        state,
        isOwner: true,
        profile: {
          id: profile.id,
          businessName: profile.businessName,
          verificationStatus: profile.verificationStatus,
          isActive: profile.isActive,
        },
        stores,
      });
    }

    if (memberships.length > 0) {
      const stores = memberships.map((membership) => ({
        ...membership.store,
        membershipRole: membership.role,
      }));

      const hasApprovedStore = stores.some(
        (store) =>
          store.approvalStatus === "APPROVED" && store.isActive,
      );

      let state = "NO_STORE_ACCESS";

      if (hasApprovedStore) {
        state = "ACTIVE";
      } else if (
        stores.some((store) => store.approvalStatus === "PENDING_REVIEW")
      ) {
        state = "STORE_PENDING";
      } else if (
        stores.some((store) => store.approvalStatus === "REJECTED")
      ) {
        state = "STORE_REJECTED";
      } else if (
        stores.some((store) => store.approvalStatus === "SUSPENDED")
      ) {
        state = "STORE_SUSPENDED";
      }

      return response({
        state,
        isOwner: false,
        stores,
      });
    }

    if (!application) {
      return response({
        state: "NOT_APPLIED",
        isOwner: false,
        application: null,
        stores: [],
      });
    }

    const applicationStates: Record<string, string> = {
      DRAFT: "DRAFT",
      PENDING: "PENDING",
      UNDER_REVIEW: "UNDER_REVIEW",
      NEEDS_INFO: "NEEDS_INFO",
      REJECTED: "REJECTED",
      APPROVED: "APPROVAL_RECONCILIATION",
    };

    return response({
      state: applicationStates[application.status] ?? "NOT_APPLIED",
      isOwner: false,
      application: {
        ...application,
        requestedQuestions: Array.isArray(application.requestedQuestions)
          ? application.requestedQuestions
          : [],
      },
      stores: [],
    });
  } catch (error) {
    console.error("Seller workspace error:", error);

    return response(
      { error: "Unable to load seller workspace." },
      500,
    );
  }
}