 // src/lib/permissions.ts
import { db } from "@/lib/db";

export type SellerPermission =
  | "manage_products"
  | "manage_inventory"
  | "manage_orders"
  | "view_finances"
  | "manage_reviews"
  | "manage_settings";

/**
 * Delivery access requires:
 * - An active user account.
 * - DELIVERY_PERSONNEL as a primary or additional role.
 * - An existing delivery profile with ACTIVE status.
 *
 * A role alone never grants delivery access.
 */
export async function checkDeliveryPersonnelPermission(
  userId: string
): Promise<boolean> {
  const personnel = await db.user.findFirst({
    where: {
      id: userId,
      isActive: true,
      accountStatus: "ACTIVE",
      OR: [
        {
          role: "DELIVERY_PERSONNEL",
        },
        {
          additionalRoles: {
            has: "DELIVERY_PERSONNEL",
          },
        },
      ],
      deliveryPersonnelProfile: {
        is: {
          status: "ACTIVE",
        },
      },
    },
    select: {
      id: true,
    },
  });

  return personnel !== null;
}

export function isAdmin(role: string): boolean {
  return role === "ADMIN" || role === "SUPER_ADMIN";
}

export function isSuperAdmin(role: string): boolean {
  return role === "SUPER_ADMIN";
}