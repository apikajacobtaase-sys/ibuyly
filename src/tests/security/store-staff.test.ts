 import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  authorizeSeller: vi.fn(),

  findMany: vi.fn(),
  findUnique: vi.fn(),
  findFirst: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),

  userFindUnique: vi.fn(),

  transaction: vi.fn(),

  transactionCreate: vi.fn(),
  transactionUpdate: vi.fn(),
  auditCreate: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  db: {
    storeMembership: {
      findMany: mocks.findMany,
      findUnique: mocks.findUnique,
      findFirst: mocks.findFirst,
      create: mocks.create,
      update: mocks.update,
    },
    user: {
      findUnique: mocks.userFindUnique,
    },
    auditLog: {
      create: mocks.auditCreate,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/seller-auth", () => ({
  authorizeSeller: mocks.authorizeSeller,
}));

import { GET, POST } from "@/app/api/seller/staff/route";
import { PATCH } from "@/app/api/seller/staff/[id]/route";

const ownerAccess = {
  authorized: true,
  userId: "owner-1",
  sellerId: "seller-1",
  storeId: "store-1",
  isOwner: true,
  permissions: {
    canManageProducts: true,
    canManageInventory: true,
    canManageOrders: true,
    canViewFinances: true,
    canManageReviews: true,
    canManageSettings: true,
  },
};

const staffPermissions = {
  canManageProducts: true,
  canManageInventory: false,
  canManageOrders: true,
  canViewFinances: false,
  canManageReviews: false,
  canManageSettings: false,
};

function createRequest(
  url: string,
  method: string,
  body?: unknown
) {
  return new Request(url, {
    method,
    headers: {
      "Content-Type": "application/json",
    },
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {}),
  });
}

