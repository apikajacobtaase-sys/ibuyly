 import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  ClipboardList,
  Truck,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
} from "lucide-react";

export default async function DeliveryDashboardPage() {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    redirect("/login");
  }

  const userId = session.user.id;

  const [pendingCount, activeCount, completedCount, recentAssignments] =
    await Promise.all([
      db.deliveryAssignment.count({
        where: {
          deliveryPersonnelUserId: userId,
          status: "ACTIVE",
          acceptedAt: null,
        },
      }),

      db.deliveryAssignment.count({
        where: {
          deliveryPersonnelUserId: userId,
          status: "ACTIVE",
          acceptedAt: { not: null },
        },
      }),

      db.deliveryAssignment.count({
        where: {
          deliveryPersonnelUserId: userId,
          status: "COMPLETED",
        },
      }),

      db.deliveryAssignment.findMany({
        where: {
          deliveryPersonnelUserId: userId,
          status: { in: ["ACTIVE", "COMPLETED"] },
        },
        include: {
          order: {
            include: {
              payment: true,
              shipment: true,
              items: {
                select: {
                  title: true,
                  quantity: true,
                },
              },
            },
          },
        },
        orderBy: {
          assignedAt: "desc",
        },
        take: 5,
      }),
    ]);

  const stats = [
    {
      label: "Pending Assignments",
      value: pendingCount,
      icon: ClipboardList,
      description: "Awaiting your acceptance",
    },
    {
      label: "Active Deliveries",
      value: activeCount,
      icon: Truck,
      description: "Currently assigned to you",
    },
    {
      label: "Completed Deliveries",
      value: completedCount,
      icon: CheckCircle2,
      description: "Successfully completed",
    },
  ];

  const formatDate = (date: Date) =>
    new Intl.DateTimeFormat("en-GH", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);

  return (
    <div className="min-h-screen bg-white p-4 sm:p-6 lg:p-8">
      {/* Header */}
      <div className="mb-8">
        <div className="flex items-center gap-2 text-sm font-semibold text-green-700">
          <Truck className="h-4 w-4" />
          iBUY DELIVERY
        </div>

        <h1 className="mt-2 text-2xl font-bold text-black sm:text-3xl">
          Delivery Dashboard
        </h1>

        <p className="mt-2 text-sm text-gray-600">
          Manage your assignments and track your delivery activities.
        </p>
      </div>

      {/* Statistics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {stats.map((stat) => {
          const Icon = stat.icon;

          return (
            <div
              key={stat.label}
              className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
            >
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-sm font-medium text-gray-600">
                    {stat.label}
                  </p>

                  <p className="mt-3 text-3xl font-bold text-black">
                    {stat.value}
                  </p>
                </div>

                <div className="rounded-xl bg-green-50 p-3">
                  <Icon className="h-6 w-6 text-green-700" />
                </div>
              </div>

              <p className="mt-3 text-xs text-gray-500">
                {stat.description}
              </p>
            </div>
          );
        })}
      </div>

      {/* Recent Assignments */}
      <section className="mt-10">
        <div className="mb-5 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-bold text-black">
              Recent Assignments
            </h2>

            <p className="mt-1 text-sm text-gray-500">
              Your latest delivery assignments.
            </p>
          </div>

          <Clock className="h-5 w-5 text-green-700" />
        </div>

        {recentAssignments.length === 0 ? (
          <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50 px-5 py-12 text-center">
            <Package className="mx-auto h-10 w-10 text-gray-400" />

            <h3 className="mt-4 font-semibold text-black">
              No assignments yet
            </h3>

            <p className="mt-2 text-sm text-gray-500">
              New delivery assignments will appear here.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            {recentAssignments.map((assignment) => {
              const order = assignment.order;
              const isCompleted = assignment.status === "COMPLETED";
              const isCOD =
                order.payment?.provider === "CASH_ON_DELIVERY";

              const itemCount = order.items.reduce(
                (total, item) => total + item.quantity,
                0
              );

              return (
                <div
                  key={assignment.id}
                  className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm"
                >
                  <div className="flex flex-col justify-between gap-4 sm:flex-row">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-black">
                          Order #{order.id.slice(-8).toUpperCase()}
                        </span>

                        <span
                          className={`rounded-full px-3 py-1 text-xs font-semibold ${
                            isCompleted
                              ? "bg-green-100 text-green-800"
                              : assignment.acceptedAt
                                ? "bg-blue-100 text-blue-800"
                                : "bg-yellow-100 text-yellow-800"
                          }`}
                        >
                          {isCompleted
                            ? "Completed"
                            : assignment.acceptedAt
                              ? "Accepted"
                              : "Awaiting Acceptance"}
                        </span>
                      </div>

                      <p className="mt-2 text-sm font-medium text-gray-800">
                        {order.deliveryRecipient || "Customer"}
                      </p>

                      <div className="mt-2 flex items-start gap-2 text-sm text-gray-500">
                        <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-green-700" />

                        <span>
                          {[
                            order.deliveryLocality,
                            order.deliveryDistrict,
                            order.deliveryRegion,
                          ]
                            .filter(Boolean)
                            .join(", ") || "Address unavailable"}
                        </span>
                      </div>

                      <p className="mt-2 text-xs text-gray-500">
                        Assigned: {formatDate(assignment.assignedAt)}
                      </p>
                    </div>

                    <div className="sm:text-right">
                      <p className="text-lg font-bold text-black">
                        GHS {Number(order.totalAmount).toFixed(2)}
                      </p>

                      <p className="mt-1 text-xs font-medium text-gray-500">
                        {isCOD ? "Cash on Delivery" : "Online Payment"}
                      </p>

                      <p className="mt-2 text-xs text-gray-500">
                        {itemCount} item(s)
                      </p>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}