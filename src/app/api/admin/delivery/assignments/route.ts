 // src/app/api/admin/delivery/assignments/route.ts

import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/admin";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";

const READY_ORDER_STATUSES = ["PROCESSING", "SHIPPED"];
const READY_ITEM_STATUSES = ["PROCESSING", "SHIPPED"];

const PAYMENT_ELIGIBILITY = [
  {
    provider: "PAYSTACK" as const,
    status: "SUCCESSFUL" as const,
  },
  {
    provider: "CASH_ON_DELIVERY" as const,
    status: "PENDING" as const,
  },
];

type DispatchOrder = {
  status: string;
  deliveryPhone: string | null;
  deliveryRegion: string | null;
  payment: {
    provider: string;
    status: string;
  } | null;
  items: {
    status: string;
  }[];
};

function isEligiblePayment(payment: DispatchOrder["payment"]): boolean {
  if (!payment) return false;

  return (
    (payment.provider === "PAYSTACK" &&
      payment.status === "SUCCESSFUL") ||
    (payment.provider === "CASH_ON_DELIVERY" &&
      payment.status === "PENDING")
  );
}

function isDispatchReady(order: DispatchOrder): boolean {
  if (!READY_ORDER_STATUSES.includes(order.status)) {
    return false;
  }

  if (!isEligiblePayment(order.payment)) {
    return false;
  }

  const activeItems = order.items.filter(
    (item) => item.status !== "CANCELLED"
  );

  if (activeItems.length === 0) {
    return false;
  }

  return activeItems.every((item) =>
    READY_ITEM_STATUSES.includes(item.status)
  );
}

function isRegionCovered(
  serviceRegions: string[],
  deliveryRegion: string
): boolean {
  // An empty service-region list means the personnel
  // is available to serve all regions.
  if (serviceRegions.length === 0) {
    return true;
  }

  const normalizedDeliveryRegion = deliveryRegion
    .trim()
    .toLowerCase();

  return serviceRegions.some(
    (region) =>
      region.trim().toLowerCase() === normalizedDeliveryRegion
  );
}

function getErrorCode(error: unknown): string | null {
  if (
    error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
  ) {
    return error.message;
  }

  return null;
}

// ======================================================
// GET: Retrieve dispatch-ready orders and active personnel
// ======================================================

