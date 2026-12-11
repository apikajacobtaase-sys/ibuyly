
// src/lib/seller-auth.ts
import { db } from "@/lib/db";
import { authOptions } from "@/lib/auth";
import { getServerSession } from "next-auth";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import type { SellerPermission } from "@/lib/permissions";

export const ACTIVE_STORE_COOKIE = "ibuy_active_store_id";

type SellerPermissions = {
  canManageProducts: boolean;
  canManageInventory: boolean;
  canManageOrders: boolean;
  canViewFinances: boolean;
  canManageReviews: boolean;
  canManageSettings: boolean;
};

type SellerAccessResult =
  | {
      authorized: true;
      userId: string;
      sellerId: string;
      storeId: string;
      isOwner: boolean;
      permissions: SellerPermissions;
    }
  | {
      authorized: false;
      response: NextResponse;
    };

type PermissionSet = SellerPermissions;

const OWNER_PERMISSIONS: SellerPermissions = {
  canManageProducts: true,
  canManageInventory: true,
  canManageOrders: true,
  canViewFinances: true,
  canManageReviews: true,
  canManageSettings: true,
};

function hasPermission(
  membership: PermissionSet,
  permission: SellerPermission
): boolean {
  switch (permission) {
    case "manage_products":
      return membership.canManageProducts;
    case "manage_inventory":
      return membership.canManageInventory;
    case "manage_orders":
      return membership.canManageOrders;
    case "view_finances":
      return membership.canViewFinances;
    case "manage_reviews":
      return membership.canManageReviews;
    case "manage_settings":
      return membership.canManageSettings;
    default:
      return false;
  }
}

function denied(error: string, status: number): SellerAccessResult {
  return {
    authorized: false,
    response: NextResponse.json({ error }, { status }),
  };
}

export async function authorizeSeller(
  permission?: SellerPermission,
  requestedSellerId?: string
): Promise<SellerAccessResult> {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;

  if (!userId) {
    return denied("Authentication required", 401);
  }

  const currentUser = await db.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      isActive: true,
      accountStatus: true,
    },
  });

  if (
    !currentUser ||
    !currentUser.isActive ||
    currentUser.accountStatus !== "ACTIVE"
  ) {
    return denied("Your account is inactive or unavailable.", 403);
  }

  // Retrieve every active store the user is authorized to access.
  const eligibleStores = await db.store.findMany({
    where: {
      isActive: true,
      seller: {
        isActive: true,
        verificationStatus: "VERIFIED",
        ...(requestedSellerId ? { id: requestedSellerId } : {}),
      },
      OR: [
        {
          seller: {
            userId,
          },
        },
        {
          memberships: {
            some: {
              userId,
              isActive: true,
            },
          },
        },
      ],
    },
    select: {
      id: true,
      sellerId: true,
      seller: {
        select: {
          userId: true,
        },
      },
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  if (eligibleStores.length === 0) {
    return denied("No approved store access.", 403);
  }

  const cookieStore = await cookies();
  const selectedStoreId = cookieStore.get(ACTIVE_STORE_COOKIE)?.value;

  // Keep the selected store if it is still accessible.
  // Otherwise, recover using the user's eligible stores.
  const selectedStore = selectedStoreId
    ? eligibleStores.find((store) => store.id === selectedStoreId)
    : undefined;

  let store = selectedStore;

  if (!store) {
    if (eligibleStores.length > 1) {
      return {
        authorized: false,
        response: NextResponse.json(
          {
            error: "Please select a store before continuing.",
            code: "STORE_SELECTION_REQUIRED",
          },
          { status: 409 }
        ),
      };
    }

    store = eligibleStores[0];
  }

  const isOwner = store.seller.userId === userId;

  if (isOwner) {
    return {
      authorized: true,
      userId,
      sellerId: store.sellerId,
      storeId: store.id,
      isOwner: true,
      permissions: OWNER_PERMISSIONS,
    };
  }

  const storeMembership = await db.storeMembership.findFirst({
    where: {
      userId,
      storeId: store.id,
      isActive: true,
    },
    select: {
      canManageProducts: true,
      canManageInventory: true,
      canManageOrders: true,
      canViewFinances: true,
      canManageReviews: true,
      canManageSettings: true,
    },
  });

  if (!storeMembership) {
    return denied("No approved access to the selected store.", 403);
  }

  if (permission && !hasPermission(storeMembership, permission)) {
    return denied("Insufficient store permissions.", 403);
  }

  return {
    authorized: true,
    userId,
    sellerId: store.sellerId,
    storeId: store.id,
    isOwner: false,
    permissions: storeMembership,
  };
}

export async function authorizeStoreSelection(
  requestedStoreId: string
): Promise<SellerAccessResult> {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;

  if (!userId) {
    return denied("Authentication required", 401);
  }

  const currentUser = await db.user.findUnique({
    where: { id: userId },
    select: {
      isActive: true,
      accountStatus: true,
    },
  });

  if (
    !currentUser ||
    !currentUser.isActive ||
    currentUser.accountStatus !== "ACTIVE"
  ) {
    return denied("Your account is inactive or unavailable.", 403);
  }

  const store = await db.store.findFirst({
    where: {
      id: requestedStoreId,
      isActive: true,
      seller: {
        isActive: true,
        verificationStatus: "VERIFIED",
      },
      OR: [
        {
          seller: {
            userId,
          },
        },
        {
          memberships: {
            some: {
              userId,
              isActive: true,
            },
          },
        },
      ],
    },
    select: {
      id: true,
      sellerId: true,
      seller: {
        select: {
          userId: true,
        },
      },
    },
  });

  if (!store) {
    return denied("You do not have access to this store.", 403);
  }

  const isOwner = store.seller.userId === userId;

  if (isOwner) {
    return {
      authorized: true,
      userId,
      sellerId: store.sellerId,
      storeId: store.id,
      isOwner: true,
      permissions: OWNER_PERMISSIONS,
    };
  }

  const storeMembership = await db.storeMembership.findFirst({
    where: {
      userId,
      storeId: store.id,
      isActive: true,
    },
    select: {
      canManageProducts: true,
      canManageInventory: true,
      canManageOrders: true,
      canViewFinances: true,
      canManageReviews: true,
      canManageSettings: true,
    },
  });

  if (!storeMembership) {
    return denied("No approved access to the selected store.", 403);
  }

  return {
    authorized: true,
    userId,
    sellerId: store.sellerId,
    storeId: store.id,
    isOwner: false,
    permissions: storeMembership,
  };
}

export async function authorizeSellerOwner() {
  const session = await getServerSession(authOptions);
  const userId = session?.user?.id;

  if (!userId) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      ),
    };
  }

  const user = await db.user.findUnique({
    where: { id: userId },
    select: {
      isActive: true,
      accountStatus: true,
    },
  });

  if (!user || !user.isActive || user.accountStatus !== "ACTIVE") {
    return {
      authorized: false as const,
      response: NextResponse.json(
        { error: "Your account is inactive or unavailable." },
        { status: 403 }
      ),
    };
  }

  const seller = await db.sellerProfile.findFirst({
    where: {
      userId,
      isActive: true,
      verificationStatus: "VERIFIED",
    },
    select: {
      id: true,
    },
  });

  if (!seller) {
    return {
      authorized: false as const,
      response: NextResponse.json(
        { error: "An approved seller profile is required." },
        { status: 403 }
      ),
    };
  }

  return {
    authorized: true as const,
    userId,
    sellerId: seller.id,
    isOwner: true as const,
  };
}