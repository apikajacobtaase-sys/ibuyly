 "use client";

import { useCallback, useEffect, useState } from "react";

type ShipmentStatus =
  | "PENDING"
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED";

interface DeliveryItem {
  id: string;
  title: string;
  quantity: number;
  status: string;
}

interface Delivery {
  id: string;
  acceptedAt: string;
  order: {
    id: string;
    status: string;
    totalAmount: number | string;
    deliveryFee: number | string;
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
    shipment: {
      id: string;
      status: ShipmentStatus;
      trackingNumber: string | null;
      estimatedDelivery: string | null;
    } | null;
    items: DeliveryItem[];
  };
}

const nextActions: Record<
  string,
  { next: ShipmentStatus; label: string }
> = {
  PENDING: {
    next: "PICKED_UP",
    label: "Confirm Pickup",
  },
  PICKED_UP: {
    next: "IN_TRANSIT",
    label: "Start Transit",
  },
  IN_TRANSIT: {
    next: "OUT_FOR_DELIVERY",
    label: "Out for Delivery",
  },
};

const statusLabels: Record<string, string> = {
  PENDING: "Awaiting Pickup",
  PICKED_UP: "Picked Up",
  IN_TRANSIT: "In Transit",
  OUT_FOR_DELIVERY: "Out for Delivery",
  DELIVERED: "Delivered",
};

function formatMoney(value: number | string, currency = "GHS") {
  return new Intl.NumberFormat("en-GH", {
    style: "currency",
    currency,
  }).format(Number(value));
}

