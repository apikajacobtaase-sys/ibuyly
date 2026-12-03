 // src/app/admin/delivery/page.tsx
"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import {
  MapPin,
  Package,
  AlertTriangle,
  CheckCircle,
  Plus,
  Loader2,
  Edit,
  Users,
  Truck,
  Clock,
  UserCheck,
  RefreshCw,
} from "lucide-react";
import { toast } from "sonner";

import AddDeliveryZoneModal from "@/components/AddDeliveryZoneModal";
import AddDeliveryPersonnelModal from "@/components/AddDeliveryPersonnelModal";

/* -------------------------------------------------------------------------- */
/*                                   TYPES                                    */
/* -------------------------------------------------------------------------- */

interface Locality {
  id: string;
  name: string;
  district: {
    name: string;
    region: {
      name: string;
    };
  };
}

interface DeliveryZone {
  id: string;
  name: string;
  status: string;
  baseDeliveryFee: number;
  minOrderValue: number | null;
  codEnabled: boolean;
  estimatedDays: number | null;
  localities: {
    locality: Locality;
  }[];
}

interface CoverageRequest {
  id: string;
  region: { name: string };
  district: { name: string };
  locality: { name: string } | null;
  status: string;
  requestCount: number;
  lastRequestedAt: string;
  notes: string | null;
}

interface DeliveryPersonnel {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email: string;
  phone: string | null;
  createdAt: string;
  deliveryPersonnelProfile: {
    status: string;
    vehicleType: string | null;
    vehicleRegistration: string | null;
    serviceRegions: string[];
    suspensionReason: string | null;
  };
}

interface AssignmentPersonnel {
  id: string;
  email: string;
  deliveryPersonnelProfile: {
    status: string;
    vehicleType: string | null;
    vehicleRegistration: string | null;
    serviceRegions: string[];
  };
}

interface ActiveDeliveryAssignment {
  id: string;
  deliveryPersonnelUserId: string;
  status: string;
  assignedAt: string;
  deliveryPersonnel: {
    id: string;
    email: string;
    deliveryPersonnelProfile: {
      status: string;
      vehicleType: string | null;
      vehicleRegistration: string | null;
      serviceRegions: string[];
    } | null;
  };
}

interface DispatchOrder {
  id: string;
  status: string;
  totalAmount: number | string;
  deliveryRecipient: string | null;
  deliveryPhone: string | null;
  deliveryRegion: string | null;
  deliveryDistrict: string | null;
  deliveryLocality: string | null;
  deliveryLandmark: string | null;
  deliveryStreet: string | null;
  createdAt: string;
  payment: {
    provider: string;
    status: string;
    paymentMethod: string | null;
    amount: number | string;
    currency: string;
  } | null;
  items: {
    id: string;
    quantity: number;
    status: string;
    sellerId: string;
  }[];
  deliveryAssignments: ActiveDeliveryAssignment[];
}

type DeliveryTab = "zones" | "requests" | "personnel" | "assignments";

/* -------------------------------------------------------------------------- */
/*                              MAIN COMPONENT                                */
/* -------------------------------------------------------------------------- */

