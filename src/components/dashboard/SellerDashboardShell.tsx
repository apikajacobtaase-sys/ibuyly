"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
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

interface WorkspaceResponse {
  state: string;
  isOwner?: boolean;
  application?: {
    businessName?: string;
    adminNotes?: string | null;
    rejectionReason?: string | null;
    requestedQuestions?: unknown[];
  } | null;
  profile?: {
    id?: string;
    businessName?: string;
    verificationStatus?: string;
    isActive?: boolean;
  };
  stores?: {
    id: string;
    name: string;
    approvalStatus: string;
    isActive: boolean;
    reviewNote?: string | null;
  }[];
  error?: string;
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
      (permissions.canManageProducts &&
        permissions.canManageInventory),
    "/seller/inventory":
      permissions.isOwner || permissions.canManageInventory,
    "/seller/import":
      permissions.isOwner ||
      (permissions.canManageProducts &&
        permissions.canManageInventory),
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

function WorkspaceNotice({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="mx-4 my-6 rounded-2xl border border-orange-200 bg-white p-6 shadow-sm">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-orange-100 text-xl font-bold text-orange-600">
        i
      </div>

      <h2 className="text-lg font-semibold text-gray-900">
        {title}
      </h2>

      <p className="mt-2 text-sm leading-6 text-gray-600">
        {description}
      </p>

      {children}
    </div>
  );
}

function getWorkspaceNotice(workspace: WorkspaceResponse) {
  const businessName =
    workspace.application?.businessName ||
    workspace.profile?.businessName ||
    "your business";

  switch (workspace.state) {
    case "NOT_APPLIED":
      return {
        title: "Welcome to iBUY Seller Centre",
        description:
          "Your seller workspace is not yet activated. Contact the iBUY team to receive a seller invitation and begin the onboarding process.",
      };

    case "DRAFT":
      return {
        title: "Application in progress",
        description: `Your seller application for ${businessName} is still a draft. Complete the application process to submit it for review.`,
      };

    case "PENDING":
      return {
        title: "Application submitted",
        description: `Your application for ${businessName} has been submitted successfully. It is awaiting review by the iBUY team.`,
      };

    case "UNDER_REVIEW":
      return {
        title: "Application under review",
        description: `The iBUY team is reviewing your application for ${businessName}. Your seller dashboard will become available after approval.`,
      };

    case "NEEDS_INFO":
      return {
        title: "Additional information required",
        description:
          "The iBUY team needs some additional information before your application can proceed.",
      };

    case "REJECTED":
      return {
        title: "Application not approved",
        description:
          workspace.application?.rejectionReason ||
          "Your seller application was not approved. Contact the iBUY team for further clarification.",
      };

    case "APPROVAL_RECONCILIATION":
      return {
        title: "Approval confirmation required",
        description:
          "Your application shows as approved, but your seller workspace has not yet been activated. Please contact iBUY support.",
      };

    case "PROFILE_REVIEW":
      return {
        title: "Seller profile under review",
        description:
          "Your seller profile is not currently active or verified. Please wait for the verification process to be completed.",
      };

    case "PROFILE_REJECTED":
      return {
        title: "Seller profile not approved",
        description:
          "Your seller profile has not been approved. Please contact iBUY support for further information.",
      };

    case "PROFILE_SUSPENDED":
      return {
        title: "Seller profile suspended",
        description:
          "Your seller profile is currently suspended. Contact iBUY support for assistance.",
      };

    case "STORE_PENDING":
      return {
        title: "Store awaiting approval",
        description:
          "Your store application has been received and is awaiting approval. You will be able to access its dashboard once it is approved.",
      };

    case "STORE_REJECTED":
      return {
        title: "Store application not approved",
        description:
          "Your store application was not approved. Review the feedback below or contact iBUY support.",
      };

    case "STORE_SUSPENDED":
      return {
        title: "Store suspended",
        description:
          "Your store is currently suspended. Contact iBUY support for assistance.",
      };

    case "NO_STORE":
      return {
        title: "Set up your store",
        description:
          "Your seller profile is approved, but you do not currently have an active store. Create a store application to get started.",
      };

    case "NO_STORE_ACCESS":
      return {
        title: "No assigned store access",
        description:
          "You do not currently have access to an approved store. Contact your store owner or iBUY support.",
      };

    default:
      return {
        title: "Seller workspace unavailable",
        description:
          "We could not determine your seller workspace status. Please try again or contact iBUY support.",
      };
  }
}

export default function SellerDashboardShell({
  children,
}: {
  children: ReactNode;
}) {
  const [workspace, setWorkspace] =
    useState<WorkspaceResponse | null>(null);

  const [permissions, setPermissions] =
    useState<SellerPermissions | null>(null);

  const [requiresStoreSelection, setRequiresStoreSelection] =
    useState(false);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;

    async function loadWorkspace() {
      try {
        const workspaceResponse = await fetch(
          "/api/seller/workspace",
          { cache: "no-store" }
        );

        const workspaceData =
          (await workspaceResponse.json()) as WorkspaceResponse;

        if (!workspaceResponse.ok) {
          throw new Error(
            workspaceData.error ||
              "Unable to load seller workspace."
          );
        }

        if (cancelled) return;

        setWorkspace(workspaceData);

        // Permissions are only requested for an active workspace.
        if (workspaceData.state !== "ACTIVE") {
          return;
        }

        const permissionsResponse = await fetch(
          "/api/seller/permissions",
          { cache: "no-store" }
        );

        const permissionsData =
          (await permissionsResponse.json()) as PermissionsResponse;

        if (cancelled) return;

        if (!permissionsResponse.ok) {
          throw new Error(
            permissionsData.error ||
              "Unable to verify seller permissions."
          );
        }

        setPermissions(permissionsData.permissions);

        setRequiresStoreSelection(
          Boolean(permissionsData.requiresStoreSelection)
        );
      } catch (err) {
        if (!cancelled) {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load seller workspace."
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadWorkspace();

    return () => {
      cancelled = true;
    };
  }, []);

  const sidebarItems = permissions
    ? filterSellerNavigation(permissions)
    : [];

  const activeWorkspace = workspace?.state === "ACTIVE";

  const showDashboard =
    activeWorkspace &&
    permissions !== null &&
    !requiresStoreSelection;

  const notice = workspace
    ? getWorkspaceNotice(workspace)
    : null;

  const showStoreSwitcher =
    !loading &&
    !error &&
    (
      workspace?.state === "ACTIVE" ||
      (
        workspace?.isOwner === true &&
        [
          "NO_STORE",
          "STORE_PENDING",
          "STORE_REJECTED",
          "STORE_SUSPENDED",
        ].includes(workspace.state)
      )
    );

  return (
    <DashboardShell
      sidebarItems={sidebarItems}
      title="Seller Dashboard"
      logo="S"
      accentColor="bg-orange-500"
    >
      <div className="min-w-0">
        {loading && (
          <div className="flex items-center justify-center gap-2 p-10 text-sm text-gray-500">
            <Loader2 className="h-5 w-5 animate-spin text-orange-500" />
            Preparing your seller workspace...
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

        {!loading &&
          !error &&
          workspace &&
          !activeWorkspace &&
          notice && (
            <WorkspaceNotice
              title={notice.title}
              description={notice.description}
            >
              {workspace.application?.adminNotes && (
                <div className="mt-5 rounded-xl bg-orange-50 p-4">
                  <p className="text-sm font-semibold text-gray-800">
                    Message from iBUY
                  </p>

                  <p className="mt-2 text-sm text-gray-700">
                    {workspace.application.adminNotes}
                  </p>
                </div>
              )}

              {workspace.application?.requestedQuestions &&
                workspace.application.requestedQuestions.length > 0 && (
                  <div className="mt-5 rounded-xl border border-gray-200 p-4">
                    <p className="text-sm font-semibold text-gray-800">
                      Information requested
                    </p>

                    <pre className="mt-2 whitespace-pre-wrap text-sm text-gray-600">
                      {JSON.stringify(
                        workspace.application.requestedQuestions,
                        null,
                        2
                      )}
                    </pre>
                  </div>
                )}

              {workspace.stores
                ?.filter(
                  (store) =>
                    store.approvalStatus !== "APPROVED" ||
                    !store.isActive
                )
                .map((store) => (
                  <div
                    key={store.id}
                    className="mt-4 rounded-xl border border-gray-200 p-4"
                  >
                    <p className="font-medium text-gray-800">
                      {store.name}
                    </p>

                    <p className="mt-1 text-sm text-gray-500">
                      Status:{" "}
                      {store.approvalStatus.replaceAll("_", " ")}
                    </p>

                    {store.reviewNote && (
                      <p className="mt-2 text-sm text-gray-600">
                        {store.reviewNote}
                      </p>
                    )}
                  </div>
                ))}
            </WorkspaceNotice>
          )}

        {showStoreSwitcher && <SellerStoreSwitcher />}

        {!loading &&
          !error &&
          activeWorkspace &&
          requiresStoreSelection && (
            <WorkspaceNotice
              title="Select your store"
              description="You have access to multiple approved stores. Select a store above to continue to its dashboard."
            />
          )}

        {!loading &&
          !error &&
          activeWorkspace &&
          permissions &&
          !showDashboard && (
            <WorkspaceNotice
              title="Dashboard access unavailable"
              description="Your store access could not be established. Please refresh the page or contact iBUY support."
            />
          )}

        {showDashboard && children}
      </div>
    </DashboardShell>
  );
}