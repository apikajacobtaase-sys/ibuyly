import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import {
  generateOtp,
  hashOtp,
  OTP_EXPIRY_MINUTES,
  OTP_MAX_ATTEMPTS,
} from "@/lib/cod/otp";
import { sendArkeselSms } from "@/lib/arkesel";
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
        {
          success: false,
          message: "Valid assignment ID and tracking status are required.",
        },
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
                deliveryPhone: true,
                payment: {
                  select: {
                    provider: true,
                    status: true,
                  },
                },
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

        // COD delivery requires a customer OTP.
        let otpSmsDetails: {
  phone: string;
  orderId: string;
  code: string;
  otpId: string;
  codeHash: string;
} | null = null;
        if (
          nextStatus === "OUT_FOR_DELIVERY" &&
          assignment.order.payment?.provider === "CASH_ON_DELIVERY"
        ) {
          if (assignment.order.payment.status !== "PENDING") {
            throw new Error("COD_PAYMENT_INVALID");
          }

          const phone = assignment.order.deliveryPhone;

          if (!phone?.trim()) {
            throw new Error("DELIVERY_PHONE_MISSING");
          }

          const otpCode = generateOtp();
          const otpHashValue = hashOtp(otpCode);

        const createdOtp = await tx.codDeliveryOtp.create({
  data: {
    orderId: assignment.orderId,
    phone,
    codeHash: otpHashValue,
    expiresAt: new Date(
      Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
    ),
    maxAttempts: OTP_MAX_ATTEMPTS,
  },
});

otpSmsDetails = {
  phone,
  orderId: assignment.orderId,
  code: otpCode,
  otpId: createdOtp.id,
  codeHash: otpHashValue,
};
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
            where: {
              id: assignment.order.shipment.id,
            },
          });
        }

        if (!shipment) {
          throw new Error("SHIPMENT_NOT_FOUND");
        }

        // The order becomes SHIPPED when personnel picks it up.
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

        return {
          shipment,
          otpSmsDetails,
        };
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    // Send OTP after the database transaction commits.
    const { shipment, otpSmsDetails } = result;

    if (otpSmsDetails) {
  let messageId: string | null = null;

  try {
    const smsResult = await sendArkeselSms(
      otpSmsDetails.phone,
      `Your iBUY delivery verification code is ${otpSmsDetails.code}. It expires in ${OTP_EXPIRY_MINUTES} minutes. Do not share this code with anyone.`
    );

    if (smsResult.success && smsResult.messageId) {
      messageId = smsResult.messageId;
    }
  } catch {
    // Treat SMS provider exceptions as delivery failures.
  }

  if (!messageId) {
    await db.codDeliveryOtp.updateMany({
      where: {
        id: otpSmsDetails.otpId,
        codeHash: otpSmsDetails.codeHash,
        verifiedAt: null,
        invalidatedAt: null,
      },
      data: {
        invalidatedAt: new Date(),
        invalidationReason: "SMS_FAILED",
      },
    });

    return NextResponse.json(
      {
        success: false,
        message:
          "Tracking updated, but the delivery OTP SMS could not be sent. Please request a new code.",
      },
      { status: 502 }
    );
  }

  const recorded = await db.codDeliveryOtp.updateMany({
    where: {
      id: otpSmsDetails.otpId,
      codeHash: otpSmsDetails.codeHash,
      verifiedAt: null,
      invalidatedAt: null,
    },
    data: {
      providerMessageId: messageId,
    },
  });

  if (recorded.count !== 1) {
    return NextResponse.json(
      {
        success: false,
        message:
          "The SMS was submitted, but the verification code is no longer active. Please request a new code.",
      },
      { status: 409 }
    );
  }
}

    return NextResponse.json({
      success: true,
      message: "Delivery tracking updated successfully.",
      shipment,
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";

    if (code === "COD_PAYMENT_INVALID") {
      return NextResponse.json(
        {
          success: false,
          message: "COD payment is not eligible for delivery verification.",
        },
        { status: 409 }
      );
    }

    if (code === "DELIVERY_PHONE_MISSING") {
      return NextResponse.json(
        {
          success: false,
          message:
            "A valid delivery phone number is required for COD verification.",
        },
        { status: 400 }
      );
    }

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
      code === "SHIPMENT_NOT_FOUND" ||
      code.includes("P2034") ||
      code.includes("P2002")
    ) {
      return NextResponse.json(
        {
          success: false,
          message: "Tracking information changed. Refresh and try again.",
        },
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