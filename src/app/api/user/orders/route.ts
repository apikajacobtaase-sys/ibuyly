
// src/app/api/user/orders/route.ts
import { db } from "@/lib/db";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";

export async function GET(req: Request) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const { searchParams } = new URL(req.url);
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10));
    const limit = Math.min(
      100,
      Math.max(1, parseInt(searchParams.get("limit") || "10", 10))
    );
    const status = searchParams.get("status");

    const skip = (page - 1) * limit;

    const whereClause: any = {
      userId: session.user.id,
    };

    if (status && status !== "ALL") {
      whereClause.status = status;
    }

    const [orders, total] = await Promise.all([
      db.order.findMany({
        where: whereClause,
        include: {
          payment: {
            select: {
              status: true,
              paymentMethod: true,
              createdAt: true,
              updatedAt: true,
            },
          },
          shippingAddress: {
            select: {
              recipientName: true,
              phone: true,
              neighbourhood: true,
              street: true,
              landmark: true,
              region: { select: { name: true } },
              district: { select: { name: true } },
              locality: { select: { name: true } },
            },
          },
          items: {
            include: {
              offer: {
                select: {
                  seller: {
                    select: { businessName: true },
                  },
                },
              },
              variant: {
                select: {
                  sku: true,
                  product: {
                    select: {
                      id: true,
                      title: true,
                      slug: true,
                      seller: {
                        select: { businessName: true },
                      },
                      images: {
                        take: 1,
                        select: { url: true },
                      },
                    },
                  },
                },
              },
            },
            orderBy: { id: "asc" },
          },
        },
        orderBy: { createdAt: "desc" },
        skip,
        take: limit,
      }),
      db.order.count({ where: whereClause }),
    ]);

    // Check which orders have already been reviewed.
    const orderIds = orders.map((order) => order.id);

    const existingReviews =
      orderIds.length > 0
        ? await db.sellerReview.findMany({
            where: {
              orderId: { in: orderIds },
              buyerId: session.user.id,
            },
            select: { orderId: true },
          })
        : [];

    const reviewedOrderIds = new Set(
      existingReviews.map((review) => review.orderId)
    );

    const formattedOrders = orders.map((order) => {
      const savedAddress = order.shippingAddress;

      // The order snapshot takes precedence over the mutable saved address.
      const recipientName =
        order.deliveryRecipient ?? savedAddress?.recipientName ?? null;

      const phone =
        order.deliveryPhone ?? savedAddress?.phone ?? null;

      const region =
        order.deliveryRegion ?? savedAddress?.region?.name ?? null;

      const district =
        order.deliveryDistrict ?? savedAddress?.district?.name ?? null;

      const locality =
        order.deliveryLocality ?? savedAddress?.locality?.name ?? null;

      const landmark =
        order.deliveryLandmark ?? savedAddress?.landmark ?? null;

      const street =
        order.deliveryStreet ?? savedAddress?.street ?? null;

      const hasDeliveryAddress = Boolean(
        recipientName ||
        phone ||
        region ||
        district ||
        locality ||
        landmark ||
        street
      );

      const addressParts = [
        street,
        locality,
        district,
        region,
      ].filter(Boolean);

      const primaryImage =
        order.items[0]?.variant?.product?.images?.[0]?.url || null;

      const itemCount = order.items.reduce(
        (sum, item) => sum + item.quantity,
        0
      );

      const hasReviewableItems = order.items.some(
        (item) =>
          item.status === "DELIVERED" &&
          !reviewedOrderIds.has(order.id)
      );

      const deliveredAt =
        order.items.length > 0 &&
        order.items.every((item) => item.status === "DELIVERED")
          ? order.items.reduce<Date | null>((latest, item) => {
              if (!item.deliveredAt) return latest;

              if (!latest || item.deliveredAt > latest) {
                return item.deliveredAt;
              }

              return latest;
            }, null)
          : null;

      return {
        id: order.id,
        status: order.status,

        paidAt:
          order.payment?.status === "SUCCESSFUL"
            ? order.payment.updatedAt
            : null,

        deliveredAt,
        cancelledAt: null,
        cancellationReason: null,

        paymentMethod: order.payment?.paymentMethod ?? null,
        totalAmount: Number(order.totalAmount),
        deliveryFee: Number(order.deliveryFee),

        customerName: recipientName || "Customer",
        customerPhone: phone || "N/A",

        shippingAddress: hasDeliveryAddress
          ? {
              recipientName,
              phone,
              landmark,
              street,
              full: addressParts.join(", "),
            }
          : null,

        itemCount,
        primaryImage,
        hasReviewableItems,

        items: order.items.map((item) => {
          const productImage =
            item.variant?.product?.images?.[0]?.url || null;

          const productTitle =
            item.variant?.product?.title || item.title;

          const productSlug =
            item.variant?.product?.slug || null;

          const sellerName =
            item.offer?.seller?.businessName ||
            item.variant?.product?.seller?.businessName ||
            "Unknown Seller";

          return {
            id: item.id,
            title: productTitle,
            slug: productSlug,
            quantity: item.quantity,
            price: Number(item.price),
            subtotal: Number(item.price) * item.quantity,
            status: item.status,
            trackingNumber: item.trackingNumber,
            trackingCarrier: item.trackingCarrier,
            shippedAt: item.shippedAt,
            deliveredAt: item.deliveredAt,
            imageUrl: productImage,
            sku: item.variant?.sku || "N/A",
            sellerName,
          };
        }),
      };
    });

    return NextResponse.json({
      orders: formattedOrders,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error: any) {
    console.error("🚨 Fetch customer orders error:", error);

    return NextResponse.json(
      { error: error.message || "Failed to fetch orders" },
      { status: 500 }
    );
  }
}