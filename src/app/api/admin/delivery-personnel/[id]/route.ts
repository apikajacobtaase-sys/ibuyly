 import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { logAudit } from "@/lib/audit";

const statusSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ACTIVATE"),
  }),
  z.object({
    action: z.literal("SUSPEND"),
    reason: z.string().trim().min(5).max(500),
  }),
  z.object({
    action: z.literal("DEACTIVATE"),
    reason: z.string().trim().min(5).max(500),
  }),
]);

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user: admin, error } = await requireAdmin();

  if (error || !admin) {
    return error ?? NextResponse.json(
      { error: "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const { id } = await params;

    if (!id) {
      return NextResponse.json(
        { error: "Personnel ID is required." },
        { status: 400 }
      );
    }

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON request body." },
        { status: 400 }
      );
    }

    const parsed = statusSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid status management request.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const data = parsed.data;

    const result = await db.$transaction(async (tx) => {
      const personnel = await tx.user.findUnique({
        where: { id },
        include: {
          deliveryPersonnelProfile: true,
        },
      });

      if (
        !personnel ||
        !personnel.deliveryPersonnelProfile
      ) {
        throw new Error("PERSONNEL_NOT_FOUND");
      }

      const isDeliveryPersonnel =
        personnel.role === "DELIVERY_PERSONNEL" ||
        personnel.additionalRoles.includes("DELIVERY_PERSONNEL");

      if (!isDeliveryPersonnel) {
        throw new Error("PERSONNEL_NOT_FOUND");
      }

      const isExistingCustomer =
        personnel.role === "CUSTOMER" &&
        personnel.additionalRoles.includes("DELIVERY_PERSONNEL");

      const profile = personnel.deliveryPersonnelProfile;
      const currentStatus = profile.status;

      let newStatus: "ACTIVE" | "SUSPENDED" | "INACTIVE";
      let accountStatus: string;
      let isActive: boolean;

      switch (data.action) {
        case "ACTIVATE":
          if (
            currentStatus !== "PENDING_VERIFICATION" &&
            currentStatus !== "SUSPENDED"
          ) {
            throw new Error("INVALID_STATUS_TRANSITION");
          }

          newStatus = "ACTIVE";
          accountStatus = "ACTIVE";
          isActive = true;
          break;

        case "SUSPEND":
          if (currentStatus !== "ACTIVE") {
            throw new Error("INVALID_STATUS_TRANSITION");
          }

          newStatus = "SUSPENDED";
          accountStatus = "SUSPENDED";
          isActive = false;
          break;

        case "DEACTIVATE":
          if (currentStatus === "INACTIVE") {
            throw new Error("ALREADY_INACTIVE");
          }

          newStatus = "INACTIVE";
          accountStatus = "DISABLED";
          isActive = false;
          break;
      }

      const updatedProfile =
        await tx.deliveryPersonnelProfile.update({
          where: { id: profile.id },
          data: {
            status: newStatus,

            ...(data.action === "ACTIVATE"
              ? {
                  verifiedAt: new Date(),
                  verifiedById: admin.id,
                  suspendedAt: null,
                  suspensionReason: null,
                }
              : {}),

            ...(data.action === "SUSPEND"
              ? {
                  suspendedAt: new Date(),
                  suspensionReason: data.reason,
                }
              : {}),
          },
        });

      // Existing customers retain their original account status.
      // Only delivery-only accounts have their account status changed.
      const updatedUser = await tx.user.update({
        where: { id: personnel.id },
        data: isExistingCustomer
          ? {}
          : {
              isActive,
              accountStatus,
            },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          email: true,
          phone: true,
          role: true,
          additionalRoles: true,
          isActive: true,
          accountStatus: true,
        },
      });

      return {
        user: updatedUser,
        profile: updatedProfile,
        previousStatus: currentStatus,
        newStatus,
        existingCustomer: isExistingCustomer,
      };
    });

    await logAudit({
      userId: admin.id,
      action: `DELIVERY_PERSONNEL_${data.action}`,
      resourceType: "User",
      resourceId: id,
      metadata: {
        previousStatus: result.previousStatus,
        newStatus: result.newStatus,
        existingCustomer: result.existingCustomer,
        reason: "reason" in data ? data.reason : undefined,
      },
    });

    return NextResponse.json({
      message: `Delivery personnel ${data.action.toLowerCase()} successful.`,
      personnel: result,
    });
  } catch (err: unknown) {
    if (err instanceof Error) {
      if (err.message === "PERSONNEL_NOT_FOUND") {
        return NextResponse.json(
          { error: "Delivery personnel not found." },
          { status: 404 }
        );
      }

      if (err.message === "INVALID_STATUS_TRANSITION") {
        return NextResponse.json(
          { error: "This status transition is not permitted." },
          { status: 409 }
        );
      }

      if (err.message === "ALREADY_INACTIVE") {
        return NextResponse.json(
          { error: "This personnel account is already inactive." },
          { status: 409 }
        );
      }
    }

    console.error("Delivery personnel status update error:", err);

    return NextResponse.json(
      { error: "Unable to update delivery personnel status." },
      { status: 500 }
    );
  }
}