export async function GET() {
  try {
    const admin = await requireAdmin();

    if (admin.error || !admin.user) {
      return admin.error;
    }

    const [orders, personnel] = await Promise.all([
      db.order.findMany({
        where: {
          status: {
            in: READY_ORDER_STATUSES as Prisma.EnumOrderStatusFilter["in"],
          },

          items: {
            some: {
              status: {
                in: READY_ITEM_STATUSES,
              },
            },

            every: {
              OR: [
                {
                  status: {
                    in: READY_ITEM_STATUSES,
                  },
                },
                {
                  status: "CANCELLED",
                },
              ],
            },
          },

          payment: {
            is: {
              OR: PAYMENT_ELIGIBILITY,
            },
          },
        },

        include: {
          payment: {
            select: {
              provider: true,
              status: true,
              paymentMethod: true,
              amount: true,
              currency: true,
            },
          },

          items: {
            select: {
              id: true,
              quantity: true,
              status: true,
              sellerId: true,
            },
          },

          deliveryAssignments: {
            where: {
              status: "ACTIVE",
            },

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

        orderBy: {
          createdAt: "asc",
        },
      }),

      db.user.findMany({
        where: {
          isActive: true,
          accountStatus: "ACTIVE",

          OR: [
            {
              role: "DELIVERY_PERSONNEL",
            },
            {
              additionalRoles: {
                has: "DELIVERY_PERSONNEL",
              },
            },
          ],

          deliveryPersonnelProfile: {
            is: {
              status: "ACTIVE",
            },
          },
        },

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

        orderBy: {
          createdAt: "asc",
        },
      }),
    ]);

    return NextResponse.json({
      success: true,
      orders,
      personnel,
    });
  } catch (error) {
    console.error("Admin delivery assignments GET error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to retrieve delivery assignments.",
      },
      {
        status: 500,
      }
    );
  }
}

// ======================================================
// POST: Assign or reassign delivery personnel
// ======================================================

export async function POST(request: Request) {
  try {
    const admin = await requireAdmin();

    if (admin.error || !admin.user) {
      return admin.error;
    }

    const body = await request.json().catch(() => null);

    if (!body || typeof body !== "object") {
      return NextResponse.json(
        {
          success: false,
          message: "Invalid request body.",
        },
        {
          status: 400,
        }
      );
    }

    const { orderId, personnelUserId, reason } = body as {
      orderId?: unknown;
      personnelUserId?: unknown;
      reason?: unknown;
    };

    if (
      typeof orderId !== "string" ||
      !orderId.trim() ||
      typeof personnelUserId !== "string" ||
      !personnelUserId.trim()
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Order ID and delivery personnel ID are required.",
        },
        {
          status: 400,
        }
      );
    }

    if (
      reason !== undefined &&
      (typeof reason !== "string" || reason.length > 500)
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Reason must be a string of no more than 500 characters.",
        },
        {
          status: 400,
        }
      );
    }

    const cleanOrderId = orderId.trim();
    const cleanPersonnelId = personnelUserId.trim();
    const cleanReason =
      typeof reason === "string" ? reason.trim() || null : null;

    const result = await db.$transaction(
      async (tx) => {
        // ----------------------------------------------
        // 1. Retrieve and validate the order
        // ----------------------------------------------

        const order = await tx.order.findUnique({
          where: {
            id: cleanOrderId,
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
                status: true,
              },
            },

            deliveryAssignments: {
              where: {
                status: "ACTIVE",
              },

              select: {
                id: true,
                deliveryPersonnelUserId: true,
              },
            },
          },
        });

        if (!order) {
          throw new Error("ORDER_NOT_FOUND");
        }

        if (!isDispatchReady(order)) {
          throw new Error("ORDER_NOT_READY");
        }

        if (
          !order.deliveryPhone?.trim() ||
          !order.deliveryRegion?.trim()
        ) {
          throw new Error("DELIVERY_DETAILS_MISSING");
        }

        // ----------------------------------------------
        // 2. Validate delivery personnel
        // ----------------------------------------------

        const personnel = await tx.user.findFirst({
          where: {
            id: cleanPersonnelId,
            isActive: true,
            accountStatus: "ACTIVE",

            OR: [
              {
                role: "DELIVERY_PERSONNEL",
              },
              {
                additionalRoles: {
                  has: "DELIVERY_PERSONNEL",
                },
              },
            ],

            deliveryPersonnelProfile: {
              is: {
                status: "ACTIVE",
              },
            },
          },

          select: {
            id: true,
            email: true,

            deliveryPersonnelProfile: {
              select: {
                status: true,
                serviceRegions: true,
              },
            },
          },
        });

        if (!personnel || !personnel.deliveryPersonnelProfile) {
          throw new Error("PERSONNEL_UNAVAILABLE");
        }

        // ----------------------------------------------
        // 3. Validate service-region coverage
        // ----------------------------------------------

        const serviceRegions =
          personnel.deliveryPersonnelProfile.serviceRegions;

        if (
          !isRegionCovered(
            serviceRegions,
            order.deliveryRegion
          )
        ) {
          throw new Error("REGION_MISMATCH");
        }

        // ----------------------------------------------
        // 4. Check existing active assignment
        // ----------------------------------------------

        const activeAssignment = order.deliveryAssignments[0];

        if (
          activeAssignment &&
          activeAssignment.deliveryPersonnelUserId ===
            cleanPersonnelId
        ) {
          throw new Error("ALREADY_ASSIGNED");
        }

        // ----------------------------------------------
        // 5. Preserve reassignment history
        // ----------------------------------------------

        if (activeAssignment) {
         await tx.deliveryAssignment.update({
  where: {
    id: activeAssignment.id,
  },
  data: {
    status: "REASSIGNED",
    endedAt: new Date(),
    reason:
      cleanReason ??
      "Reassigned by an administrator.",
  },
});
        }

        // ----------------------------------------------
        // 6. Create the new active assignment
        // ----------------------------------------------

        const assignment = await tx.deliveryAssignment.create({
          data: {
            orderId: cleanOrderId,
            deliveryPersonnelUserId: cleanPersonnelId,
            assignedById: admin.user.id,
            status: "ACTIVE",
            reason: cleanReason,
          },

          include: {
            deliveryPersonnel: {
              select: {
                id: true,
                email: true,
              },
            },

            order: {
              select: {
                id: true,
                status: true,
                deliveryRecipient: true,
                deliveryPhone: true,
                deliveryRegion: true,
              },
            },
          },
        });

        // ----------------------------------------------
        // 7. Record the administrative action
        // ----------------------------------------------

        await tx.auditLog.create({
          data: {
            userId: admin.user.id,
            action: activeAssignment
              ? "DELIVERY_ASSIGNMENT_REASSIGNED"
              : "DELIVERY_ASSIGNMENT_CREATED",
            resourceType: "DeliveryAssignment",
            resourceId: assignment.id,

            metadata: {
              orderId: cleanOrderId,
              personnelUserId: cleanPersonnelId,
              previousAssignmentId:
                activeAssignment?.id ?? null,
              reason: cleanReason,
            },
          },
        });

        return {
          assignment,
          reassigned: Boolean(activeAssignment),
        };
      },

      {
        isolationLevel:
          Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return NextResponse.json(
      {
        success: true,
        message: result.reassigned
          ? "Delivery assignment successfully reassigned."
          : "Delivery personnel successfully assigned.",
        assignment: result.assignment,
      },
      {
        status: 201,
      }
    );
  } catch (error) {
    const errorCode = getErrorCode(error);

    console.error("Admin delivery assignment POST error:", error);

    const errors: Record<
      string,
      { message: string; status: number }
    > = {
      ORDER_NOT_FOUND: {
        message: "Order not found.",
        status: 404,
      },

   ORDER_NOT_READY: {
  message:
    "This order is not ready for delivery assignment.",
  status: 400,
},

      DELIVERY_DETAILS_MISSING: {
        message:
          "The order is missing its delivery phone number or region.",
        status: 400,
      },

      PERSONNEL_UNAVAILABLE: {
        message:
          "Delivery personnel is unavailable, inactive, or not verified.",
        status: 400,
      },

      REGION_MISMATCH: {
        message:
          "Delivery personnel does not serve this delivery region.",
        status: 400,
      },

      ALREADY_ASSIGNED: {
        message:
          "This delivery personnel is already assigned to the order.",
        status: 409,
      },

      ASSIGNMENT_CHANGED: {
        message:
          "The active assignment changed. Please refresh and try again.",
        status: 409,
      },
    };

    if (errorCode && errors[errorCode]) {
      return NextResponse.json(
        {
          success: false,
          message: errors[errorCode].message,
        },
        {
          status: errors[errorCode].status,
        }
      );
    }

    // Prisma P2002: Unique constraint violation.
    // Prisma P2034: Transaction conflict or deadlock.
    if (
      errorCode?.includes("P2002") ||
      errorCode?.includes("P2034") ||
      errorCode?.includes("P2028")
    ) {
      return NextResponse.json(
        {
          success: false,
          message:
            "The assignment could not be completed because another operation changed the order. Refresh and try again.",
        },
        {
          status: 409,
        }
      );
    }

    return NextResponse.json(
      {
        success: false,
        message: "Failed to create delivery assignment.",
      },
      {
        status: 500,
      }
    );
  }
}