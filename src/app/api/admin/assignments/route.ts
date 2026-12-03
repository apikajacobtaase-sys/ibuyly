
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

const READY_ORDER_STATUSES = ["PROCESSING", "SHIPPED"] as const;
const READY_ITEM_STATUSES = ["PROCESSING", "SHIPPED"] as const;

function isRegionCovered(
  serviceRegions: string[],
  deliveryRegion: string
): boolean {
  if (serviceRegions.length === 0) return true;

  const target = deliveryRegion.trim().toLowerCase();

  return serviceRegions.some(
    (region) => region.trim().toLowerCase() === target
  );
}

function isEligiblePayment(payment: {
  provider: string;
  status: string;
} | null): boolean {
  if (!payment) return false;

  return (
    (payment.provider === "PAYSTACK" &&
      payment.status === "SUCCESSFUL") ||
    (payment.provider === "CASH_ON_DELIVERY" &&
      payment.status === "PENDING")
  );
}

function isDispatchReady(order: {
  status: string;
  items: { status: string }[];
  payment: { provider: string; status: string } | null;
}): boolean {
  const activeItems = order.items.filter(
    (item) => item.status !== "CANCELLED"
  );

  return (
    READY_ORDER_STATUSES.includes(
      order.status as (typeof READY_ORDER_STATUSES)[number]
    ) &&
    activeItems.length > 0 &&
    activeItems.every((item) =>
      READY_ITEM_STATUSES.includes(
        item.status as (typeof READY_ITEM_STATUSES)[number]
      )
    ) &&
    isEligiblePayment(order.payment)
  );
}

