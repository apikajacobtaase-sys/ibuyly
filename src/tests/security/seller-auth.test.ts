
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  cookies: vi.fn(),
  userFindUnique: vi.fn(),
  storeFindFirst: vi.fn(),
  storeFindMany: vi.fn(),
  membershipFindFirst: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: mocks.userFindUnique,
    },
    store: {
      findFirst: mocks.storeFindFirst,
      findMany: mocks.storeFindMany,
    },
    storeMembership: {
      findFirst: mocks.membershipFindFirst,
    },
  },
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("next/headers", () => ({
  cookies: mocks.cookies,
}));

import {
  authorizeSeller,
  authorizeStoreSelection,
} from "@/lib/seller-auth";

const userId = "staff-user-1";
const sellerId = "seller-1";
const storeId = "store-1";

const activeUser = {
  id: userId,
  isActive: true,
  accountStatus: "ACTIVE",
};

const store = {
  id: storeId,
  sellerId,
  seller: {
    userId: "store-owner-1",
  },
};

const fullPermissions = {
  canManageProducts: true,
  canManageInventory: true,
  canManageOrders: true,
  canViewFinances: true,
  canManageReviews: true,
  canManageSettings: true,
};

const staffPermissions = {
  canManageProducts: true,
  canManageInventory: false,
  canManageOrders: true,
  canViewFinances: false,
  canManageReviews: false,
  canManageSettings: false,
};

describe("Seller authorization security", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: { id: userId },
    });

    mocks.userFindUnique.mockResolvedValue(activeUser);

    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue({
        value: storeId,
      }),
    });

    mocks.storeFindFirst.mockResolvedValue(store);

    mocks.storeFindMany.mockResolvedValue([store]);

    mocks.membershipFindFirst.mockResolvedValue(staffPermissions);
  });

  it("rejects unauthenticated users", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(401);
    }

    expect(mocks.userFindUnique).not.toHaveBeenCalled();
  });

  it("rejects inactive users", async () => {
    mocks.userFindUnique.mockResolvedValue({
      ...activeUser,
      isActive: false,
    });

    const result = await authorizeSeller();

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }

    expect(mocks.storeFindMany).not.toHaveBeenCalled();
  });

  it("rejects users whose account status is not ACTIVE", async () => {
    mocks.userFindUnique.mockResolvedValue({
      ...activeUser,
      accountStatus: "SUSPENDED",
    });

    const result = await authorizeSeller();

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }
  });

  it("grants store owners all permissions", async () => {
    mocks.storeFindMany.mockResolvedValue([
      {
        ...store,
        seller: {
          userId,
        },
      },
    ]);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(true);

    if (result.authorized) {
      expect(result.isOwner).toBe(true);
      expect(result.permissions).toEqual(fullPermissions);
      expect(result.storeId).toBe(storeId);
    }

    expect(mocks.membershipFindFirst).not.toHaveBeenCalled();
  });

  it("authorizes staff using their exact active store membership", async () => {
    const result = await authorizeSeller("manage_products");

    expect(result.authorized).toBe(true);

    expect(mocks.membershipFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          storeId,
          isActive: true,
        },
      })
    );

    if (result.authorized) {
      expect(result.isOwner).toBe(false);
      expect(result.storeId).toBe(storeId);
      expect(result.permissions).toEqual(staffPermissions);
    }
  });

  it("rejects staff without an active store membership", async () => {
    mocks.membershipFindFirst.mockResolvedValue(null);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }

    expect(mocks.membershipFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          storeId,
          isActive: true,
        },
      })
    );
  });

  it("rejects staff who lack the requested permission", async () => {
    const result = await authorizeSeller("manage_settings");

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }
  });

  it("recovers access when the selected store cookie is stale", async () => {
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue({
        value: "stale-store-id",
      }),
    });

    mocks.storeFindMany.mockResolvedValue([store]);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(true);

    if (result.authorized) {
      expect(result.storeId).toBe(storeId);
      expect(result.isOwner).toBe(false);
    }

    expect(mocks.membershipFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          storeId,
          isActive: true,
        },
      })
    );
  });

  it("rejects users with no eligible stores", async () => {
    mocks.storeFindMany.mockResolvedValue([]);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }

    expect(mocks.membershipFindFirst).not.toHaveBeenCalled();
  });

  it("filters eligible stores by requested seller ID before selection", async () => {
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
    });

    await authorizeSeller(undefined, sellerId);

    expect(mocks.storeFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          seller: expect.objectContaining({
            id: sellerId,
            isActive: true,
            verificationStatus: "VERIFIED",
          }),
        }),
      })
    );
  });

  it("requires store selection when multiple stores are available", async () => {
    mocks.cookies.mockResolvedValue({
      get: vi.fn().mockReturnValue(undefined),
    });

    mocks.storeFindMany.mockResolvedValue([
      store,
      {
        ...store,
        id: "store-2",
      },
    ]);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(409);

      const body = await result.response.json();

      expect(body.code).toBe("STORE_SELECTION_REQUIRED");
    }
  });

  it("uses the selected store when multiple stores are available", async () => {
    const secondStore = {
      ...store,
      id: "store-2",
    };

    mocks.storeFindMany.mockResolvedValue([
      store,
      secondStore,
    ]);

    const result = await authorizeSeller();

    expect(result.authorized).toBe(true);

    if (result.authorized) {
      expect(result.storeId).toBe(storeId);
    }
  });
});

describe("Store selection authorization", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: { id: userId },
    });

    mocks.userFindUnique.mockResolvedValue(activeUser);

    mocks.storeFindFirst.mockResolvedValue(store);

    mocks.membershipFindFirst.mockResolvedValue(staffPermissions);
  });

  it("authorizes staff with an active membership in the requested store", async () => {
    const result = await authorizeStoreSelection(storeId);

    expect(result.authorized).toBe(true);

    expect(mocks.storeFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: storeId,
        }),
      })
    );

    expect(mocks.membershipFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId,
          storeId,
          isActive: true,
        },
      })
    );
  });

  it("rejects staff without membership in the requested store", async () => {
    mocks.storeFindFirst.mockResolvedValue(null);

    const result = await authorizeStoreSelection(storeId);

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }

    expect(mocks.membershipFindFirst).not.toHaveBeenCalled();
  });

  it("rejects staff whose membership is inactive or unavailable", async () => {
    mocks.membershipFindFirst.mockResolvedValue(null);

    const result = await authorizeStoreSelection(storeId);

    expect(result.authorized).toBe(false);

    if (!result.authorized) {
      expect(result.response.status).toBe(403);
    }
  });

  it("grants owners access to their own store", async () => {
    mocks.storeFindFirst.mockResolvedValue({
      ...store,
      seller: {
        userId,
      },
    });

    const result = await authorizeStoreSelection(storeId);

    expect(result.authorized).toBe(true);

    if (result.authorized) {
      expect(result.isOwner).toBe(true);
      expect(result.permissions).toEqual(fullPermissions);
    }

    expect(mocks.membershipFindFirst).not.toHaveBeenCalled();
  });
});