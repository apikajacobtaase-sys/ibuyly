 "use client";

import { useCallback, useEffect, useState } from "react";
import {
  ClipboardList,
  MapPin,
  Phone,
  Package,
  CheckCircle2,
  Clock,
  Truck,
  RefreshCw,
  X,
} from "lucide-react";

type Assignment = {
  id: string;
  status: "ACTIVE" | "COMPLETED";
  assignedAt: string;
  acceptedAt: string | null;
  completedAt: string | null;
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
    payment: {
      provider: string;
      status: string;
      paymentMethod: string | null;
      amount: number | string;
      currency: string;
    } | null;
    shipment: {
      status: string;
      estimatedDelivery: string | null;
      actualDelivery: string | null;
    } | null;
    items: {
      id: string;
      title: string;
      quantity: number;
      status: string;
    }[];
  };
};

export default function MyAssignmentsPage() {
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState("");
  const [error, setError] = useState("");

  const loadAssignments = useCallback(async () => {
    try {
      setError("");

      const response = await fetch(
        "/api/delivery-personnel/assignments",
        { cache: "no-store" }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to load assignments.");
      }

      setAssignments(data.assignments);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAssignments();
  }, [loadAssignments]);

  async function handleAccept(id: string) {
    if (!window.confirm("Accept this delivery assignment?")) return;

    try {
      setProcessingId(id);

      const response = await fetch(
        `/api/delivery-personnel/assignments/${id}`,
        { method: "PATCH" }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to accept assignment.");
      }

      await loadAssignments();
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setProcessingId(null);
    }
  }

  async function handleReject() {
    if (!rejectingId) return;

    if (rejectionReason.trim().length < 3) {
      window.alert("Please provide a reason of at least 3 characters.");
      return;
    }

    try {
      setProcessingId(rejectingId);

      const response = await fetch(
        `/api/delivery-personnel/assignments/${rejectingId}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ reason: rejectionReason.trim() }),
        }
      );

      const data = await response.json();

      if (!response.ok || !data.success) {
        throw new Error(data.message || "Unable to reject assignment.");
      }

      setRejectingId(null);
      setRejectionReason("");
      await loadAssignments();
    } catch (err) {
      window.alert(
        err instanceof Error ? err.message : "Something went wrong."
      );
    } finally {
      setProcessingId(null);
    }
  }

  const pending = assignments.filter(
    (item) => item.status === "ACTIVE" && !item.acceptedAt
  );

  const accepted = assignments.filter(
    (item) => item.status === "ACTIVE" && item.acceptedAt
  );

  const completed = assignments.filter(
    (item) => item.status === "COMPLETED"
  );

  function formatDate(value: string) {
    return new Intl.DateTimeFormat("en-GH", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(value));
  }

  function AssignmentCard({ assignment }: { assignment: Assignment }) {
    const order = assignment.order;
    const isPending = !assignment.acceptedAt &&
      assignment.status === "ACTIVE";
    const isCompleted = assignment.status === "COMPLETED";
    const isCOD = order.payment?.provider === "CASH_ON_DELIVERY";

    const address = [
      order.deliveryStreet,
      order.deliveryLocality,
      order.deliveryDistrict,
      order.deliveryRegion,
    ].filter(Boolean).join(", ");

    return (
      <article className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium uppercase tracking-wide text-gray-500">
              Order reference
            </p>
            <h3 className="mt-1 font-bold text-black">
              #{order.id.slice(-8).toUpperCase()}
            </h3>
          </div>

          <span className={`rounded-full px-3 py-1 text-xs font-semibold ${
            isCompleted
              ? "bg-green-100 text-green-800"
              : isPending
                ? "bg-yellow-100 text-yellow-800"
                : "bg-blue-100 text-blue-800"
          }`}>
            {isCompleted ? "Completed" : isPending ? "Pending acceptance" : "Accepted"}
          </span>
        </div>

        <div className="my-4 border-t border-gray-100" />

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <p className="text-xs font-semibold uppercase text-gray-500">
              Customer
            </p>

            <p className="mt-2 font-semibold text-black">
              {order.deliveryRecipient || "Customer"}
            </p>

            {order.deliveryPhone && (
              <a
                href={`tel:${order.deliveryPhone}`}
                className="mt-2 flex items-center gap-2 text-sm text-green-700 hover:underline"
              >
                <Phone className="h-4 w-4" />
                {order.deliveryPhone}
              </a>
            )}
          </div>

          <div>
            <p className="text-xs font-semibold uppercase text-gray-500">
              Delivery destination
            </p>

            <p className="mt-2 flex items-start gap-2 text-sm text-gray-700">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-green-700" />
              {address || "Address unavailable"}
            </p>

            {order.deliveryLandmark && (
              <p className="mt-2 text-xs text-gray-500">
                Landmark: {order.deliveryLandmark}
              </p>
            )}
          </div>
        </div>

        <div className="mt-5 rounded-lg bg-gray-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs text-gray-500">Order total</p>
              <p className="mt-1 text-xl font-bold text-black">
                GHS {Number(order.totalAmount).toFixed(2)}
              </p>
            </div>

            <div className="text-right">
              <p className="text-xs text-gray-500">Payment method</p>
              <p className="mt-1 text-sm font-semibold text-black">
                {isCOD ? "Cash on Delivery" : "Online Payment"}
              </p>
            </div>
          </div>
        </div>

        <div className="mt-4">
          <p className="mb-2 flex items-center gap-2 text-sm font-semibold text-black">
            <Package className="h-4 w-4 text-green-700" />
            Order items ({order.items.length} products)
          </p>

          <div className="space-y-1">
            {order.items.map((item) => (
              <div key={item.id} className="flex justify-between text-sm text-gray-600">
                <span>{item.title}</span>
                <span>× {item.quantity}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-4 text-xs text-gray-500">
          Assigned: {formatDate(assignment.assignedAt)}
        </div>

        {assignment.acceptedAt && (
          <div className="mt-1 text-xs text-gray-500">
            Accepted: {formatDate(assignment.acceptedAt)}
          </div>
        )}

        {isPending && (
          <div className="mt-5 flex flex-col gap-3 sm:flex-row">
            <button
              onClick={() => handleAccept(assignment.id)}
              disabled={processingId === assignment.id}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-green-600 px-4 py-3 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {processingId === assignment.id ? "Processing..." : "Accept Assignment"}
            </button>

            <button
              onClick={() => {
                setRejectingId(assignment.id);
                setRejectionReason("");
              }}
              disabled={processingId === assignment.id}
              className="flex items-center justify-center gap-2 rounded-lg border border-red-200 px-4 py-3 text-sm font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
            >
              <X className="h-4 w-4" />
              Reject
            </button>
          </div>
        )}

        {isCompleted && (
          <div className="mt-5 flex items-center gap-2 text-sm font-semibold text-green-700">
            <CheckCircle2 className="h-4 w-4" />
            Delivery completed
          </div>
        )}
      </article>
    );
  }

  function Section({
    title,
    description,
    icon: Icon,
    items,
    emptyMessage,
  }: {
    title: string;
    description: string;
    icon: typeof ClipboardList;
    items: Assignment[];
    emptyMessage: string;
  }) {
    return (
      <section className="mt-9">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-black">
              <Icon className="h-5 w-5 text-green-700" />
              {title}
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                {items.length}
              </span>
            </h2>
            <p className="mt-1 text-sm text-gray-500">{description}</p>
          </div>
        </div>

        {items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 p-8 text-center text-sm text-gray-500">
            {emptyMessage}
          </div>
        ) : (
          <div className="grid gap-4 xl:grid-cols-2">
            {items.map((assignment) => (
              <AssignmentCard key={assignment.id} assignment={assignment} />
            ))}
          </div>
        )}
      </section>
    );
  }

  return (
    <div className="min-h-screen bg-white p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-sm font-semibold text-green-700">
            <Truck className="h-4 w-4" />
            iBUY DELIVERY
          </div>

          <h1 className="mt-2 text-2xl font-bold text-black sm:text-3xl">
            My Assignments
          </h1>

          <p className="mt-2 text-sm text-gray-500">
            Review and manage your delivery assignments.
          </p>
        </div>

        <button
          onClick={() => {
            setLoading(true);
            void loadAssignments();
          }}
          className="flex items-center gap-2 rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <RefreshCw className="h-4 w-4" />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mt-6 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="py-20 text-center text-sm text-gray-500">
          Loading your assignments...
        </div>
      ) : (
        <>
          <div className="mt-7 grid grid-cols-1 gap-3 sm:grid-cols-3">
            {[
              { label: "Pending", value: pending.length, icon: Clock },
              { label: "Accepted", value: accepted.length, icon: Truck },
              { label: "Completed", value: completed.length, icon: CheckCircle2 },
            ].map((stat) => {
              const Icon = stat.icon;

              return (
                <div key={stat.label} className="rounded-xl border border-gray-200 p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm text-gray-500">{stat.label}</p>
                    <Icon className="h-5 w-5 text-green-700" />
                  </div>
                  <p className="mt-2 text-2xl font-bold text-black">{stat.value}</p>
                </div>
              );
            })}
          </div>

          <Section
            title="Awaiting Acceptance"
            description="Review these assignments and decide whether to accept them."
            icon={Clock}
            items={pending}
            emptyMessage="You have no pending assignments."
          />

          <Section
            title="Accepted Assignments"
            description="Orders you have accepted and are responsible for delivering."
            icon={Truck}
            items={accepted}
            emptyMessage="You have no accepted assignments."
          />

          <Section
            title="Delivery History"
            description="Your successfully completed deliveries."
            icon={CheckCircle2}
            items={completed}
            emptyMessage="Your completed deliveries will appear here."
          />
        </>
      )}

      {rejectingId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h2 className="text-lg font-bold text-black">
              Reject Assignment
            </h2>

            <p className="mt-2 text-sm text-gray-500">
              Please explain why you cannot take this delivery. An administrator
              can use this reason when arranging another delivery person.
            </p>

            <textarea
              value={rejectionReason}
              onChange={(event) => setRejectionReason(event.target.value)}
              maxLength={500}
              rows={4}
              placeholder="Enter your reason..."
              className="mt-4 w-full rounded-lg border border-gray-300 p-3 text-sm outline-none focus:border-green-600"
            />

            <p className="mt-1 text-right text-xs text-gray-400">
              {rejectionReason.length}/500
            </p>

            <div className="mt-5 flex justify-end gap-3">
              <button
                onClick={() => setRejectingId(null)}
                disabled={processingId === rejectingId}
                className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-700"
              >
                Cancel
              </button>

              <button
                onClick={handleReject}
                disabled={processingId === rejectingId}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {processingId === rejectingId ? "Rejecting..." : "Confirm Rejection"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}