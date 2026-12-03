 import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkDeliveryPersonnelPermission } from "@/lib/permissions";

const transitions = {
  PENDING: "PICKED_UP",
  PICKED_UP: "IN_TRANSIT",
  IN_TRANSIT: "OUT_FOR_DELIVERY",
} as const;

type TrackingStatus = keyof typeof transitions;
type NextTrackingStatus = (typeof transitions)[TrackingStatus];

function isTrackingStatus(value: unknown): value is NextTrackingStatus {
  return (
    value === "PICKED_UP" ||
    value === "IN_TRANSIT" ||
    value === "OUT_FOR_DELIVERY"
  );
}

// GET: Retrieve accepted active deliveries
export async function GET() {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, message: "Authentication required." },
        { status: 401 }
      );
    }

    const userId = session.user.id;

    const permitted = await checkDeliveryPersonnelPermission(userId);

    if (!permitted) {
      return NextResponse.json(
        { success: false, message: "Access denied." },
        { status: 403 }
      );
    }

    const assignments = await db.deliveryAssignment.findMany({
      where: {
        deliveryPersonnelUserId: userId,
        status: "ACTIVE",
        acceptedAt: { not: null },
        order: {
          status: { notIn: ["DELIVERED", "CANCELLED", "REFUNDED"] },
        },
      },
      orderBy: {
        acceptedAt: "desc",
      },
      select: {
        id: true,
        acceptedAt: true,
        order: {
          select: {
            id: true,
            status: true,
            totalAmount: true,
            deliveryFee: true,
            deliveryRecipient: true,
            deliveryPhone: true,
            deliveryRegion: true,
            deliveryDistrict: true,
            deliveryLocality: true,
            deliveryLandmark: true,
            deliveryStreet: true,
            createdAt: true,
            payment: {
              select: {
                provider: true,
                status: true,
                paymentMethod: true,
                amount: true,
                currency: true,
              },
            },
            shipment: {
              select: {
                id: true,
                status: true,
                trackingNumber: true,
                estimatedDelivery: true,
              },
            },
            items: {
              select: {
                id: true,
                title: true,
                quantity: true,
                status: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({
      success: true,
      deliveries: assignments,
    });
  } catch (error) {
    console.error("Active deliveries retrieval error:", error);

    return NextResponse.json(
      { success: false, message: "Failed to retrieve active deliveries." },
      { status: 500 }
    );
  }
}

// PATCH: Advance shipment tracking
export async function PATCH(request: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json(
        { success: false, message: "Authentication required." },
        { status: 401 }
      );
    }

    const userId = session.user.id;

    const permitted = await checkDeliveryPersonnelPermission(userId);

    if (!permitted) {
      return NextResponse.json(
        { success: false, message: "Access denied." },
        { status: 403 }
      );
    }

    const body = await request.json().catch(() => null);

    if (
      !body ||
      typeof body.assignmentId !== "string" ||
      !body.assignmentId.trim() ||
      !isTrackingStatus(body.status)
    ) {
      return NextResponse.json(
        { success: false, message: "Valid assignment ID and tracking status are required." },
        { status: 400 }
      );
    }

    const { assignmentId, status: nextStatus } = body;

    const result = await db.$transaction(
      async (tx) => {
        const assignment = await tx.deliveryAssignment.findFirst({
          where: {
            id: assignmentId,
            deliveryPersonnelUserId: userId,
            status: "ACTIVE",
            acceptedAt: { not: null },
          },
          select: {
            id: true,
            orderId: true,
            order: {
              select: {
                id: true,
                status: true,
                shipment: {
                  select: {
                    id: true,
                    status: true,
                  },
                },
              },
            },
          },
        });

        if (!assignment) {
          throw new Error("ASSIGNMENT_NOT_FOUND");
        }

        if (
          ["DELIVERED", "CANCELLED", "REFUNDED"].includes(
            assignment.order.status
          )
        ) {
          throw new Error("ORDER_NOT_ACTIVE");
        }

        const currentStatus =
          assignment.order.shipment?.status ?? "PENDING";

        if (
          !(currentStatus in transitions) ||
          transitions[currentStatus as TrackingStatus] !== nextStatus
        ) {
          throw new Error("INVALID_TRANSITION");
        }

        let shipment;

        if (!assignment.order.shipment) {
          shipment = await tx.shipment.create({
            data: {
              orderId: assignment.orderId,
              status: nextStatus,
            },
          });
        } else {
          const updated = await tx.shipment.updateMany({
            where: {
              id: assignment.order.shipment.id,
              status: currentStatus,
            },
            data: {
              status: nextStatus,
            },
          });

          if (updated.count !== 1) {
            throw new Error("SHIPMENT_CHANGED");
          }

          shipment = await tx.shipment.findUnique({
            where: { id: assignment.order.shipment.id },
          });
        }

        // The order becomes SHIPPED when the personnel picks it up.
        if (!shipment) {
  throw new Error("SHIPMENT_NOT_FOUND");
}
        if (
          nextStatus === "PICKED_UP" &&
          assignment.order.status === "PROCESSING"
        ) {
          await tx.order.updateMany({
            where: {
              id: assignment.orderId,
              status: "PROCESSING",
            },
            data: {
              status: "SHIPPED",
            },
          });
        }

        await tx.auditLog.create({
          data: {
            userId,
            action: "DELIVERY_TRACKING_UPDATED",
            resourceType: "Shipment",
            resourceId: shipment.id,
            metadata: {
              orderId: assignment.orderId,
              assignmentId,
              previousStatus: currentStatus,
              newStatus: nextStatus,
            },
          },
        });

        return shipment;
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return NextResponse.json({
      success: true,
      message: "Delivery tracking updated successfully.",
      shipment: result,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";

    if (code === "ASSIGNMENT_NOT_FOUND") {
      return NextResponse.json(
        { success: false, message: "Accepted assignment not found." },
        { status: 404 }
      );
    }

    if (code === "ORDER_NOT_ACTIVE") {
      return NextResponse.json(
        { success: false, message: "This order is no longer active." },
        { status: 409 }
      );
    }

    if (code === "INVALID_TRANSITION") {
      return NextResponse.json(
        { success: false, message: "Invalid tracking status transition." },
        { status: 409 }
      );
    }

    if (
      code === "SHIPMENT_CHANGED" ||
      code.includes("P2034") ||
      code.includes("P2002")
    ) {
      return NextResponse.json(
        { success: false, message: "Tracking information changed. Refresh and try again." },
        { status: 409 }
      );
    }

    console.error("Delivery tracking update error:", error);

    return NextResponse.json(
      { success: false, message: "Failed to update delivery tracking." },
      { status: 500 }
    );
  }
}