// GET: Dispatch queue and eligible delivery personnel.
export async function GET() {
  try {
    const { error } = await requireAdmin();

    if (error) return error;

    const [orders, personnel] = await Promise.all([
      db.order.findMany({
        where: {
          status: { in: [...READY_ORDER_STATUSES] },
          items: {
            some: { status: { in: [...READY_ITEM_STATUSES] } },
            every: {
              status: {
                in: [...READY_ITEM_STATUSES, "CANCELLED"],
              },
            },
          },
          payment: {
            is: {
              OR: [
                { provider: "PAYSTACK", status: "SUCCESSFUL" },
                {
                  provider: "CASH_ON_DELIVERY",
                  status: "PENDING",
                },
              ],
            },
          },
        },
        include: {
          payment: {
            select: {
              provider: true,
              status: true,
              paymentMethod: true,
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
          deliveryAssignments: {
            where: { status: "ACTIVE" },
            include: {
              deliveryPersonnel: {
                select: {
                  id: true,
                  email: true,
                  deliveryPersonnelProfile: {
                    select: {
                      status: true,
                      vehicleType: true,
                      vehicleRegistration: true,
                      serviceRegions: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: { createdAt: "asc" },
      }),

      db.user.findMany({
        where: {
          isActive: true,
          accountStatus: "ACTIVE",
          OR: [
            { role: "DELIVERY_PERSONNEL" },
            { additionalRoles: { has: "DELIVERY_PERSONNEL" } },
          ],
          deliveryPersonnelProfile: {
            is: { status: "ACTIVE" },
          },
        },
        select: {
          id: true,
          email: true,
          deliveryPersonnelProfile: {
            select: {
              vehicleType: true,
              vehicleRegistration: true,
              serviceRegions: true,
              status: true,
            },
          },
        },
        orderBy: { email: "asc" },
      }),
    ]);

    return NextResponse.json({
      success: true,
      orders,
      personnel,
    });
  } catch (error) {
    console.error("Delivery assignment queue error:", error);

    return NextResponse.json(
      { error: "Failed to load delivery assignments." },
      { status: 500 }
    );
  }
}

// POST: Assign or reassign an order.
export async function POST(req: Request) {
  try {
    const { user: admin, error } = await requireAdmin();

    if (error) return error;

    const body = await req.json();

    const orderId =
      typeof body.orderId === "string" ? body.orderId.trim() : "";

    const personnelUserId =
      typeof body.personnelUserId === "string"
        ? body.personnelUserId.trim()
        : "";

    const reason =
      typeof body.reason === "string"
        ? body.reason.trim().slice(0, 500)
        : null;

    if (!orderId || !personnelUserId) {
      return NextResponse.json(
        { error: "Order and delivery personnel are required." },
        { status: 400 }
      );
    }

    const result = await db.$transaction(
      async (tx) => {
        const order = await tx.order.findUnique({
          where: { id: orderId },
          include: {
            payment: {
              select: {
                provider: true,
                status: true,
              },
            },
            items: {
              select: {
                id: true,
                status: true,
              },
            },
            deliveryAssignments: {
              where: { status: "ACTIVE" },
            },
          },
        });

        if (!order || !isDispatchReady(order)) {
          throw new Error(
            "ORDER_NOT_READY: This order is not eligible for delivery assignment."
          );
        }

        if (!order.deliveryPhone || !order.deliveryRegion) {
          throw new Error(
            "DELIVERY_DETAILS_MISSING: The order is missing its delivery phone or region."
          );
        }

        const personnel = await tx.user.findFirst({
          where: {
            id: personnelUserId,
            isActive: true,
            accountStatus: "ACTIVE",
            OR: [
              { role: "DELIVERY_PERSONNEL" },
              { additionalRoles: { has: "DELIVERY_PERSONNEL" } },
            ],
            deliveryPersonnelProfile: {
              is: { status: "ACTIVE" },
            },
          },
          include: {
            deliveryPersonnelProfile: true,
          },
        });

        if (!personnel?.deliveryPersonnelProfile) {
          throw new Error(
            "PERSONNEL_UNAVAILABLE: This delivery personnel account is not active or verified."
          );
        }

        if (
          !isRegionCovered(
            personnel.deliveryPersonnelProfile.serviceRegions,
            order.deliveryRegion
          )
        ) {
          throw new Error(
            "REGION_MISMATCH: This delivery personnel does not serve the order's delivery region."
          );
        }

        const currentAssignment = order.deliveryAssignments[0];

        if (
          currentAssignment?.deliveryPersonnelUserId === personnelUserId
        ) {
          throw new Error(
            "ALREADY_ASSIGNED: This delivery personnel is already assigned to this order."
          );
        }

        const now = new Date();

        if (currentAssignment) {
          await tx.deliveryAssignment.update({
            where: { id: currentAssignment.id },
            data: {
              status: "REASSIGNED",
              endedAt: now,
              reason: reason || "Reassigned by administrator.",
            },
          });
        }

        const assignment = await tx.deliveryAssignment.create({
          data: {
            orderId,
            deliveryPersonnelUserId: personnelUserId,
            assignedById: admin.id,
            status: "ACTIVE",
            assignedAt: now,
            reason: reason || null,
          },
          include: {
            deliveryPersonnel: {
              select: {
                id: true,
                email: true,
              },
            },
          },
        });

        await tx.auditLog.create({
          data: {
            userId: admin.id,
            action: currentAssignment
              ? "DELIVERY_ASSIGNMENT_REASSIGNED"
              : "DELIVERY_ASSIGNMENT_CREATED",
            resourceType: "DeliveryAssignment",
            resourceId: assignment.id,
            metadata: {
              orderId,
              personnelUserId,
              previousPersonnelUserId:
                currentAssignment?.deliveryPersonnelUserId ?? null,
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

    return NextResponse.json(
      {
        success: true,
        message: "Delivery personnel assigned successfully.",
        assignment: result,
      },
      { status: 201 }
    );
  } catch (error) {
    if (error instanceof Error) {
      const messages: Record<string, { status: number; message: string }> = {
        ORDER_NOT_READY: {
          status: 400,
          message: error.message.replace("ORDER_NOT_READY: ", ""),
        },
        DELIVERY_DETAILS_MISSING: {
          status: 400,
          message: error.message.replace("DELIVERY_DETAILS_MISSING: ", ""),
        },
        PERSONNEL_UNAVAILABLE: {
          status: 400,
          message: error.message.replace("PERSONNEL_UNAVAILABLE: ", ""),
        },
        REGION_MISMATCH: {
          status: 400,
          message: error.message.replace("REGION_MISMATCH: ", ""),
        },
        ALREADY_ASSIGNED: {
          status: 409,
          message: error.message.replace("ALREADY_ASSIGNED: ", ""),
        },
      };

      const code = Object.keys(messages).find((key) =>
        error.message.startsWith(`${key}:`)
      );

      if (code) {
        return NextResponse.json(
          { error: messages[code].message },
          { status: messages[code].status }
        );
      }

      if (
        error.message.includes("Unique constraint") ||
        error.message.includes("Transaction failed")
      ) {
        return NextResponse.json(
          {
            error:
              "This order may have been assigned by another administrator. Refresh and try again.",
          },
          { status: 409 }
        );
      }
    }

    console.error("Delivery assignment error:", error);

    return NextResponse.json(
      { error: "Failed to assign delivery personnel." },
      { status: 500 }
    );
  }
}