export default function AdminDeliveryPage() {
  const { status } = useSession();
  const router = useRouter();

  const [activeTab, setActiveTab] = useState<DeliveryTab>("zones");

  // Modals
  const [showPersonnelModal, setShowPersonnelModal] = useState(false);
  const [showAddZoneModal, setShowAddZoneModal] = useState(false);
  const [editingZone, setEditingZone] = useState<DeliveryZone | null>(null);

  // Existing delivery management
  const [zones, setZones] = useState<DeliveryZone[]>([]);
  const [requests, setRequests] = useState<CoverageRequest[]>([]);
  const [personnel, setPersonnel] = useState<DeliveryPersonnel[]>([]);

  const [loading, setLoading] = useState(true);
  const [personnelFilter, setPersonnelFilter] = useState("ALL");

  // Delivery assignments
  const [dispatchOrders, setDispatchOrders] = useState<DispatchOrder[]>([]);
  const [assignmentPersonnel, setAssignmentPersonnel] = useState<
    AssignmentPersonnel[]
  >([]);
  const [assignmentsLoading, setAssignmentsLoading] = useState(false);
  const [assigningOrderId, setAssigningOrderId] = useState<string | null>(
    null
  );
  const [selectedPersonnel, setSelectedPersonnel] = useState<
    Record<string, string>
  >({});

  /* ------------------------------------------------------------------------ */
  /*                               DATA FETCHING                              */
  /* ------------------------------------------------------------------------ */

  const fetchAssignments = useCallback(async () => {
    setAssignmentsLoading(true);

    try {
      const response = await fetch("/api/admin/delivery/assignments");
      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to load assignments.");
      }

      setDispatchOrders(data.orders || []);
      setAssignmentPersonnel(data.personnel || []);
    } catch (error) {
      console.error("Failed to fetch delivery assignments:", error);

      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to load delivery assignments."
      );
    } finally {
      setAssignmentsLoading(false);
    }
  }, []);

  const fetchData = useCallback(async () => {
    setLoading(true);

    try {
      const [
        zonesRes,
        requestsRes,
        personnelRes,
        assignmentsRes,
      ] = await Promise.all([
        fetch("/api/admin/delivery/zones"),
        fetch("/api/admin/delivery/requests"),
        fetch("/api/admin/delivery-personnel"),
        fetch("/api/admin/delivery/assignments"),
      ]);

      if (zonesRes.ok) {
        const zonesData = await zonesRes.json();

        const processedZones = (zonesData.zones || []).map(
          (zone: any) => ({
            ...zone,
            baseDeliveryFee: Number(zone.baseDeliveryFee),
            minOrderValue:
              zone.minOrderValue !== null &&
              zone.minOrderValue !== undefined
                ? Number(zone.minOrderValue)
                : null,
          })
        );

        setZones(processedZones);
      }

      if (requestsRes.ok) {
        const requestsData = await requestsRes.json();
        setRequests(requestsData.requests || []);
      }

      if (personnelRes.ok) {
        const personnelData = await personnelRes.json();
        setPersonnel(personnelData.personnel || []);
      }

      if (assignmentsRes.ok) {
        const assignmentsData = await assignmentsRes.json();

        setDispatchOrders(assignmentsData.orders || []);
        setAssignmentPersonnel(assignmentsData.personnel || []);
      }
    } catch (error) {
      console.error("Failed to fetch delivery management data:", error);
      toast.error("Unable to load delivery management data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login?callbackUrl=/admin/delivery");
    }

    if (status === "authenticated") {
      void fetchData();
    }
  }, [status, router, fetchData]);

  /* ------------------------------------------------------------------------ */
  /*                            STATUS UTILITIES                              */
  /* ------------------------------------------------------------------------ */

  const getStatusBadge = (statusValue: string) => {
    const styles: Record<string, string> = {
      ACTIVE: "bg-emerald-100 text-emerald-800 border-emerald-200",
      RESTRICTED: "bg-amber-100 text-amber-800 border-amber-200",
      INACTIVE: "bg-gray-100 text-gray-800 border-gray-200",
      TEMPORARILY_UNAVAILABLE:
        "bg-rose-100 text-rose-800 border-rose-200",
      NEW: "bg-blue-100 text-blue-800 border-blue-200",
      UNDER_REVIEW: "bg-purple-100 text-purple-800 border-purple-200",
      PLANNED: "bg-indigo-100 text-indigo-800 border-indigo-200",
      APPROVED: "bg-emerald-100 text-emerald-800 border-emerald-200",
      REJECTED: "bg-rose-100 text-rose-800 border-rose-200",
      COVERED: "bg-gray-100 text-gray-800 border-gray-200",
      PENDING_VERIFICATION:
        "bg-amber-100 text-amber-800 border-amber-200",
      SUSPENDED: "bg-rose-100 text-rose-800 border-rose-200",
      PROCESSING: "bg-blue-100 text-blue-800 border-blue-200",
      SHIPPED: "bg-indigo-100 text-indigo-800 border-indigo-200",
      CONFIRMED: "bg-emerald-100 text-emerald-800 border-emerald-200",
      PENDING: "bg-amber-100 text-amber-800 border-amber-200",
      COMPLETED: "bg-emerald-100 text-emerald-800 border-emerald-200",
      REASSIGNED: "bg-purple-100 text-purple-800 border-purple-200",
    };

    return (
      styles[statusValue] ||
      "bg-gray-100 text-gray-800 border-gray-200"
    );
  };

  const formatStatus = (value: string) =>
    value.replaceAll("_", " ");

  const formatCurrency = (value: number | string) =>
    `GH₵ ${Number(value).toFixed(2)}`;

  /* ------------------------------------------------------------------------ */
  /*                           COVERAGE REQUESTS                              */
  /* ------------------------------------------------------------------------ */

  const updateRequestStatus = async (
    id: string,
    newStatus: string
  ) => {
    try {
      const response = await fetch("/api/admin/delivery/requests", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id,
          status: newStatus,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(
          data.error || "Unable to update coverage request."
        );
      }

      toast.success("Coverage request updated", {
        description: `Request status changed to ${formatStatus(newStatus)}.`,
      });

      await fetchData();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Network error. Please try again."
      );
    }
  };

  /* ------------------------------------------------------------------------ */
  /*                           DELIVERY ASSIGNMENT                            */
  /* ------------------------------------------------------------------------ */

  const handleAssignment = async (orderId: string) => {
    const personnelUserId = selectedPersonnel[orderId];

    if (!personnelUserId) {
      toast.error("Select delivery personnel first.");
      return;
    }

    setAssigningOrderId(orderId);

    try {
      const response = await fetch(
        "/api/admin/delivery/assignments",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            orderId,
            personnelUserId,
          }),
        }
      );

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Assignment failed.");
      }

      toast.success(
        data.message || "Delivery personnel assigned successfully."
      );

      setSelectedPersonnel((previous) => ({
        ...previous,
        [orderId]: "",
      }));

      await fetchAssignments();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : "Unable to assign delivery personnel."
      );
    } finally {
      setAssigningOrderId(null);
    }
  };

  /* ------------------------------------------------------------------------ */
  /*                              ZONE HANDLERS                               */
  /* ------------------------------------------------------------------------ */

  const handleEditZone = (zone: DeliveryZone) => {
    setEditingZone(zone);
    setShowAddZoneModal(true);
  };

  const handleModalClose = () => {
    setShowAddZoneModal(false);
    setEditingZone(null);
  };

  /* ------------------------------------------------------------------------ */
  /*                               TAB HANDLER                                */
  /* ------------------------------------------------------------------------ */

  const handleTabChange = (tab: DeliveryTab) => {
    setActiveTab(tab);

    if (tab === "assignments") {
      void fetchAssignments();
    }
  };

  /* ------------------------------------------------------------------------ */
  /*                               LOADING UI                                 */
  /* ------------------------------------------------------------------------ */

  if (loading) {
    return (
      <div className="flex min-h-[400px] items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
      </div>
    );
  }

  /* ------------------------------------------------------------------------ */
  /*                                PAGE UI                                   */
  /* ------------------------------------------------------------------------ */

  return (
    <div className="mx-auto max-w-7xl space-y-6 p-4 md:p-8">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            Delivery & Logistics
          </h1>

          <p className="mt-1 text-sm text-gray-500">
            Manage delivery zones, coverage requests, personnel, and order
            assignments.
          </p>
        </div>

        <div className="flex gap-2">
          {activeTab === "personnel" && (
            <button
              onClick={() => setShowPersonnelModal(true)}
              className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white shadow-sm transition-colors hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              Register Personnel
            </button>
          )}

          {activeTab === "zones" && (
            <button
              onClick={() => {
                setEditingZone(null);
                setShowAddZoneModal(true);
              }}
              className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2.5 font-medium text-white shadow-sm transition-colors hover:bg-indigo-700"
            >
              <Plus className="h-4 w-4" />
              Add Delivery Zone
            </button>
          )}

          {activeTab === "assignments" && (
            <button
              onClick={() => void fetchAssignments()}
              disabled={assignmentsLoading}
              className="flex items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 transition-colors hover:bg-gray-50 disabled:opacity-50"
            >
              <RefreshCw
                className={`h-4 w-4 ${
                  assignmentsLoading ? "animate-spin" : ""
                }`}
              />
              Refresh
            </button>
          )}
        </div>
      </div>

      {/* Modals */}
      <AddDeliveryZoneModal
        isOpen={showAddZoneModal}
        onClose={handleModalClose}
        onSuccess={fetchData}
        initialData={editingZone}
      />

      <AddDeliveryPersonnelModal
        isOpen={showPersonnelModal}
        onClose={() => setShowPersonnelModal(false)}
        onSuccess={fetchData}
      />

      {/* Tabs */}
      <div className="border-b border-gray-200">
        <nav className="-mb-px flex gap-6 overflow-x-auto">
          <button
            onClick={() => handleTabChange("zones")}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${
              activeTab === "zones"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700"
            }`}
          >
            <MapPin className="h-4 w-4" />
            Delivery Zones ({zones.length})
          </button>

          <button
            onClick={() => handleTabChange("requests")}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${
              activeTab === "requests"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700"
            }`}
          >
            <Package className="h-4 w-4" />
            Coverage Requests ({requests.length})
          </button>

          <button
            onClick={() => handleTabChange("personnel")}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${
              activeTab === "personnel"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700"
            }`}
          >
            <Users className="h-4 w-4" />
            Delivery Personnel ({personnel.length})
          </button>

          <button
            onClick={() => handleTabChange("assignments")}
            className={`flex shrink-0 items-center gap-2 whitespace-nowrap border-b-2 px-1 py-4 text-sm font-medium ${
              activeTab === "assignments"
                ? "border-indigo-600 text-indigo-600"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700"
            }`}
          >
            <Truck className="h-4 w-4" />
            Assignments ({dispatchOrders.length})
          </button>
        </nav>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/*                         ASSIGNMENTS TAB                            */}
      {/* ------------------------------------------------------------------ */}

      {activeTab === "assignments" && (
        <div className="space-y-6">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">
              Delivery Assignments
            </h2>

            <p className="mt-1 text-sm text-gray-500">
              Assign dispatch-ready orders to verified delivery personnel.
              You can also reassign an order when necessary.
            </p>
          </div>

          {/* Assignment statistics */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-gray-500">
                  Dispatch-ready Orders
                </p>
                <Package className="h-5 w-5 text-indigo-600" />
              </div>

              <p className="mt-3 text-2xl font-bold text-gray-900">
                {dispatchOrders.length}
              </p>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-gray-500">
                  Available Personnel
                </p>
                <Users className="h-5 w-5 text-emerald-600" />
              </div>

              <p className="mt-3 text-2xl font-bold text-gray-900">
                {assignmentPersonnel.length}
              </p>
            </div>

            <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <p className="text-sm font-medium text-gray-500">
                  Currently Assigned
                </p>
                <UserCheck className="h-5 w-5 text-blue-600" />
              </div>

              <p className="mt-3 text-2xl font-bold text-gray-900">
                {
                  dispatchOrders.filter(
                    (order) => order.deliveryAssignments.length > 0
                  ).length
                }
              </p>
            </div>
          </div>

          {/* Loading */}
          {assignmentsLoading && (
            <div className="flex justify-center rounded-xl border border-gray-200 bg-white py-16">
              <Loader2 className="h-8 w-8 animate-spin text-indigo-600" />
            </div>
          )}

          {/* Empty orders */}
          {!assignmentsLoading && dispatchOrders.length === 0 && (
            <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-16 text-center">
              <Package className="mx-auto mb-3 h-12 w-12 text-gray-400" />

              <h3 className="text-lg font-semibold text-gray-900">
                No dispatch-ready orders
              </h3>

              <p className="mx-auto mt-2 max-w-md text-sm text-gray-500">
                Orders become available for assignment when their fulfilment
                and payment conditions are satisfied.
              </p>

              <button
                onClick={() => void fetchAssignments()}
                className="mt-5 inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
              >
                <RefreshCw className="h-4 w-4" />
                Refresh Orders
              </button>
            </div>
          )}

          {/* No available personnel warning */}
          {!assignmentsLoading &&
            dispatchOrders.length > 0 &&
            assignmentPersonnel.length === 0 && (
              <div className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 p-4">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />

                <div>
                  <h3 className="font-semibold text-amber-900">
                    No available delivery personnel
                  </h3>

                  <p className="mt-1 text-sm text-amber-800">
                    There are dispatch-ready orders, but no active and
                    verified delivery personnel are currently available.
                  </p>
                </div>
              </div>
            )}

          {/* Dispatch orders */}
          {!assignmentsLoading && dispatchOrders.length > 0 && (
            <div className="space-y-4">
              {dispatchOrders.map((order) => {
                const currentAssignment =
                  order.deliveryAssignments?.[0] || null;

                const isAssigned = Boolean(currentAssignment);

                const itemCount = order.items.reduce(
                  (total, item) => total + item.quantity,
                  0
                );

                return (
                  <div
                    key={order.id}
                    className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
                  >
                    {/* Order header */}
                    <div className="flex flex-col gap-3 border-b border-gray-100 bg-gray-50 p-4 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-semibold text-gray-900">
                            Order #{order.id.slice(-8).toUpperCase()}
                          </h3>

                          <span
                            className={`rounded-full border px-2.5 py-1 text-xs font-medium ${getStatusBadge(
                              order.status
                            )}`}
                          >
                            {formatStatus(order.status)}
                          </span>

                          {isAssigned && (
                            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                              Assigned
                            </span>
                          )}
                        </div>

                        <p className="mt-1 flex items-center gap-1 text-xs text-gray-500">
                          <Clock className="h-3.5 w-3.5" />
                          {new Date(order.createdAt).toLocaleString()}
                        </p>
                      </div>

                      <div className="text-left sm:text-right">
                        <p className="text-lg font-bold text-gray-900">
                          {formatCurrency(order.totalAmount)}
                        </p>

                        <p className="text-xs text-gray-500">
                          {itemCount} item
                          {itemCount !== 1 ? "s" : ""}
                        </p>
                      </div>
                    </div>

                    {/* Order details */}
                    <div className="grid gap-5 p-4 md:grid-cols-2">
                      {/* Delivery information */}
                      <div className="space-y-3">
                        <h4 className="text-sm font-semibold text-gray-900">
                          Delivery Information
                        </h4>

                        <div className="space-y-2 text-sm">
                          <div>
                            <p className="text-xs text-gray-500">
                              Recipient
                            </p>
                            <p className="font-medium text-gray-900">
                              {order.deliveryRecipient || "Not provided"}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs text-gray-500">Phone</p>
                            <p className="font-medium text-gray-900">
                              {order.deliveryPhone || "Not provided"}
                            </p>
                          </div>

                          <div>
                            <p className="text-xs text-gray-500">Location</p>
                            <p className="font-medium text-gray-900">
                              {[
                                order.deliveryLocality,
                                order.deliveryDistrict,
                                order.deliveryRegion,
                              ]
                                .filter(Boolean)
                                .join(", ") || "Not provided"}
                            </p>
                          </div>

                          {(order.deliveryStreet ||
                            order.deliveryLandmark) && (
                            <div>
                              <p className="text-xs text-gray-500">
                                Additional Directions
                              </p>

                              <p className="font-medium text-gray-900">
                                {[
                                  order.deliveryStreet,
                                  order.deliveryLandmark,
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </p>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Payment information */}
                      <div className="space-y-3">
                        <h4 className="text-sm font-semibold text-gray-900">
                          Payment Information
                        </h4>

                        {order.payment ? (
                          <div className="space-y-2 text-sm">
                            <div className="flex items-center justify-between gap-3">
                              <span className="text-gray-500">Provider</span>
                              <span className="font-medium text-gray-900">
                                {order.payment.provider}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3">
                              <span className="text-gray-500">Method</span>
                              <span className="font-medium text-gray-900">
                                {order.payment.paymentMethod || "N/A"}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3">
                              <span className="text-gray-500">Payment</span>
                              <span
                                className={`rounded-full border px-2 py-1 text-xs font-medium ${getStatusBadge(
                                  order.payment.status
                                )}`}
                              >
                                {formatStatus(order.payment.status)}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-3">
                              <span className="text-gray-500">
                                Payment Amount
                              </span>
                              <span className="font-semibold text-gray-900">
                                {formatCurrency(order.payment.amount)}
                              </span>
                            </div>
                          </div>
                        ) : (
                          <p className="text-sm text-gray-500">
                            Payment information unavailable.
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Current assignment */}
                    {currentAssignment && (
                      <div className="mx-4 mb-4 rounded-lg border border-emerald-200 bg-emerald-50 p-4">
                        <div className="flex items-start gap-3">
                          <UserCheck className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />

                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
                              Currently Assigned To
                            </p>

                            <p className="mt-1 break-all font-semibold text-emerald-950">
                              {currentAssignment.deliveryPersonnel.email}
                            </p>

                            {currentAssignment.deliveryPersonnel
                              .deliveryPersonnelProfile && (
                              <div className="mt-2 flex flex-wrap gap-2 text-xs text-emerald-800">
                                <span>
                                  {currentAssignment.deliveryPersonnel
                                    .deliveryPersonnelProfile.vehicleType ||
                                    "Vehicle not specified"}
                                </span>

                                {currentAssignment.deliveryPersonnel
                                  .deliveryPersonnelProfile
                                  .vehicleRegistration && (
                                  <span>
                                    ·{" "}
                                    {
                                      currentAssignment.deliveryPersonnel
                                        .deliveryPersonnelProfile
                                        .vehicleRegistration
                                    }
                                  </span>
                                )}
                              </div>
                            )}

                            <p className="mt-2 text-xs text-emerald-700">
                              Assigned{" "}
                              {new Date(
                                currentAssignment.assignedAt
                              ).toLocaleString()}
                            </p>
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Assignment controls */}
                    <div className="border-t border-gray-100 p-4">
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                        <div className="flex-1">
                          <label
                            htmlFor={`personnel-${order.id}`}
                            className="mb-2 block text-sm font-medium text-gray-700"
                          >
                            {isAssigned
                              ? "Select replacement personnel"
                              : "Assign delivery personnel"}
                          </label>

                          <select
                            id={`personnel-${order.id}`}
                            value={selectedPersonnel[order.id] || ""}
                            onChange={(event) =>
                              setSelectedPersonnel((previous) => ({
                                ...previous,
                                [order.id]: event.target.value,
                              }))
                            }
                            disabled={
                              assignmentPersonnel.length === 0 ||
                              assigningOrderId === order.id
                            }
                            className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-sm text-gray-900 outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100 disabled:cursor-not-allowed disabled:bg-gray-100"
                          >
                            <option value="">
                              Select delivery personnel
                            </option>

                            {assignmentPersonnel
                              .filter(
                                (person) =>
                                  person.id !==
                                  currentAssignment?.deliveryPersonnelUserId
                              )
                              .map((person) => (
                                <option
                                  key={person.id}
                                  value={person.id}
                                >
                                  {person.email}
                                  {person.deliveryPersonnelProfile
                                    .vehicleType
                                    ? ` — ${person.deliveryPersonnelProfile.vehicleType}`
                                    : ""}
                                </option>
                              ))}
                          </select>
                        </div>

                        <button
                          onClick={() => void handleAssignment(order.id)}
                          disabled={
                            !selectedPersonnel[order.id] ||
                            assigningOrderId === order.id ||
                            assignmentPersonnel.length === 0
                          }
                          className="flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {assigningOrderId === order.id ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Processing...
                            </>
                          ) : (
                            <>
                              {isAssigned ? (
                                <RefreshCw className="h-4 w-4" />
                              ) : (
                                <UserCheck className="h-4 w-4" />
                              )}

                              {isAssigned
                                ? "Reassign"
                                : "Assign Personnel"}
                            </>
                          )}
                        </button>
                      </div>

                      {isAssigned && (
                        <p className="mt-2 text-xs text-gray-500">
                          Reassigning will end the current active assignment
                          and create a new one.
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/*                         PERSONNEL TAB                              */}
      {/* ------------------------------------------------------------------ */}

      {activeTab === "personnel" && (
        <div className="space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">
                Delivery Personnel
              </h2>

              <p className="text-sm text-gray-500">
                Manage registered delivery personnel and their verification
                status.
              </p>
            </div>

            <select
              value={personnelFilter}
              onChange={(event) =>
                setPersonnelFilter(event.target.value)
              }
              className="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm"
            >
              <option value="ALL">All Personnel</option>
              <option value="PENDING_VERIFICATION">
                Pending Verification
              </option>
              <option value="ACTIVE">Active</option>
              <option value="SUSPENDED">Suspended</option>
              <option value="INACTIVE">Inactive</option>
            </select>
          </div>

          {personnel.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-12 text-center">
              <Users className="mx-auto mb-3 h-12 w-12 text-gray-400" />

              <h3 className="text-lg font-medium text-gray-900">
                No delivery personnel yet
              </h3>

              <p className="mt-1 text-gray-500">
                Registered delivery personnel will appear here.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {personnel
                .filter(
                  (person) =>
                    personnelFilter === "ALL" ||
                    person.deliveryPersonnelProfile.status ===
                      personnelFilter
                )
                .map((person) => {
                  const profile = person.deliveryPersonnelProfile;

                  return (
                    <div
                      key={person.id}
                      className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <h3 className="font-semibold text-gray-900">
                            {person.firstName || ""}{" "}
                            {person.lastName || ""}
                          </h3>

                          <p className="mt-1 break-all text-sm text-gray-500">
                            {person.email}
                          </p>

                          <p className="text-sm text-gray-500">
                            {person.phone || "No phone provided"}
                          </p>
                        </div>

                        <span
                          className={`shrink-0 rounded-full border px-2.5 py-1 text-xs font-medium ${getStatusBadge(
                            profile.status
                          )}`}
                        >
                          {formatStatus(profile.status)}
                        </span>
                      </div>

                      <div className="mt-4 space-y-3 border-t pt-4 text-sm">
                        <div className="flex items-center gap-2 text-gray-600">
                          <Truck className="h-4 w-4 text-gray-400" />
                          <span>
                            {profile.vehicleType ||
                              "Vehicle not specified"}
                          </span>
                        </div>

                        <div className="flex justify-between gap-3">
                          <span className="text-gray-500">
                            Registration
                          </span>

                          <span className="font-medium text-gray-900">
                            {profile.vehicleRegistration ||
                              "Not provided"}
                          </span>
                        </div>

                        <div>
                          <p className="mb-2 text-gray-500">
                            Service Regions
                          </p>

                          <div className="flex flex-wrap gap-1.5">
                            {profile.serviceRegions.length > 0 ? (
                              profile.serviceRegions.map((region) => (
                                <span
                                  key={region}
                                  className="rounded-md bg-indigo-50 px-2 py-1 text-xs text-indigo-700"
                                >
                                  {region}
                                </span>
                              ))
                            ) : (
                              <span className="text-xs text-gray-400">
                                No regions specified
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="flex justify-between border-t pt-2 text-xs text-gray-500">
                          <span>Registered</span>

                          <span>
                            {new Date(
                              person.createdAt
                            ).toLocaleDateString()}
                          </span>
                        </div>

                        {profile.suspensionReason && (
                          <div className="rounded-lg border border-rose-100 bg-rose-50 p-3">
                            <p className="text-xs font-semibold text-rose-800">
                              Suspension Reason
                            </p>

                            <p className="mt-1 text-sm text-rose-700">
                              {profile.suspensionReason}
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {personnel.length > 0 &&
            personnel.filter(
              (person) =>
                personnelFilter === "ALL" ||
                person.deliveryPersonnelProfile.status ===
                  personnelFilter
            ).length === 0 && (
              <div className="py-8 text-center text-sm text-gray-500">
                No personnel found with this status.
              </div>
            )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/*                            ZONES TAB                                */}
      {/* ------------------------------------------------------------------ */}

      {activeTab === "zones" && (
        <div className="space-y-4">
          {zones.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-12 text-center">
              <MapPin className="mx-auto mb-3 h-12 w-12 text-gray-400" />

              <h3 className="text-lg font-medium text-gray-900">
                No delivery zones yet
              </h3>

              <p className="mt-1 text-gray-500">
                Create your first delivery zone to start serving customers.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {zones.map((zone) => (
                <div
                  key={zone.id}
                  className="group relative rounded-xl border border-gray-200 bg-white p-5 shadow-sm transition-shadow hover:shadow-md"
                >
                  <div className="mb-3 flex items-start justify-between">
                    <h3 className="line-clamp-1 pr-8 font-semibold text-gray-900">
                      {zone.name}
                    </h3>

                    <span
                      className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${getStatusBadge(
                        zone.status
                      )}`}
                    >
                      {formatStatus(zone.status)}
                    </span>
                  </div>

                  <div className="mb-4 space-y-2 text-sm text-gray-600">
                    <div className="flex justify-between">
                      <span>Delivery Fee:</span>

                      <span className="font-medium text-gray-900">
                        {formatCurrency(zone.baseDeliveryFee)}
                      </span>
                    </div>

                    {zone.minOrderValue !== null && (
                      <div className="flex justify-between">
                        <span>Min. Order:</span>

                        <span className="font-medium text-gray-900">
                          {formatCurrency(zone.minOrderValue)}
                        </span>
                      </div>
                    )}

                    <div className="flex justify-between">
                      <span>Cash on Delivery:</span>

                      <span
                        className={
                          zone.codEnabled
                            ? "font-medium text-emerald-600"
                            : "text-gray-400"
                        }
                      >
                        {zone.codEnabled ? "Enabled" : "Disabled"}
                      </span>
                    </div>

                    {zone.estimatedDays !== null && (
                      <div className="flex justify-between">
                        <span>Estimated Delivery:</span>

                        <span className="font-medium text-gray-900">
                          {zone.estimatedDays} day
                          {zone.estimatedDays !== 1 ? "s" : ""}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="border-t pt-3">
                    <p className="mb-2 flex items-center gap-1 text-xs font-medium text-gray-500">
                      <MapPin className="h-3 w-3" />
                      Covered Areas ({zone.localities.length})
                    </p>

                    <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
                      {zone.localities.slice(0, 5).map((loc) => (
                        <span
                          key={loc.locality.id}
                          className="max-w-full truncate rounded-md bg-gray-100 px-2 py-1 text-xs text-gray-700"
                        >
                          {loc.locality.name},{" "}
                          {loc.locality.district.name}
                        </span>
                      ))}

                      {zone.localities.length > 5 && (
                        <span className="rounded-md bg-indigo-50 px-2 py-1 text-xs font-medium text-indigo-700">
                          +{zone.localities.length - 5} more
                        </span>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => handleEditZone(zone)}
                    className="absolute right-4 top-4 rounded-lg p-2 text-gray-400 opacity-0 transition-colors hover:bg-indigo-50 hover:text-indigo-600 group-hover:opacity-100"
                    title="Edit Zone"
                  >
                    <Edit className="h-4 w-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ------------------------------------------------------------------ */}
      {/*                         COVERAGE REQUESTS                           */}
      {/* ------------------------------------------------------------------ */}

      {activeTab === "requests" && (
        <div className="space-y-4">
          {requests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 py-12 text-center">
              <CheckCircle className="mx-auto mb-3 h-12 w-12 text-gray-400" />

              <h3 className="text-lg font-medium text-gray-900">
                No coverage requests
              </h3>

              <p className="mt-1 text-gray-500">
                Customers haven't requested delivery to new areas yet.
              </p>
            </div>
          ) : (
            <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
              {/* Desktop table header */}
              <div className="hidden grid-cols-12 gap-4 border-b bg-gray-50 px-6 py-3 text-xs font-semibold uppercase tracking-wider text-gray-500 md:grid">
                <div className="col-span-3">Location</div>
                <div className="col-span-2">Requests</div>
                <div className="col-span-2">Status</div>
                <div className="col-span-3">Last Requested</div>
                <div className="col-span-2 text-right">Actions</div>
              </div>

              <div className="divide-y divide-gray-100">
                {requests.map((req) => (
                  <div
                    key={req.id}
                    className="p-4 transition-colors hover:bg-gray-50 md:px-6 md:py-4"
                  >
                    {/* Mobile layout */}
                    <div className="space-y-3 md:hidden">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="font-medium text-gray-900">
                            {req.locality?.name || req.district.name}
                          </p>

                          <p className="text-xs text-gray-500">
                            {req.district.name}, {req.region.name}
                          </p>
                        </div>

                        <span
                          className={`rounded-full border px-2 py-0.5 text-xs font-medium ${getStatusBadge(
                            req.status
                          )}`}
                        >
                          {formatStatus(req.status)}
                        </span>
                      </div>

                      <div className="flex items-center justify-between text-sm">
                        <span className="text-gray-600">
                          {req.requestCount} request
                          {req.requestCount !== 1 ? "s" : ""}
                        </span>

                        <span className="text-xs text-gray-500">
                          {new Date(
                            req.lastRequestedAt
                          ).toLocaleDateString()}
                        </span>
                      </div>

                      <div className="border-t pt-2">
                        <select
                          value={req.status}
                          onChange={(event) =>
                            void updateRequestStatus(
                              req.id,
                              event.target.value
                            )
                          }
                          className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-indigo-500 focus:ring-indigo-500"
                        >
                          <option value="NEW">New</option>
                          <option value="UNDER_REVIEW">
                            Under Review
                          </option>
                          <option value="PLANNED">Planned</option>
                          <option value="APPROVED">Approved</option>
                          <option value="REJECTED">Rejected</option>
                          <option value="COVERED">Covered</option>
                        </select>
                      </div>
                    </div>

                    {/* Desktop layout */}
                    <div className="hidden grid-cols-12 items-center gap-4 md:grid">
                      <div className="col-span-3">
                        <p className="font-medium text-gray-900">
                          {req.locality?.name || "Entire District"}
                        </p>

                        <p className="text-xs text-gray-500">
                          {req.district.name}, {req.region.name}
                        </p>
                      </div>

                      <div className="col-span-2">
                        <span className="inline-flex items-center rounded-full bg-indigo-100 px-2.5 py-0.5 text-xs font-medium text-indigo-800">
                          {req.requestCount}
                        </span>
                      </div>

                      <div className="col-span-2">
                        <span
                          className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium ${getStatusBadge(
                            req.status
                          )}`}
                        >
                          {formatStatus(req.status)}
                        </span>
                      </div>

                      <div className="col-span-3 text-sm text-gray-500">
                        {new Date(
                          req.lastRequestedAt
                        ).toLocaleDateString()}
                      </div>

                      <div className="col-span-2 flex justify-end">
                        <select
                          value={req.status}
                          onChange={(event) =>
                            void updateRequestStatus(
                              req.id,
                              event.target.value
                            )
                          }
                          className="rounded-md border border-gray-300 px-3 py-1.5 text-sm shadow-sm focus:border-indigo-500 focus:ring-indigo-500"
                        >
                          <option value="NEW">New</option>
                          <option value="UNDER_REVIEW">
                            Under Review
                          </option>
                          <option value="PLANNED">Planned</option>
                          <option value="APPROVED">Approved</option>
                          <option value="REJECTED">Rejected</option>
                          <option value="COVERED">Covered</option>
                        </select>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}