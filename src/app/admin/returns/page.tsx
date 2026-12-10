"use client";

import { useCallback, useEffect, useState } from "react";
import { useSession } from "next-auth/react";
import {
  RefreshCw,
  PackageCheck,
  CheckCircle,
  XCircle,
  Truck,
  Wallet,
  AlertTriangle,
  RotateCw,
  Clock,
} from "lucide-react";

interface ReturnRequest {
  id: string;
  orderId: string;
  orderItemId: string;
  reason: string;
  quantity: number;
  status: string;
  reviewNote?: string | null;
  refundAmount?: number | string | null;
  createdAt: string;
  refundOperationId?: string | null;
  reviewedAt?: string | null;
  receivedAt?: string | null;
  order: {
    totalAmount: number | string;
    user: {
      firstName?: string | null;
      lastName?: string | null;
      email: string;
      phone?: string | null;
    };
  };
  orderItem: {
    title: string;
    quantity: number;
    price: number | string;
    status: string;
  };
  refundOperation?: {
    id: string;
    status: string;
    amount: number | string;
  } | null;
}

const statuses = [
  "ALL",
  "REQUESTED",
  "APPROVED",
  "REJECTED",
  "RECEIVED",
  "REFUNDED",
];

type ReturnAction =
  | "APPROVE"
  | "REJECT"
  | "RECEIVE"
  | "REFUND"
  | "RECONCILE";

