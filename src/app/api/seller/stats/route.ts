
import { db } from "@/lib/db";
import { NextResponse } from "next/server";
import { authorizeSeller } from "@/lib/seller-auth";
import { OrderStatus } from "@prisma/client";

const REVENUE_STATUSES: OrderStatus[] = [
  "CONFIRMED",
  "PROCESSING",
  "SHIPPED",
  "DELIVERED",
];

export async function GET() {
  try {
    const access = await authorizeSeller();

    if (!access.authorized) return access.response;

    const { sellerId, storeId, permissions } = access;

    if (!storeId) {
      return NextResponse.json(
        { error: "No active store selected" },
        { status: 400 }
      );
    }

    const [
      offers,
      recentOrderItems,
      allOrderItems,
      pendingOrderCount,
      totalOrders,
    ] = await Promise.all([
      permissions.canManageProducts || permissions.canManageInventory
        ? db.sellerOffer.findMany({
            where: { sellerId, storeId },
            select: {
              id: true,
              variantId: true,
              stockQuantity: true,
              variant: {
                select: {
                  sku: true,
                  lowStockThreshold: true,
                  product: {
                    select: {
                      id: true,
                      title: true,
                      slug: true,
                      status: true,
                    },
                  },
                },
              },
            },
          })
        : Promise.resolve([]),

      permissions.canManageOrders
        ? db.orderItem.findMany({
            where: {
              sellerId,
              storeId,
              order: {
                status: { in: REVENUE_STATUSES },
              },
            },
            select: {
              orderId: true,
              quantity: true,
              price: true,
              order: {
                select: {
                  id: true,
                  status: true,
                  createdAt: true,
                },
              },
            },
            orderBy: {
              order: { createdAt: "desc" },
            },
            take: 50,
          })
        : Promise.resolve([]),

      permissions.canViewFinances || permissions.canManageProducts
        ? db.orderItem.findMany({
            where: {
              sellerId,
              storeId,
              status: { in: REVENUE_STATUSES },
            },
            select: {
              variantId: true,
              title: true,
              price: true,
              quantity: true,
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

      permissions.canManageOrders
        ? db.order.count({
            where: {
              items: { some: { sellerId, storeId } },
              status: "PENDING",
            },
          })
        : Promise.resolve(0),

      permissions.canManageOrders
        ? db.order.count({
            where: {
              items: { some: { sellerId, storeId } },
            },
          })
        : Promise.resolve(0),
    ]);

    const productMap = new Map<
      string,
      { status: string }
    >();

    if (permissions.canManageProducts) {
      for (const offer of offers) {
        productMap.set(offer.variant.product.id, {
          status: offer.variant.product.status,
        });
      }
    }

    const totalProducts = productMap.size;

    const activeProducts = Array.from(productMap.values())
      .filter((product) => product.status === "ACTIVE").length;

    const draftProducts = Array.from(productMap.values())
      .filter((product) => product.status === "DRAFT").length;

    const lowStockProducts = permissions.canManageInventory
      ? offers
          .filter(
            (offer) =>
              offer.stockQuantity <=
              (offer.variant.lowStockThreshold ?? 5)
          )
          .sort((a, b) => a.stockQuantity - b.stockQuantity)
          .slice(0, 5)
          .map((offer) => ({
            variantId: offer.variantId,
            offerId: offer.id,
            productTitle: offer.variant.product.title,
            productSlug: offer.variant.product.slug,
            stockQuantity: offer.stockQuantity,
            threshold: offer.variant.lowStockThreshold ?? 5,
          }))
      : [];

    const totalSales = permissions.canViewFinances
      ? allOrderItems.reduce(
          (sum, item) =>
            sum + Number(item.price) * item.quantity,
          0
        )
      : 0;

    const productSales = new Map<
      string,
      {
        title: string;
        slug: string;
        quantity: number;
        revenue?: number;
      }
    >();

    if (permissions.canManageProducts) {
      for (const item of allOrderItems) {
        const existing = productSales.get(item.variantId);
        const revenue = Number(item.price) * item.quantity;

        if (existing) {
          existing.quantity += item.quantity;

          if (permissions.canViewFinances) {
            existing.revenue = (existing.revenue ?? 0) + revenue;
          }
        } else {
          productSales.set(item.variantId, {
            title: item.variant.product.title || item.title || "Unknown Product",
            slug: item.variant.product.slug,
            quantity: item.quantity,
            ...(permissions.canViewFinances ? { revenue } : {}),
          });
        }
      }
    }

    const bestProducts = Array.from(productSales.values())
      .sort((a, b) => b.quantity - a.quantity)
      .slice(0, 5)
      .map((product) => ({
        ...product,
        ...(product.revenue !== undefined
          ? { revenue: Number(product.revenue.toFixed(2)) }
          : {}),
      }));

    const groupedOrders = new Map<
      string,
      {
        id: string;
        status: OrderStatus;
        createdAt: Date;
        itemCount: number;
        subtotal: number;
      }
    >();

    for (const item of recentOrderItems) {
      const existing = groupedOrders.get(item.orderId);

      if (existing) {
        existing.itemCount += item.quantity;
        existing.subtotal += Number(item.price) * item.quantity;
      } else {
        groupedOrders.set(item.orderId, {
          id: item.order.id,
          status: item.order.status,
          createdAt: item.order.createdAt,
          itemCount: item.quantity,
          subtotal: Number(item.price) * item.quantity,
        });
      }
    }

    return NextResponse.json({
      storeId,

      permissions: {
        canViewFinances: permissions.canViewFinances,
        canManageOrders: permissions.canManageOrders,
        canManageProducts: permissions.canManageProducts,
        canManageInventory: permissions.canManageInventory,
      },

      totalSales,
      totalOrders,
      pendingOrders: pendingOrderCount,

      totalProducts,
      activeProducts,
      draftProducts,

      lowStockProducts,

      recentOrders: Array.from(groupedOrders.values()).slice(0, 5),

      bestProducts,
    });
  } catch (error) {
    console.error("Seller stats error:", error);

    return NextResponse.json(
      { error: "Failed to fetch stats" },
      { status: 500 }
    );
  }
}