 import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import { authorizeSeller } from "@/lib/seller-auth";

export const dynamic = "force-dynamic";

const REVENUE_STATUSES = [
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
];

export async function GET() {
  try {
    const access = await authorizeSeller("view_finances");

    if (!access.authorized) {
      return access.response;
    }

    const { sellerId, storeId } = access;

    // Fetch only order items belonging to the selected store.
    const [orderItems, allStoreItems] = await Promise.all([
      db.orderItem.findMany({
        where: {
          sellerId,
          storeId,
          status: {
            in: REVENUE_STATUSES,
          },
        },
        select: {
          id: true,
          orderId: true,
          variantId: true,
          title: true,
          price: true,
          quantity: true,
          order: {
            select: {
              createdAt: true,
            },
          },
        },
      }),

      db.orderItem.findMany({
        where: {
          sellerId,
          storeId,
        },
        select: {
          orderId: true,
          status: true,
        },
      }),
    ]);

    // ==========================================
    // DAILY SALES: LAST 30 DAYS
    // ==========================================
    const now = new Date();

    const dailySalesMap = new Map<
      string,
      {
        sales: number;
        orders: Set<string>;
      }
    >();

    for (let i = 29; i >= 0; i--) {
      const date = new Date(now);
      date.setUTCDate(date.getUTCDate() - i);

      const dateStr = date.toISOString().split("T")[0];

      dailySalesMap.set(dateStr, {
        sales: 0,
        orders: new Set<string>(),
      });
    }

    for (const item of orderItems) {
      const itemTotal =
        Number(item.price) * item.quantity;

      const orderDate = item.order.createdAt
        .toISOString()
        .split("T")[0];

      const dayEntry = dailySalesMap.get(orderDate);

      if (dayEntry) {
        dayEntry.sales += itemTotal;
        dayEntry.orders.add(item.orderId);
      }
    }

    const dailySales = Array.from(
      dailySalesMap.entries()
    ).map(([date, data]) => ({
      date,
      sales: Number(data.sales.toFixed(2)),
      orderCount: data.orders.size,
    }));

    // ==========================================
    // ORDER STATUS BREAKDOWN
    // ==========================================
    const statusOrders = new Map<string, Set<string>>();

    for (const item of allStoreItems) {
      const status = item.status || "PENDING";

      if (!statusOrders.has(status)) {
        statusOrders.set(status, new Set<string>());
      }

      statusOrders.get(status)!.add(item.orderId);
    }

    const statusBreakdown: Record<string, number> = {};

    for (const [status, orderIds] of statusOrders) {
      statusBreakdown[status] = orderIds.size;
    }

    // ==========================================
    // TOP-SELLING PRODUCTS
    // ==========================================
    const productRevenue = new Map<
      string,
      {
        title: string;
        quantity: number;
        revenue: number;
      }
    >();

    for (const item of orderItems) {
      const price = Number(item.price);

      const existing = productRevenue.get(item.variantId) || {
        title: item.title,
        quantity: 0,
        revenue: 0,
      };

      existing.quantity += item.quantity;
      existing.revenue += price * item.quantity;

      productRevenue.set(item.variantId, existing);
    }

    const topProducts = Array.from(
      productRevenue.values()
    )
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5)
      .map((product) => ({
        ...product,
        revenue: Number(product.revenue.toFixed(2)),
      }));

    // ==========================================
    // STORE PERFORMANCE SUMMARY
    // ==========================================
    const totalRevenue = orderItems.reduce(
      (sum, item) =>
        sum + Number(item.price) * item.quantity,
      0
    );

    const totalUnitsSold = orderItems.reduce(
      (sum, item) => sum + item.quantity,
      0
    );

    const uniqueOrders = new Set(
      orderItems.map((item) => item.orderId)
    ).size;

    const avgOrderValue =
      uniqueOrders > 0
        ? totalRevenue / uniqueOrders
        : 0;

    return NextResponse.json({
      storeId,

      dailySales,

      statusBreakdown,

      topProducts,

      summary: {
        totalRevenue: Number(totalRevenue.toFixed(2)),
        totalUnitsSold,
        totalOrders: uniqueOrders,
        avgOrderValue: Number(avgOrderValue.toFixed(2)),
      },
    });
  } catch (error) {
    console.error("[SELLER ANALYTICS] GET error:", error);

    return NextResponse.json(
      { error: "Failed to fetch analytics" },
      { status: 500 }
    );
  }
}