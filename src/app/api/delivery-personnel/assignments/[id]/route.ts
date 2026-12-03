 import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkDeliveryPersonnelPermission } from "@/lib/permissions";

type RouteContext = {
  params: Promise<{ id: string }>;
};

// ======================================================
// PATCH: Accept an assignment
// ======================================================

export async function PATCH(
  request: Request,
  { params }: RouteContext
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, message: "Authentication required." },
        { status: 401 }
      );
    }

    const userId = session.user.id;

    const hasPermission =
      await checkDeliveryPersonnelPermission(userId);

    if (!hasPermission) {
      return NextResponse.json(
        { success: false, message: "Access denied." },
        { status: 403 }
      );
    }

    const { id } = await params;

    if (!id?.trim()) {
      return NextResponse.json(
        { success: false, message: "Assignment ID is required." },
        { status: 400 }
      );
    }

    const result = await db.$transaction(
      async (tx) => {
        const assignment = await tx.deliveryAssignment.findFirst({
          where: {
            id,
            deliveryPersonnelUserId: userId,
            status: "ACTIVE",
          },
          select: {
            id: true,
            orderId: true,
            acceptedAt: true,
          },
        });

        if (!assignment) {
          throw new Error("ASSIGNMENT_NOT_FOUND");
        }

        if (assignment.acceptedAt) {
          throw new Error("ALREADY_ACCEPTED");
        }

        const now = new Date();

        const updated = await tx.deliveryAssignment.updateMany({
          where: {
            id,
            deliveryPersonnelUserId: userId,
            status: "ACTIVE",
            acceptedAt: null,
          },
          data: {
            acceptedAt: now,
          },
        });

        if (updated.count !== 1) {
          throw new Error("ASSIGNMENT_CHANGED");
        }

        await tx.auditLog.create({
          data: {
            userId,
            action: "DELIVERY_ASSIGNMENT_ACCEPTED",
            resourceType: "DeliveryAssignment",
            resourceId: id,
            metadata: {
              orderId: assignment.orderId,
            },
          },
        });

        return tx.deliveryAssignment.findUnique({
          where: { id },
          select: {
            id: true,
            orderId: true,
            status: true,
            acceptedAt: true,
          },
        });
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return NextResponse.json({
      success: true,
      message: "Assignment accepted successfully.",
      assignment: result,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";

    if (code === "ASSIGNMENT_NOT_FOUND") {
      return NextResponse.json(
        { success: false, message: "Assignment not found." },
        { status: 404 }
      );
    }

    if (code === "ALREADY_ACCEPTED") {
      return NextResponse.json(
        { success: false, message: "Assignment already accepted." },
        { status: 409 }
      );
    }

    if (
      code === "ASSIGNMENT_CHANGED" ||
      code.includes("P2034")
    ) {
      return NextResponse.json(
        { success: false, message: "Assignment changed. Refresh and try again." },
        { status: 409 }
      );
    }

    console.error("Delivery assignment acceptance error:", error);

    return NextResponse.json(
      { success: false, message: "Failed to accept assignment." },
      { status: 500 }
    );
  }
}

// ======================================================
// POST: Reject an assignment
// ======================================================

export async function POST(
  request: Request,
  { params }: RouteContext
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, message: "Authentication required." },
        { status: 401 }
      );
    }

    const userId = session.user.id;

    const hasPermission =
      await checkDeliveryPersonnelPermission(userId);

    if (!hasPermission) {
      return NextResponse.json(
        { success: false, message: "Access denied." },
        { status: 403 }
      );
    }

    const { id } = await params;
    const body = await request.json().catch(() => null);

    if (
      !body ||
      typeof body.reason !== "string" ||
      body.reason.trim().length < 3 ||
      body.reason.length > 500
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "A rejection reason between 3 and 500 characters is required.",
        },
        { status: 400 }
      );
    }

    const reason = body.reason.trim();

    const result = await db.$transaction(
      async (tx) => {
        const assignment = await tx.deliveryAssignment.findFirst({
          where: {
            id,
            deliveryPersonnelUserId: userId,
            status: "ACTIVE",
          },
          select: {
            id: true,
            orderId: true,
            acceptedAt: true,
          },
        });

        if (!assignment) {
          throw new Error("ASSIGNMENT_NOT_FOUND");
        }

        if (assignment.acceptedAt) {
          throw new Error("ALREADY_ACCEPTED");
        }

        const updated = await tx.deliveryAssignment.updateMany({
          where: {
            id,
            deliveryPersonnelUserId: userId,
            status: "ACTIVE",
            acceptedAt: null,
          },
          data: {
            status: "CANCELLED",
            endedAt: new Date(),
            reason,
          },
        });

        if (updated.count !== 1) {
          throw new Error("ASSIGNMENT_CHANGED");
        }

        await tx.auditLog.create({
          data: {
            userId,
            action: "DELIVERY_ASSIGNMENT_REJECTED",
            resourceType: "DeliveryAssignment",
            resourceId: id,
            metadata: {
              orderId: assignment.orderId,
              reason,
            },
          },
        });

        return assignment;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return NextResponse.json({
      success: true,
      message: "Assignment rejected successfully.",
      assignment: result,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";

    if (code === "ASSIGNMENT_NOT_FOUND") {
      return NextResponse.json(
        { success: false, message: "Assignment not found." },
        { status: 404 }
      );
    }

    if (code === "ALREADY_ACCEPTED") {
      return NextResponse.json(
        {
          success: false,
          message: "An accepted assignment cannot be rejected. Contact an administrator.",
        },
        { status: 409 }
      );
    }

    if (
      code === "ASSIGNMENT_CHANGED" ||
      code.includes("P2034")
    ) {
      return NextResponse.json(
        { success: false, message: "Assignment changed. Refresh and try again." },
        { status: 409 }
      );
    }

    console.error("Delivery assignment rejection error:", error);

    return NextResponse.json(
      { success: false, message: "Failed to reject assignment." },
      { status: 500 }
    );
  }
}