function formatDate(value: string | null) {
  if (!value) return "Not scheduled";

  return new Date(value).toLocaleString("en-GH", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function getAddress(order: Delivery["order"]) {
  return [
    order.deliveryStreet,
    order.deliveryLocality,
    order.deliveryDistrict,
    order.deliveryRegion,
  ]
    .filter(Boolean)
    .join(", ");
}

export default function ActiveDeliveriesPage() {
  const [deliveries, setDeliveries] = useState<Delivery[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const fetchDeliveries = useCallback(async () => {
    try {
      setError("");

      const response = await fetch("/api/delivery-personnel/active", {
        cache: "no-store",
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Failed to retrieve deliveries.");
      }

      setDeliveries(data.deliveries || []);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchDeliveries();
  }, [fetchDeliveries]);

  async function updateTracking(
    assignmentId: string,
    status: ShipmentStatus
  ) {
    try {
      setProcessingId(assignmentId);
      setError("");
      setSuccess("");

      const response = await fetch("/api/delivery-personnel/active", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          assignmentId,
          status,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message || "Tracking update failed.");
      }

      setSuccess(data.message || "Tracking updated successfully.");

      await fetchDeliveries();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update delivery tracking."
      );
    } finally {
      setProcessingId(null);
    }
  }

  const pendingCount = deliveries.filter(
    (delivery) => (delivery.order.shipment?.status ?? "PENDING") === "PENDING"
  ).length;

  const inProgressCount = deliveries.length - pendingCount;

  if (loading) {
    return (
      <div className="flex min-h-[50vh] items-center justify-center">
        <p className="text-sm font-medium text-gray-500">
          Loading active deliveries...
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold text-gray-950">
            Active Deliveries
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Manage your accepted deliveries and update shipment progress.
          </p>
        </div>

        <button
          onClick={() => void fetchDeliveries()}
          className="rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-50"
        >
          Refresh Deliveries
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-sm text-gray-500">Total Active</p>
          <p className="mt-2 text-3xl font-bold text-gray-950">
            {deliveries.length}
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-sm text-gray-500">Awaiting Pickup</p>
          <p className="mt-2 text-3xl font-bold text-gray-950">
            {pendingCount}
          </p>
        </div>

        <div className="rounded-xl border border-gray-200 bg-white p-5">
          <p className="text-sm text-gray-500">In Progress</p>
          <p className="mt-2 text-3xl font-bold text-green-600">
            {inProgressCount}
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {success && (
        <div className="rounded-lg border border-green-200 bg-green-50 p-4 text-sm text-green-700">
          {success}
        </div>
      )}

      {deliveries.length === 0 ? (
        <div className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-16 text-center">
          <h2 className="text-lg font-semibold text-gray-900">
            No active deliveries
          </h2>
          <p className="mt-2 text-sm text-gray-500">
            Accepted deliveries will appear here when they are ready for
            collection.
          </p>
        </div>
      ) : (
        <div className="space-y-5">
          {deliveries.map((delivery) => {
            const order = delivery.order;
            const shipmentStatus = order.shipment?.status ?? "PENDING";
            const action = nextActions[shipmentStatus];
            const isProcessing = processingId === delivery.id;

            return (
              <article
                key={delivery.id}
                className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm"
              >
                <div className="flex flex-col justify-between gap-3 border-b border-gray-100 p-5 sm:flex-row sm:items-center">
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
                      Order Reference
                    </p>
                    <h2 className="mt-1 font-bold text-gray-950">
                      {order.id}
                    </h2>
                  </div>

                  <span className="w-fit rounded-full bg-green-50 px-3 py-1.5 text-xs font-semibold text-green-700">
                    {statusLabels[shipmentStatus] ?? shipmentStatus}
                  </span>
                </div>

                <div className="grid gap-6 p-5 lg:grid-cols-2">
                  <div className="space-y-5">
                    <section>
                      <h3 className="mb-3 text-sm font-bold text-gray-900">
                        Customer Information
                      </h3>

                      <p className="font-semibold text-gray-800">
                        {order.deliveryRecipient || "Customer"}
                      </p>

                      {order.deliveryPhone ? (
                        <a
                          href={`tel:${order.deliveryPhone}`}
                          className="mt-1 inline-block text-sm font-medium text-green-700 hover:underline"
                        >
                          {order.deliveryPhone}
                        </a>
                      ) : (
                        <p className="mt-1 text-sm text-gray-500">
                          No phone number provided
                        </p>
                      )}
                    </section>

                    <section>
                      <h3 className="mb-2 text-sm font-bold text-gray-900">
                        Delivery Address
                      </h3>

                      <p className="text-sm leading-6 text-gray-600">
                        {getAddress(order) || "Address not provided"}
                      </p>

                      {order.deliveryLandmark && (
                        <p className="mt-2 text-sm text-gray-500">
                          Landmark: {order.deliveryLandmark}
                        </p>
                      )}
                    </section>

                    <section>
                      <h3 className="mb-2 text-sm font-bold text-gray-900">
                        Delivery Information
                      </h3>

                      <div className="space-y-1 text-sm text-gray-600">
                        <p>
                          Assigned: {formatDate(delivery.acceptedAt)}
                        </p>
                        <p>
                          Estimated delivery:{" "}
                          {formatDate(
                            order.shipment?.estimatedDelivery ?? null
                          )}
                        </p>
                        {order.shipment?.trackingNumber && (
                          <p>
                            Tracking number:{" "}
                            {order.shipment.trackingNumber}
                          </p>
                        )}
                      </div>
                    </section>
                  </div>

                  <div className="space-y-5">
                    <section>
                      <h3 className="mb-3 text-sm font-bold text-gray-900">
                        Order Summary
                      </h3>

                      <div className="space-y-3">
                        {order.items.map((item) => (
                          <div
                            key={item.id}
                            className="flex justify-between gap-3 text-sm"
                          >
                            <span className="text-gray-700">
                              {item.title} × {item.quantity}
                            </span>
                            <span className="text-gray-500">
                              {item.status}
                            </span>
                          </div>
                        ))}
                      </div>

                      <div className="mt-4 space-y-2 border-t border-gray-100 pt-3 text-sm">
                        <div className="flex justify-between">
                          <span className="text-gray-500">Delivery fee</span>
                          <span className="font-medium text-gray-800">
                            {formatMoney(order.deliveryFee)}
                          </span>
                        </div>

                        <div className="flex justify-between">
                          <span className="font-semibold text-gray-900">
                            Order total
                          </span>
                          <span className="font-bold text-gray-950">
                            {formatMoney(order.totalAmount)}
                          </span>
                        </div>
                      </div>
                    </section>

                    <section className="rounded-lg bg-gray-50 p-4">
                      <h3 className="mb-2 text-sm font-bold text-gray-900">
                        Payment Information
                      </h3>

                      {order.payment ? (
                        <div className="space-y-1 text-sm text-gray-600">
                          <p>
                            Method:{" "}
                            {order.payment.paymentMethod ||
                              order.payment.provider}
                          </p>
                          <p>
                            Payment status: {order.payment.status}
                          </p>
                          <p>
                            Amount:{" "}
                            {formatMoney(
                              order.payment.amount,
                              order.payment.currency
                            )}
                          </p>
                        </div>
                      ) : (
                        <p className="text-sm text-gray-500">
                          Payment information unavailable.
                        </p>
                      )}
                    </section>
                  </div>
                </div>

                <div className="border-t border-gray-100 bg-gray-50 p-5">
                  {action ? (
                    <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                      <div>
                        <p className="text-sm font-semibold text-gray-900">
                          Next delivery action
                        </p>
                        <p className="mt-1 text-xs text-gray-500">
                          Update the shipment after completing this delivery
                          stage.
                        </p>
                      </div>

                      <button
                        disabled={isProcessing || processingId !== null}
                        onClick={() =>
                          void updateTracking(delivery.id, action.next)
                        }
                        className="rounded-lg bg-green-600 px-5 py-3 text-sm font-bold text-white transition hover:bg-green-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {isProcessing
                          ? "Updating..."
                          : action.label}
                      </button>
                    </div>
                  ) : (
                    <div>
                      <p className="font-semibold text-gray-900">
                        Awaiting Customer OTP
                      </p>
                      <p className="mt-1 text-sm text-gray-500">
                        The customer must verify receipt using their delivery
                        OTP before this order can be marked as delivered.
                      </p>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}