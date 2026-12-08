 import { redirect } from "next/navigation";
import SellerDashboardShell from "@/components/dashboard/SellerDashboardShell";
import { authorizeSeller } from "@/lib/seller-auth";

export default async function SellerLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await authorizeSeller();

  if (!access.authorized) {
    if (access.response.status === 401) {
      redirect("/login?callbackUrl=%2Fseller");
    }

    // Multiple accessible stores are allowed here because
    // the dashboard contains the store-selection interface.
    if (access.response.status !== 409) {
      redirect("/account");
    }
  }

  return <SellerDashboardShell>{children}</SellerDashboardShell>;
}