export default function AdminReturnsPage() {
  const { data: session, status: sessionStatus } = useSession();

  const [returns, setReturns] = useState<ReturnRequest[]>([]);
  const [filter, setFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const fetchReturns = useCallback(async () => {
    setLoading(true);

    try {
      const query = filter === "ALL" ? "" : `?status=${filter}`;

      const res = await fetch(`/api/admin/returns${query}`, {
        cache: "no-store",
      });

      const data = await res.json();

      if (res.ok) {
        setReturns(data.returns || []);
      } else {
        alert(data.error || "Unable to load returns.");
      }
    } catch {
      alert("Unable to load return requests.");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    if (session?.user?.role === "SUPER_ADMIN") {
      fetchReturns();
    }
  }, [session, fetchReturns]);

  const performAction = async (
    item: ReturnRequest,
    action: ReturnAction
  ) => {
    const labels: Record<ReturnAction, string> = {
      APPROVE: "approve this return",
      REJECT: "reject this return",
      RECEIVE: "confirm that this item has physically been received",
      REFUND: "initiate a refund for this return",
      RECONCILE: "reconcile this refund with Paystack",
    };

    if (!window.confirm(`Are you sure you want to ${labels[action]}?`)) {
      return;
    }

    const reviewNote =
      action === "APPROVE" ||
      action === "REJECT" ||
      action === "RECEIVE"
        ? window.prompt("Review note (optional):") || ""
        : "";

    setBusyId(item.id);

    try {
      let url: string;
      let method: string;
      let requestBody: string | undefined;

      if (action === "REFUND") {
        url = `/api/admin/returns/${item.id}/refund`;
        method = "POST";
      } else if (action === "RECONCILE") {
        if (!item.refundOperation?.id) {
          alert("Refund operation not found.");
          return;
        }

        url = `/api/admin/refunds/${item.refundOperation.id}/reconcile`;
        method = "POST";
      } else {
        url = `/api/admin/returns/${item.id}`;
        method = "PATCH";
        requestBody = JSON.stringify({ action, reviewNote });
      }

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(requestBody ? { body: requestBody } : {}),
      });

      const data = await res.json();

      if (!res.ok) {
        alert(data.error || data.message || "Action failed.");
      } else {
        alert(data.message || "Action completed.");
      }

      await fetchReturns();
    } catch {
      alert("Unable to complete the action.");
      await fetchReturns();
    } finally {
      setBusyId(null);
    }
  };

  if (sessionStatus === "loading") {
    return <div className="p-8 text-center">Loading...</div>;
  }

  if (session?.user?.role !== "SUPER_ADMIN") {
    return (
      <div className="p-8 text-center text-red-600">
        Access denied. Super Admin only.
      </div>
    );
  }

  const formatMoney = (value: number | string) =>
    `GH₵ ${Number(value).toFixed(2)}`;

  const customerName = (item: ReturnRequest) =>
    `${item.order.user.firstName || ""} ${item.order.user.lastName || ""}`.trim() ||
    item.order.user.email;

  const statusStyle: Record<string, string> = {
    REQUESTED: "bg-amber-100 text-amber-800",
    APPROVED: "bg-blue-100 text-blue-800",
    REJECTED: "bg-red-100 text-red-800",
    RECEIVED: "bg-purple-100 text-purple-800",
    REFUNDED: "bg-green-100 text-green-800",
  };

  const refundStatusStyle: Record<string, string> = {
    PENDING: "bg-amber-100 text-amber-800",
    PROCESSING: "bg-blue-100 text-blue-800",
    SUCCEEDED: "bg-green-100 text-green-800",
    FAILED: "bg-red-100 text-red-800",
    REQUIRES_RECONCILIATION: "bg-orange-100 text-orange-800",
  };

  const isReconciliationRequired = (status: string) =>
    status === "PROCESSING" ||
    status === "REQUIRES_RECONCILIATION";

  return (
    <div className="space-y-6 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-gray-900">
            Returns Management
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Review returned items, manage refunds and reconcile Paystack
            transactions.
          </p>
        </div>

        <button
          onClick={fetchReturns}
          disabled={loading}
          className="flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium hover:bg-gray-50 disabled:opacity-50"
        >
          <RefreshCw size={16} />
          Refresh
        </button>
      </div>

      <div className="flex gap-2 overflow-x-auto pb-2">
        {statuses.map((status) => (
          <button
            key={status}
            onClick={() => setFilter(status)}
            className={`whitespace-nowrap rounded-full px-4 py-2 text-sm font-medium ${
              filter === status
                ? "bg-indigo-600 text-white"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
            }`}
          >
            {status === "ALL" ? "All Returns" : status}
          </button>
        ))}
      </div>

      <div className="rounded-xl border bg-white">
        {loading ? (
          <div className="p-10 text-center text-gray-500">
            Loading return requests...
          </div>
        ) : returns.length === 0 ? (
          <div className="p-10 text-center">
            <PackageCheck className="mx-auto mb-3 text-gray-400" size={36} />
            <p className="font-medium text-gray-700">
              No return requests found
            </p>
            <p className="mt-1 text-sm text-gray-500">
              Requests matching this filter will appear here.
            </p>
          </div>
        ) : (
          <div className="divide-y">
            {returns.map((item) => {
              const refund = item.refundOperation;
              const refundStatus = refund?.status;
              const isBusy = busyId === item.id;

              return (
                <div key={item.id} className="space-y-4 p-4 sm:p-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <p className="font-semibold text-gray-900">
                        {item.orderItem.title}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        Return ID: {item.id}
                      </p>
                      <p className="text-xs text-gray-500">
                        Order: {item.orderId}
                      </p>
                    </div>

                    <span
                      className={`rounded-full px-3 py-1 text-xs font-semibold ${
                        statusStyle[item.status] ||
                        "bg-gray-100 text-gray-700"
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <p className="text-gray-500">Customer</p>
                      <p className="font-medium">{customerName(item)}</p>
                      <p className="text-xs text-gray-500">
                        {item.order.user.phone || item.order.user.email}
                      </p>
                    </div>

                    <div>
                      <p className="text-gray-500">Return reason</p>
                      <p className="font-medium">
                        {item.reason.replaceAll("_", " ")}
                      </p>
                    </div>

                    <div>
                      <p className="text-gray-500">Quantity</p>
                      <p className="font-medium">
                        {item.quantity} of {item.orderItem.quantity}
                      </p>
                    </div>

                    <div>
                      <p className="text-gray-500">Item price</p>
                      <p className="font-medium">
                        {formatMoney(item.orderItem.price)}
                      </p>
                    </div>
                  </div>

                  {item.reviewNote && (
                    <div className="rounded-lg bg-gray-50 p-3 text-sm">
                      <span className="font-medium">Review note: </span>
                      {item.reviewNote}
                    </div>
                  )}

                  {refund && (
                    <div className="rounded-lg border bg-gray-50 p-3 text-sm">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="font-medium text-gray-800">
                          Refund operation
                        </p>

                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            refundStatusStyle[refund.status] ||
                            "bg-gray-200 text-gray-700"
                          }`}
                        >
                          {refund.status.replaceAll("_", " ")}
                        </span>
                      </div>

                      <p className="mt-2 font-semibold">
                        {formatMoney(refund.amount)}
                      </p>

                      {refund.status === "SUCCEEDED" && (
                        <p className="mt-2 flex items-center gap-2 text-green-700">
                          <CheckCircle size={15} />
                          Refund successfully completed.
                        </p>
                      )}

                      {refund.status === "FAILED" && (
                        <p className="mt-2 flex items-center gap-2 text-red-700">
                          <XCircle size={15} />
                          Refund failed. Manual review is required before
                          another refund can be initiated.
                        </p>
                      )}

                      {isReconciliationRequired(refund.status) && (
                        <p className="mt-2 flex items-center gap-2 text-orange-700">
                          <AlertTriangle size={15} />
                          Refund requires verification with Paystack.
                        </p>
                      )}

                      {refund.status === "PENDING" && (
                        <p className="mt-2 flex items-center gap-2 text-amber-700">
                          <Clock size={15} />
                          Refund submission is pending.
                        </p>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 border-t pt-3">
                    {item.status === "REQUESTED" && (
                      <>
                        <button
                          disabled={isBusy}
                          onClick={() => performAction(item, "APPROVE")}
                          className="flex items-center gap-2 rounded-lg bg-green-600 px-3 py-2 text-sm text-white disabled:opacity-50"
                        >
                          <CheckCircle size={15} />
                          Approve
                        </button>

                        <button
                          disabled={isBusy}
                          onClick={() => performAction(item, "REJECT")}
                          className="flex items-center gap-2 rounded-lg bg-red-600 px-3 py-2 text-sm text-white disabled:opacity-50"
                        >
                          <XCircle size={15} />
                          Reject
                        </button>
                      </>
                    )}

                    {item.status === "APPROVED" && (
                      <button
                        disabled={isBusy}
                        onClick={() => performAction(item, "RECEIVE")}
                        className="flex items-center gap-2 rounded-lg bg-purple-600 px-3 py-2 text-sm text-white disabled:opacity-50"
                      >
                        <Truck size={15} />
                        Confirm Received
                      </button>
                    )}

                    {item.status === "RECEIVED" && !refund && (
                      <button
                        disabled={isBusy}
                        onClick={() => performAction(item, "REFUND")}
                        className="flex items-center gap-2 rounded-lg bg-indigo-600 px-3 py-2 text-sm text-white disabled:opacity-50"
                      >
                        <Wallet size={15} />
                        Initiate Refund
                      </button>
                    )}

                    {refundStatus &&
                      isReconciliationRequired(refundStatus) && (
                        <button
                          disabled={isBusy}
                          onClick={() => performAction(item, "RECONCILE")}
                          className="flex items-center gap-2 rounded-lg bg-orange-600 px-3 py-2 text-sm text-white disabled:opacity-50"
                        >
                          <RotateCw
                            size={15}
                            className={isBusy ? "animate-spin" : ""}
                          />
                          {isBusy ? "Reconciling..." : "Reconcile Refund"}
                        </button>
                      )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}