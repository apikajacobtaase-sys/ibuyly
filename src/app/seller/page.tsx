
"use client";

import { useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import {
  DollarSign,
  ShoppingCart,
  Package,
  AlertTriangle,
  TrendingUp,
  Plus,
  ArrowRight,
} from "lucide-react";
import { StatCard, StatusBadge } from "@/components/dashboard";

interface SellerStats {
  storeId: string;
  permissions: {
    canViewFinances: boolean;
    canManageOrders: boolean;
    canManageProducts: boolean;
    canManageInventory: boolean;
  };
  totalSales: number;
  totalOrders: number;
  pendingOrders: number;
  totalProducts: number;
  activeProducts: number;
  draftProducts: number;
  lowStockProducts: Array<{
    variantId: string;
    offerId: string;
    productTitle: string;
    productSlug: string;
    stockQuantity: number;
    threshold: number;
  }>;
  recentOrders: Array<{
    id: string;
    status: string;
    createdAt: string;
    itemCount: number;
    subtotal: number;
  }>;
  bestProducts: Array<{
    title: string;
    slug: string;
    quantity: number;
    revenue?: number;
  }>;
}

export default function SellerOverviewPage() {
  const { data: session, status } = useSession();
  const router = useRouter();

  const [stats, setStats] = useState<SellerStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [hasSellerProfile, setHasSellerProfile] = useState(true);

  useEffect(() => {
    if (status === "authenticated") {
      fetchStats();
    }

    if (status === "unauthenticated") {
      setIsLoading(false);
    }
  }, [status]);

  const fetchStats = async () => {
    try {
      const res = await fetch("/api/seller/stats");

      if (res.status === 403) {
        setHasSellerProfile(false);
        setStats(null);
        return;
      }

      const data = await res.json();

      if (res.ok) {
        setStats(data);
      }
    } catch (error) {
      console.error("Failed to fetch stats", error);
    } finally {
      setIsLoading(false);
    }
  };

  if (status === "loading" || isLoading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-teal-600" />
      </div>
    );
  }

  if (!hasSellerProfile) {
    return (
      <div className="max-w-2xl mx-auto text-center py-16">
        <div className="w-20 h-20 bg-teal-100 rounded-full flex items-center justify-center mx-auto mb-6">
          <Package className="w-10 h-10 text-teal-600" />
        </div>
        <h2 className="text-2xl font-bold text-gray-900 mb-3">
          Become a Seller
        </h2>
        <p className="text-gray-600 mb-8">
          You don&apos;t have a seller profile yet. Apply to start selling on
          iBUY and reach thousands of customers across Ghana.
        </p>
        <button
          onClick={() => router.push("/seller/apply")}
          className="bg-teal-600 text-white px-6 py-3 rounded-lg font-semibold hover:bg-teal-700 transition"
        >
          Apply to Become a Seller
        </button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="text-center py-12">
        <p className="text-gray-500">Failed to load dashboard data</p>
        <button
          onClick={fetchStats}
          className="mt-4 text-teal-600 font-medium hover:text-teal-700"
        >
          Try again
        </button>
      </div>
    );
  }

  const {
    canViewFinances,
    canManageOrders,
    canManageProducts,
    canManageInventory,
  } = stats.permissions;

  const hasVisibleContent =
    canViewFinances ||
    canManageOrders ||
    canManageProducts ||
    canManageInventory;

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900 sm:text-2xl">
            Welcome back, {session?.user?.name?.split(" ")[0] || "Seller"}! 👋
          </h2>
          <p className="text-sm text-gray-500 mt-1">
            Here&apos;s what&apos;s happening with your store today.
          </p>
        </div>

        {canManageProducts && (
          <Link
            href="/seller/products/new"
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-teal-600 px-4 py-3 font-semibold text-white transition hover:bg-teal-700 sm:w-auto sm:self-start"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </Link>
        )}
      </div>

      {!hasVisibleContent && (
        <div className="rounded-xl border border-gray-200 bg-white p-8 text-center">
          <Package className="w-10 h-10 mx-auto mb-3 text-gray-400" />
          <h3 className="font-semibold text-gray-900">
            Welcome to your seller dashboard
          </h3>
          <p className="text-sm text-gray-500 mt-2">
            Your account currently has no dashboard feature permissions.
            Contact your store owner for access.
          </p>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {canViewFinances && (
          <StatCard
            title="Total Sales"
            value={`GH₵ ${stats.totalSales.toFixed(2)}`}
            icon={DollarSign}
            color="text-green-600"
            bg="bg-green-100"
            subtitle="Store revenue"
          />
        )}

        {canManageOrders && (
          <>
            <StatCard
              title="Total Orders"
              value={stats.totalOrders}
              icon={ShoppingCart}
              color="text-blue-600"
              bg="bg-blue-100"
              subtitle="Orders received"
            />
            <StatCard
              title="Pending Orders"
              value={stats.pendingOrders}
              icon={ShoppingCart}
              color="text-orange-600"
              bg="bg-orange-100"
              subtitle="Needs fulfillment"
            />
          </>
        )}

        {canManageProducts && (
          <StatCard
            title="Active Products"
            value={`${stats.activeProducts} / ${stats.totalProducts}`}
            icon={Package}
            color="text-teal-600"
            bg="bg-teal-100"
            subtitle={`${stats.draftProducts} drafts`}
          />
        )}

        {canManageInventory && (
          <StatCard
            title="Low Stock Alerts"
            value={stats.lowStockProducts.length}
            icon={AlertTriangle}
            color="text-red-600"
            bg="bg-red-100"
            subtitle="Products need restocking"
          />
        )}
      </div>

      <div className="grid min-w-0 grid-cols-1 gap-4 sm:gap-6 lg:grid-cols-3">
        {canManageOrders && (
          <div className="lg:col-span-2 bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-4 sm:px-6">
              <h3 className="font-semibold text-gray-900">Recent Orders</h3>
              <Link
                href="/seller/orders"
                className="text-sm text-teal-600 hover:text-teal-700 font-medium flex items-center gap-1"
              >
                View all <ArrowRight className="w-3 h-3" />
              </Link>
            </div>

            {stats.recentOrders.length === 0 ? (
              <div className="p-8 text-center text-gray-500">
                <ShoppingCart className="w-10 h-10 mx-auto mb-2 text-gray-300" />
                <p>No orders yet</p>
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {stats.recentOrders.map((order) => (
                  <div
                    key={order.id}
                    className="flex flex-col gap-2 px-4 py-3 transition hover:bg-gray-50 sm:flex-row sm:items-center sm:justify-between sm:px-6"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-mono text-xs text-gray-500 truncate">
                        {order.id}
                      </p>
                      <p className="text-sm text-gray-900 mt-0.5">
                        {order.itemCount} item
                        {order.itemCount !== 1 ? "s" : ""} •{" "}
                        {new Date(order.createdAt).toLocaleDateString()}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 sm:ml-4 sm:justify-end sm:gap-3">
                      <span className="font-semibold text-gray-900 text-sm">
                        {canViewFinances
                          ? `GH₵ ${order.subtotal.toFixed(2)}`
                          : `${order.itemCount} item${order.itemCount !== 1 ? "s" : ""}`}
                      </span>
                      <StatusBadge status={order.status} size="sm" />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        <div
          className={`min-w-0 space-y-4 sm:space-y-6 ${
            !canManageOrders ? "lg:col-span-3" : ""
          }`}
        >
          {canManageProducts && (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="flex items-center gap-2 border-b border-gray-200 px-4 py-4 sm:px-6">
                <TrendingUp className="w-4 h-4 text-teal-600" />
                <h3 className="font-semibold text-gray-900">Best Sellers</h3>
              </div>

              {stats.bestProducts.length === 0 ? (
                <div className="p-6 text-center text-gray-500 text-sm">
                  No sales data yet
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {stats.bestProducts.map((product, idx) => (
                    <div key={idx} className="px-6 py-3">
                      <div className="flex items-center justify-between">
                        <p className="text-sm font-medium text-gray-900 truncate flex-1">
                          {product.title}
                        </p>
                        <span className="text-xs text-gray-500 ml-2">
                          {product.quantity} sold
                        </span>
                      </div>

                      {canViewFinances && product.revenue !== undefined && (
                        <p className="text-xs text-teal-600 font-semibold mt-0.5">
                          GH₵ {product.revenue.toFixed(2)}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {canManageInventory && (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="flex items-center justify-between gap-2 border-b border-gray-200 px-4 py-4 sm:px-6">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-500" />
                  <h3 className="font-semibold text-gray-900">Low Stock</h3>
                </div>
                <Link
                  href="/seller/inventory"
                  className="text-xs text-teal-600 hover:text-teal-700 font-medium"
                >
                  Manage
                </Link>
              </div>

              {stats.lowStockProducts.length === 0 ? (
                <div className="p-6 text-center text-gray-500 text-sm">
                  All products well-stocked ✓
                </div>
              ) : (
                <div className="divide-y divide-gray-100">
                  {stats.lowStockProducts.map((item) => (
                    <div key={item.variantId} className="px-6 py-3">
                      <Link
                        href={`/products/${item.productSlug}`}
                        className="text-sm font-medium text-gray-900 hover:text-teal-600 block truncate"
                      >
                        {item.productTitle}
                      </Link>
                      <p className="text-xs text-red-600 mt-0.5">
                        Only {item.stockQuantity} left (threshold:{" "}
                        {item.threshold})
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}