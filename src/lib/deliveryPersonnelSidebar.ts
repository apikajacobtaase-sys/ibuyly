 import type { SidebarItem } from "@/components/dashboard/Sidebar";

export const deliveryPersonnelSidebarItems: SidebarItem[] = [
  {
    label: "Dashboard",
    href: "/delivery-personnel/dashboard",
    iconName: "LayoutDashboard",
  },
  {
    label: "My Assignments",
    href: "/delivery-personnel/assignments",
    iconName: "ClipboardList",
  },
  {
    label: "Active Deliveries",
    href: "/delivery-personnel/active",
    iconName: "Truck",
  },
  {
    label: "Delivery History",
    href: "/delivery-personnel/history",
    iconName: "History",
  },
  {
    label: "My Profile",
    href: "/delivery-personnel/profile",
    iconName: "UserRound",
  },
];