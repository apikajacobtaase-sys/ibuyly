import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { authorizeSeller } from "@/lib/seller-auth";
import {
  calculateSellerBalance,
  type FinancialRecordType,
} from "@/lib/finance/accounting";

export const dynamic = "force-dynamic";

const REVENUE_STATUSES = [
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
];

function amountOf(value: { toNumber(): number } | number): number {
  return typeof value === "number" ? value : value.toNumber();
}

function isFinancialRecordType(
  value: string
): value is FinancialRecordType {
  return [
    "SALE",
    "FEE",
    "DISCOUNT",
    "REFUND",
    "FEE_REVERSAL",
    "DISCOUNT_REVERSAL",
    "ADJUSTMENT",
    "PAYOUT",
  ].includes(value);
}

export async function GET() {
  try {
    const access = await authorizeSeller();

    if (!access.authorized) {
      return access.response;
    }

    const permissions = access.permissions;
    const storeId = access.storeId;

    if (!storeId) {
      return NextResponse.json(
        { error: "No active store selected" },
        { status: 400 }
      );
    }

    const [
      seller,
      financialRecords,
      allOrderItems,
      chartOrderItems,
      offers,
    ] = await Promise.all([
      db.sellerProfile.findFirst({
        where: {
          id: access.sellerId,
          isActive: true,
          verificationStatus: "VERIFIED",
        },
        select: {
          id: true,
          businessName: true,
          commissionRate: true,
        },
      }),

      permissions.canViewFinances
        ? db.sellerFinancialRecord.findMany({
            where: {
              sellerId: access.sellerId,
              storeId,
            },
            select: {
              id: true,
              orderId: true,
              type: true,
              amount: true,
            },
          })
        : Promise.resolve([]),

      permissions.canManageOrders || permissions.canManageProducts
        ? db.orderItem.findMany({
            where: {
              sellerId: access.sellerId,
              storeId,
            },
            select: {
              orderId: true,
              variantId: true,
              title: true,
              price: true,
              quantity: true,
              status: true,
              order: {
                select: {
                  createdAt: true,
                },
              },
              variant: {
                select: {
                  product: {
                    select: {
                      title: true,
                      slug: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),

      permissions.canViewFinances
        ? (() => {
            const chartStart = new Date();
            chartStart.setDate(chartStart.getDate() - 29);
            chartStart.setHours(0, 0, 0, 0);

            return db.orderItem.findMany({
              where: {
                sellerId: access.sellerId,
                storeId,
                status: {
                  in: REVENUE_STATUSES,
                },
                order: {
                  createdAt: {
                    gte: chartStart,
                  },
                },
              },
              select: {
                orderId: true,
                price: true,
                quantity: true,
                order: {
                  select: {
                    createdAt: true,
                  },
                },
              },
            });
          })()
        : Promise.resolve([]),

      permissions.canManageInventory
        ? db.sellerOffer.findMany({
            where: {
              sellerId: access.sellerId,
              storeId,
            },
            select: {
              id: true,
              sellerSku: true,
              stockQuantity: true,
              variant: {
                select: {
                  sku: true,
                  lowStockThreshold: true,
                  product: {
                    select: {
                      title: true,
                      slug: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),
    ]);

    if (!seller) {
      return NextResponse.json(
        { error: "Verified seller profile not found" },
        { status: 403 }
      );
    }

    const balanceRecords = financialRecords.map((record) => {
      if (!isFinancialRecordType(record.type)) {
        throw new Error(
          `Unsupported financial record type: ${record.type}`
        );
      }

      return {
        id: record.id,
        type: record.type,
        amount: amountOf(record.amount),
      };
    });

    const balance = calculateSellerBalance(balanceRecords, []);

    const grossRevenue = financialRecords
      .filter((record) => record.type === "SALE")
      .reduce(
        (sum, record) => sum + amountOf(record.amount),
        0
      );

    const revenueItems = allOrderItems.filter((item) =>
      REVENUE_STATUSES.includes(item.status)
    );

    const allOrderIds = new Set(
      allOrderItems.map((item) => item.orderId)
    );

    const pendingOrderIds = new Set(
      allOrderItems
        .filter((item) => item.status === "PENDING")
        .map((item) => item.orderId)
    );

    const saleOrderIds = new Set(
      financialRecords
        .filter(
          (record) =>
            record.type === "SALE" && record.orderId
        )
        .map((record) => record.orderId as string)
    );

    const summary = {
      grossRevenue: permissions.canViewFinances
        ? Number(grossRevenue.toFixed(2))
        : 0,

      netEarnings: permissions.canViewFinances
        ? Number(balance.earnedBalance.toFixed(2))
        : 0,

      totalOrders: permissions.canManageOrders
        ? allOrderIds.size
        : 0,

      avgOrderValue:
        permissions.canViewFinances && saleOrderIds.size > 0
          ? Number(
              (grossRevenue / saleOrderIds.size).toFixed(2)
            )
          : 0,

      pendingOrders: permissions.canManageOrders
        ? pendingOrderIds.size
        : 0,

      commissionRate: permissions.canViewFinances
        ? amountOf(seller.commissionRate)
        : 0,
    };

    const revenueByDay = new Map<
      string,
      { revenue: number; orderIds: Set<string> }
    >();

    if (permissions.canViewFinances) {
      const chartStart = new Date();
      chartStart.setDate(chartStart.getDate() - 29);
      chartStart.setHours(0, 0, 0, 0);

      for (let offset = 0; offset < 30; offset++) {
        const date = new Date(chartStart);
        date.setDate(chartStart.getDate() + offset);

        const key = date.toISOString().slice(0, 10);

        revenueByDay.set(key, {
          revenue: 0,
          orderIds: new Set(),
        });
      }

      for (const item of chartOrderItems) {
        const key = item.order.createdAt.toISOString().slice(0, 10);
        const day = revenueByDay.get(key);

        if (!day) continue;

        day.revenue += amountOf(item.price) * item.quantity;
        day.orderIds.add(item.orderId);
      }
    }

    const revenueChart = Array.from(
      revenueByDay.entries()
    ).map(([date, data]) => ({
      date,
      revenue: Number(data.revenue.toFixed(2)),
      orders: data.orderIds.size,
    }));

    const productSales = new Map<
      string,
      {
        id: string;
        title: string;
        slug: string;
        unitsSold: number;
        revenue?: number;
      }
    >();

    if (permissions.canManageProducts) {
      for (const item of revenueItems) {
        const product = item.variant.product;
        const existing = productSales.get(item.variantId);

        if (existing) {
          existing.unitsSold += item.quantity;

          if (permissions.canViewFinances) {
            existing.revenue =
              (existing.revenue ?? 0) +
              amountOf(item.price) * item.quantity;
          }
        } else {
          productSales.set(item.variantId, {
            id: item.variantId,
            title: product.title || item.title,
            slug: product.slug,
            unitsSold: item.quantity,
            ...(permissions.canViewFinances
              ? {
                  revenue: amountOf(item.price) * item.quantity,
                }
              : {}),
          });
        }
      }
    }

    const topProducts = Array.from(productSales.values())
      .sort(
        (a, b) =>
          (b.revenue ?? b.unitsSold) -
          (a.revenue ?? a.unitsSold)
      )
      .slice(0, 10)
      .map((product) => ({
        ...product,
        ...(product.revenue !== undefined
          ? { revenue: Number(product.revenue.toFixed(2)) }
          : {}),
      }));

    const lowStock = offers
      .filter(
        (offer) =>
          offer.stockQuantity <=
          (offer.variant.lowStockThreshold ?? 5)
      )
      .sort(
        (a, b) => a.stockQuantity - b.stockQuantity
      )
      .slice(0, 10)
      .map((offer) => ({
        id: offer.id,
        sku: offer.sellerSku || offer.variant.sku,
        stockQuantity: offer.stockQuantity,
        productTitle: offer.variant.product.title,
        productSlug: offer.variant.product.slug,
      }));

    return NextResponse.json({
      sellerId: seller.id,
      storeId,
      reportingScope: "STORE",

      permissions: {
        canViewFinances: permissions.canViewFinances,
        canManageOrders: permissions.canManageOrders,
        canManageProducts: permissions.canManageProducts,
        canManageInventory: permissions.canManageInventory,
      },

      summary,
      revenueChart,
      topProducts,
      lowStock,

      businessName: seller.businessName,
    });
  } catch (error) {
    console.error("[SELLER METRICS] GET error:", error);

    return NextResponse.json(
      { error: "Failed to load seller dashboard metrics" },
      { status: 500 }
    );
  }
}