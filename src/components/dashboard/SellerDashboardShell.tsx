 "use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";

import DashboardShell from "@/components/dashboard/DashboardShell";
import SellerStoreSwitcher from "@/components/dashboard/SellerStoreSwitcher";
import {
  sellerSidebarItems,
  type SidebarItem,
} from "@/lib/sellerSidebar";

interface SellerPermissions {
  canManageProducts: boolean;
  canManageInventory: boolean;
  canManageOrders: boolean;
  canViewFinances: boolean;
  canManageReviews: boolean;
  canManageSettings: boolean;
  isOwner: boolean;
}

interface PermissionsResponse {
  permissions: SellerPermissions | null;
  requiresStoreSelection?: boolean;
  error?: string;
}

function filterSellerNavigation(
  permissions: SellerPermissions
): SidebarItem[] {
  const visibleLinks: Record<string, boolean> = {
    "/seller": true,
    "/seller/orders":
      permissions.isOwner || permissions.canManageOrders,
    "/seller/inbox": permissions.isOwner,
    "/seller/reviews":
      permissions.isOwner || permissions.canManageReviews,
    "/seller/discounts":
      permissions.isOwner || permissions.canManageProducts,
    "/seller/products":
      permissions.isOwner || permissions.canManageProducts,
    "/seller/stocking":
      permissions.isOwner ||
      (permissions.canManageProducts && permissions.canManageInventory),
    "/seller/inventory":
      permissions.isOwner || permissions.canManageInventory,
    "/seller/import":
      permissions.isOwner ||
      (permissions.canManageProducts && permissions.canManageInventory),
    "/seller/finances":
      permissions.isOwner || permissions.canViewFinances,
    "/seller/analytics":
      permissions.isOwner || permissions.canViewFinances,
    "/seller/notifications": true,
    "/seller/settings/staff": permissions.isOwner,
    "/seller/settings":
      permissions.isOwner || permissions.canManageSettings,
  };

  return sellerSidebarItems.flatMap((item) => {
    if (item.href) {
      return visibleLinks[item.href] ? [item] : [];
    }

    if (item.children) {
      const children = item.children.filter(
        (child) => child.href && visibleLinks[child.href]
      );

      return children.length > 0
        ? [{ ...item, children }]
        : [];
    }

    return [];
  });
}

export default function SellerDashboardShell({
  children,
}: {
  children: React.ReactNode;
}) {
  const [permissions, setPermissions] =
    useState<SellerPermissions | null>(null);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadPermissions() {
      try {
        const response = await fetch("/api/seller/permissions", {
          cache: "no-store",
        });

        const data = (await response.json()) as PermissionsResponse;

        if (!response.ok) {
          throw new Error(
            data.error || "Unable to verify seller permissions."
          );
        }

        if (cancelled) return;

        setPermissions(data.permissions);
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to verify seller permissions."
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadPermissions();

    return () => {
      cancelled = true;
    };
  }, []);

  const sidebarItems = permissions
    ? filterSellerNavigation(permissions)
    : [];

  return (
    <DashboardShell
      sidebarItems={sidebarItems}
      title="Seller Dashboard"
      logo="S"
      accentColor="bg-teal-600"
    >
      <div className="min-w-0">
        <SellerStoreSwitcher />

        {loading && (
          <div className="flex items-center justify-center gap-2 p-8 text-sm text-gray-500">
            <Loader2 className="h-5 w-5 animate-spin" />
            Verifying seller permissions...
          </div>
        )}

        {!loading && error && (
          <div
            role="alert"
            className="m-4 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700"
          >
            {error}
          </div>
        )}

        {!loading && !error && !permissions && (
          <div className="m-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
            Select an authorized store to access your seller dashboard.
          </div>
        )}

        {children}
      </div>
    </DashboardShell>
  );
}