describe("Store Staff Management Security", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authorizeSeller.mockResolvedValue(ownerAccess);

    mocks.findMany.mockResolvedValue([]);
    mocks.findUnique.mockResolvedValue(null);
    mocks.findFirst.mockResolvedValue(null);

    mocks.userFindUnique.mockResolvedValue({
      id: "staff-1",
      email: "staff@example.com",
      isActive: true,
      accountStatus: "ACTIVE",
    });

    mocks.transaction.mockImplementation(
      async (callback: (tx: any) => Promise<any>) =>
        callback({
          storeMembership: {
            create: mocks.transactionCreate,
            update: mocks.transactionUpdate,
          },
          auditLog: {
            create: mocks.auditCreate,
          },
        })
    );

    mocks.transactionCreate.mockResolvedValue({
      id: "membership-1",
      userId: "staff-1",
      storeId: "store-1",
      role: "STAFF",
      ...staffPermissions,
      isActive: true,
      createdAt: new Date(),
    });

    mocks.transactionUpdate.mockResolvedValue({
      id: "membership-1",
      userId: "staff-1",
      storeId: "store-1",
      role: "STAFF",
      ...staffPermissions,
      isActive: false,
    });
  });

  // ==========================================
  // GET TESTS
  // ==========================================

  describe("GET /api/seller/staff", () => {
    it("should return staff belonging to the selected store", async () => {
      mocks.findMany.mockResolvedValue([
        {
          id: "membership-1",
          userId: "staff-1",
          user: {
            id: "staff-1",
            email: "staff@example.com",
            firstName: "John",
            lastName: "Doe",
          },
          role: "STAFF",
          ...staffPermissions,
          isActive: true,
          createdAt: new Date(),
        },
      ]);

      const response = await GET();
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.storeId).toBe("store-1");
      expect(data.staff).toHaveLength(1);

      expect(mocks.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            storeId: "store-1",
          },
        })
      );
    });

    it("should reject unauthorized users", async () => {
      mocks.authorizeSeller.mockResolvedValue({
        authorized: false,
        response: new Response(
          JSON.stringify({ error: "Forbidden" }),
          { status: 403 }
        ),
      });

      const response = await GET();

      expect(response.status).toBe(403);
      expect(mocks.findMany).not.toHaveBeenCalled();
    });

    it("should reject non-owner staff management access", async () => {
      mocks.authorizeSeller.mockResolvedValue({
        ...ownerAccess,
        isOwner: false,
      });

      const response = await GET();

      expect(response.status).toBe(403);
      expect(mocks.findMany).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // POST TESTS
  // ==========================================

  describe("POST /api/seller/staff", () => {
    it("should successfully add an active user as staff", async () => {
      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        {
          email: "staff@example.com",
          permissions: staffPermissions,
        }
      );

      const response = await POST(request);
      const data = await response.json();

      expect(response.status).toBe(201);
      expect(data.success).toBe(true);
      expect(data.membership.userId).toBe("staff-1");
      expect(data.membership.storeId).toBe("store-1");

      expect(mocks.transactionCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "staff-1",
            storeId: "store-1",
            role: "STAFF",
            isActive: true,
            invitedBy: "owner-1",
            ...staffPermissions,
          }),
        })
      );

      expect(mocks.auditCreate).toHaveBeenCalled();
    });

    it("should reject unauthorized users", async () => {
      mocks.authorizeSeller.mockResolvedValue({
        authorized: false,
        response: new Response(
          JSON.stringify({ error: "Forbidden" }),
          { status: 403 }
        ),
      });

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "staff@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(403);
      expect(mocks.userFindUnique).not.toHaveBeenCalled();
    });

    it("should reject non-owner users", async () => {
      mocks.authorizeSeller.mockResolvedValue({
        ...ownerAccess,
        isOwner: false,
      });

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "staff@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(403);
      expect(mocks.userFindUnique).not.toHaveBeenCalled();
    });

    it("should reject users who do not exist", async () => {
      mocks.userFindUnique.mockResolvedValue(null);

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "unknown@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(404);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("should reject inactive user accounts", async () => {
      mocks.userFindUnique.mockResolvedValue({
        id: "staff-1",
        email: "staff@example.com",
        isActive: false,
        accountStatus: "ACTIVE",
      });

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "staff@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("should reject accounts that are not ACTIVE", async () => {
      mocks.userFindUnique.mockResolvedValue({
        id: "staff-1",
        email: "staff@example.com",
        isActive: true,
        accountStatus: "SUSPENDED",
      });

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "staff@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("should prevent owners from adding themselves", async () => {
      mocks.userFindUnique.mockResolvedValue({
        id: "owner-1",
        email: "owner@example.com",
        isActive: true,
        accountStatus: "ACTIVE",
      });

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "owner@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(400);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("should reject duplicate store memberships", async () => {
      mocks.findUnique.mockResolvedValue({
        id: "existing-membership",
      });

      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "staff@example.com" }
      );

      const response = await POST(request);

      expect(response.status).toBe(409);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("should reject invalid email addresses", async () => {
      const request = createRequest(
        "http://localhost:3000/api/seller/staff",
        "POST",
        { email: "invalid-email" }
      );

      const response = await POST(request);

      expect(response.status).toBe(400);
      expect(mocks.userFindUnique).not.toHaveBeenCalled();
    });
  });

  // ==========================================
  // PATCH TESTS
  // ==========================================

  describe("PATCH /api/seller/staff/[id]", () => {
    const existingMembership = {
      id: "membership-1",
      userId: "staff-1",
      storeId: "store-1",
      role: "STAFF",
      ...staffPermissions,
      isActive: true,
      user: {
        id: "staff-1",
        email: "staff@example.com",
        isActive: true,
        accountStatus: "ACTIVE",
      },
    };

    async function patchStaff(body: unknown) {
      return PATCH(
        createRequest(
          "http://localhost:3000/api/seller/staff/membership-1",
          "PATCH",
          body
        ),
        {
          params: Promise.resolve({
            id: "membership-1",
          }),
        }
      );
    }

    it("should update staff permissions", async () => {
      mocks.findFirst.mockResolvedValue(existingMembership);

      const response = await patchStaff({
        canManageProducts: false,
        canManageOrders: true,
      });

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.success).toBe(true);

      expect(mocks.transactionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "membership-1",
          },
          data: {
            canManageProducts: false,
            canManageOrders: true,
          },
        })
      );

      expect(mocks.auditCreate).toHaveBeenCalled();
    });

    it("should deactivate staff membership", async () => {
      mocks.findFirst.mockResolvedValue(existingMembership);

      const response = await patchStaff({
        isActive: false,
      });

      expect(response.status).toBe(200);

      expect(mocks.transactionUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "membership-1",
          },
          data: {
            isActive: false,
          },
        })
      );
    });

    it("should reactivate an active user membership", async () => {
      mocks.findFirst.mockResolvedValue({
        ...existingMembership,
        isActive: false,
      });

      const response = await patchStaff({
        isActive: true,
      });

      expect(response.status).toBe(200);

      expect(mocks.transactionUpdate).toHaveBeenCalled();
    });

    it("should reject reactivation of an inactive user account", async () => {
      mocks.findFirst.mockResolvedValue({
        ...existingMembership,
        isActive: false,
        user: {
          ...existingMembership.user,
          isActive: false,
        },
      });

      const response = await patchStaff({
        isActive: true,
      });

      expect(response.status).toBe(403);
      expect(mocks.transactionUpdate).not.toHaveBeenCalled();
    });

    it("should reject reactivation of a suspended user account", async () => {
      mocks.findFirst.mockResolvedValue({
        ...existingMembership,
        isActive: false,
        user: {
          ...existingMembership.user,
          accountStatus: "SUSPENDED",
        },
      });

      const response = await patchStaff({
        isActive: true,
      });

      expect(response.status).toBe(403);
      expect(mocks.transactionUpdate).not.toHaveBeenCalled();
    });

    it("should reject modifications to another store's membership", async () => {
      mocks.findFirst.mockResolvedValue(null);

      const response = await patchStaff({
        isActive: false,
      });

      expect(response.status).toBe(404);
      expect(mocks.transactionUpdate).not.toHaveBeenCalled();
    });

    it("should prevent staff from modifying their own membership", async () => {
      mocks.authorizeSeller.mockResolvedValue({
        ...ownerAccess,
        userId: "staff-1",
      });

      mocks.findFirst.mockResolvedValue(existingMembership);

      const response = await patchStaff({
        isActive: false,
      });

      expect(response.status).toBe(400);
      expect(mocks.transactionUpdate).not.toHaveBeenCalled();
    });

    it("should reject non-owner users from modifying staff", async () => {
      mocks.authorizeSeller.mockResolvedValue({
        ...ownerAccess,
        isOwner: false,
      });

      const response = await patchStaff({
        isActive: false,
      });

      expect(response.status).toBe(403);
      expect(mocks.findFirst).not.toHaveBeenCalled();
    });

    it("should reject empty update requests", async () => {
      const response = await patchStaff({});

      expect(response.status).toBe(400);
      expect(mocks.findFirst).not.toHaveBeenCalled();
    });
  });
});