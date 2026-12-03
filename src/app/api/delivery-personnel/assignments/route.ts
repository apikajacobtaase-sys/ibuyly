 import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkDeliveryPersonnelPermission } from "@/lib/permissions";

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

    const hasPermission =
      await checkDeliveryPersonnelPermission(userId);

    if (!hasPermission) {
      return NextResponse.json(
        { success: false, message: "Access denied." },
        { status: 403 }
      );
    }

    const assignments = await db.deliveryAssignment.findMany({
      where: {
        deliveryPersonnelUserId: userId,
        status: {
          in: ["ACTIVE", "COMPLETED"],
        },
      },

      select: {
        id: true,
        status: true,
        assignedAt: true,
        acceptedAt: true,
        completedAt: true,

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
                status: true,
                estimatedDelivery: true,
                actualDelivery: true,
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

      orderBy: {
        assignedAt: "desc",
      },
    });

    return NextResponse.json({
      success: true,
      assignments,
    });
  } catch (error) {
    console.error("Delivery personnel assignments GET error:", error);

    return NextResponse.json(
      {
        success: false,
        message: "Failed to retrieve your assignments.",
      },
      { status: 500 }
    );
  }
}