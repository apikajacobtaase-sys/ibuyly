 import { getServerSession } from "next-auth";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { checkDeliveryPersonnelPermission } from "@/lib/permissions";
import DashboardShell from "@/components/dashboard/DashboardShell";
import { deliveryPersonnelSidebarItems } from "@/lib/deliveryPersonnelSidebar";

export default async function DeliveryPersonnelLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    redirect("/login?callbackUrl=%2Fdelivery-personnel%2Fdashboard");
  }

  const hasAccess = await checkDeliveryPersonnelPermission(session.user.id);

  if (!hasAccess) {
    redirect("/account");
  }

  return (
    <DashboardShell
      sidebarItems={deliveryPersonnelSidebarItems}
      title="Delivery Dashboard"
      logo="D"
      accentColor="bg-green-600"
    >
      <div className="min-w-0">{children}</div>
    </DashboardShell>
  );
}