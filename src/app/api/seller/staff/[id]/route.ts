 import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import { authorizeSeller } from "@/lib/seller-auth";
import { z } from "zod";

const updateStaffSchema = z
  .object({
    canManageProducts: z.boolean().optional(),
    canManageInventory: z.boolean().optional(),
    canManageOrders: z.boolean().optional(),
    canViewFinances: z.boolean().optional(),
    canManageReviews: z.boolean().optional(),
    canManageSettings: z.boolean().optional(),
    isActive: z.boolean().optional(),
  })
  .strict()
  .refine(
    (data) => Object.keys(data).length > 0,
    { message: "At least one field must be provided." }
  );

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const access = await authorizeSeller("manage_settings");

    if (!access.authorized) {
      return access.response;
    }

    if (!access.isOwner) {
      return NextResponse.json(
        { error: "Only the store owner can manage staff." },
        { status: 403 }
      );
    }

    const { id } = await params;

    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return NextResponse.json(
        { error: "Invalid JSON body." },
        { status: 400 }
      );
    }

    const parsed = updateStaffSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid staff update.",
          details: parsed.error.flatten(),
        },
        { status: 400 }
      );
    }

    const existing = await db.storeMembership.findFirst({
      where: {
        id,
        storeId: access.storeId,
      },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            isActive: true,
            accountStatus: true,
          },
        },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Staff membership not found." },
        { status: 404 }
      );
    }

    if (existing.userId === access.userId) {
      return NextResponse.json(
        { error: "You cannot modify your own staff membership." },
        { status: 400 }
      );
    }

    const changes = parsed.data;

    if (
      changes.isActive === true &&
      (!existing.user.isActive ||
        existing.user.accountStatus !== "ACTIVE")
    ) {
      return NextResponse.json(
        { error: "This user account is inactive and cannot be reactivated as staff." },
        { status: 403 }
      );
    }

    const membership = await db.$transaction(async (tx) => {
      const updated = await tx.storeMembership.update({
        where: { id },
        data: changes,
      });

      await tx.auditLog.create({
        data: {
          userId: access.userId,
          action:
            changes.isActive === false
              ? "STORE_STAFF_DEACTIVATED"
              : changes.isActive === true
                ? "STORE_STAFF_REACTIVATED"
                : "STORE_STAFF_UPDATED",
          resourceType: "StoreMembership",
          resourceId: id,
          metadata: {
            storeId: access.storeId,
            sellerId: access.sellerId,
            targetUserId: existing.userId,
            targetEmail: existing.user.email,
            changes,
          },
        },
      });

      return updated;
    });

    return NextResponse.json({
      success: true,
      membership: {
        id: membership.id,
        userId: membership.userId,
        storeId: membership.storeId,
        role: membership.role,
        permissions: {
          canManageProducts: membership.canManageProducts,
          canManageInventory: membership.canManageInventory,
          canManageOrders: membership.canManageOrders,
          canViewFinances: membership.canViewFinances,
          canManageReviews: membership.canManageReviews,
          canManageSettings: membership.canManageSettings,
        },
        isActive: membership.isActive,
      },
    });
  } catch (error) {
    console.error("Update store staff error:", error);

    return NextResponse.json(
      { error: "Failed to update staff membership." },
      { status: 500 }
    );
  }
}