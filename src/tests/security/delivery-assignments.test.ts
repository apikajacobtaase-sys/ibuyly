 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  userFindUnique: vi.fn(),
  orderFindMany: vi.fn(),
  userFindMany: vi.fn(),
  transaction: vi.fn(),
  orderFindUnique: vi.fn(),
  personnelFindFirst: vi.fn(),
  assignmentUpdate: vi.fn(),
  assignmentCreate: vi.fn(),
  auditLogCreate: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: mocks.userFindUnique,
      findMany: mocks.userFindMany,
    },
    order: {
      findMany: mocks.orderFindMany,
    },
    $transaction: mocks.transaction,
  },
}));

import {
  GET,
  POST,
} from "@/app/api/admin/delivery/assignments/route";

const eligibleOrder = {
  id: "order-1",
  status: "PROCESSING",
  deliveryPhone: "0240000000",
  deliveryRegion: "Greater Accra",
  payment: {
    provider: "PAYSTACK",
    status: "SUCCESSFUL",
  },
  items: [
    { id: "item-1", status: "PROCESSING" },
  ],
  deliveryAssignments: [],
};

const eligiblePersonnel = {
  id: "personnel-1",
  email: "delivery@example.com",
  isActive: true,
  accountStatus: "ACTIVE",
  role: "DELIVERY_PERSONNEL",
  additionalRoles: [],
  deliveryPersonnelProfile: {
    status: "ACTIVE",
    serviceRegions: ["Greater Accra"],
    vehicleType: "Motorcycle",
    vehicleRegistration: "GR-1234-25",
  },
};

const tx = {
  order: {
    findUnique: mocks.orderFindUnique,
  },
  user: {
    findFirst: mocks.personnelFindFirst,
  },
  deliveryAssignment: {
    update: mocks.assignmentUpdate,
    create: mocks.assignmentCreate,
  },
  auditLog: {
    create: mocks.auditLogCreate,
  },
};

function makeRequest(body: unknown) {
  return new Request(
    "http://localhost:3000/api/admin/delivery/assignments",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    }
  );
}

function setAdmin(role: "ADMIN" | "SUPER_ADMIN" = "ADMIN") {
  mocks.getServerSession.mockResolvedValue({
    user: {
      id: "admin-1",
      email: "admin@example.com",
      role,
    },
  });

  mocks.userFindUnique.mockResolvedValue({
    id: "admin-1",
    email: "admin@example.com",
    role,
    isActive: true,
    accountStatus: "ACTIVE",
  });
}

function makeAssignmentOrder(overrides = {}) {
  return {
    ...eligibleOrder,
    ...overrides,
  };
}

describe("Admin delivery assignments", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setAdmin();

    mocks.orderFindMany.mockResolvedValue([]);
    mocks.userFindMany.mockResolvedValue([]);

    mocks.orderFindUnique.mockResolvedValue(
      makeAssignmentOrder()
    );

    mocks.personnelFindFirst.mockResolvedValue(
      eligiblePersonnel
    );

    mocks.assignmentUpdate.mockResolvedValue({});
    mocks.assignmentCreate.mockResolvedValue({
      id: "assignment-1",
      orderId: "order-1",
      deliveryPersonnelUserId: "personnel-1",
      assignedById: "admin-1",
      status: "ACTIVE",
      deliveryPersonnel: {
        id: "personnel-1",
        email: "delivery@example.com",
      },
    });

    mocks.auditLogCreate.mockResolvedValue({});

    mocks.transaction.mockImplementation(
      async (
        callback: (transaction: typeof tx) => Promise<unknown>
      ) => callback(tx)
    );
  });

  describe("GET dispatch queue", () => {
    it("rejects unauthenticated requests", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await GET();

      expect(response.status).toBe(401);
      expect(mocks.orderFindMany).not.toHaveBeenCalled();
    });

    it("rejects users without administrator permissions", async () => {
      mocks.userFindUnique.mockResolvedValue({
        id: "customer-1",
        email: "customer@example.com",
        role: "CUSTOMER",
        isActive: true,
        accountStatus: "ACTIVE",
      });

      const response = await GET();

      expect(response.status).toBe(403);
      expect(mocks.orderFindMany).not.toHaveBeenCalled();
    });

    it("returns dispatch orders and eligible personnel", async () => {
      mocks.orderFindMany.mockResolvedValue([eligibleOrder]);
      mocks.userFindMany.mockResolvedValue([eligiblePersonnel]);

      const response = await GET();
      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.orders).toHaveLength(1);
      expect(data.personnel).toHaveLength(1);
    });

    it("filters orders by payment eligibility", async () => {
      await GET();

      expect(mocks.orderFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            payment: {
              is: {
                OR: [
                  {
                    provider: "PAYSTACK",
                    status: "SUCCESSFUL",
                  },
                  {
                    provider: "CASH_ON_DELIVERY",
                    status: "PENDING",
                  },
                ],
              },
            },
          }),
        })
      );
    });

    it("only queries active and verified delivery personnel", async () => {
      await GET();

      expect(mocks.userFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            isActive: true,
            accountStatus: "ACTIVE",
            deliveryPersonnelProfile: {
              is: { status: "ACTIVE" },
            },
          }),
        })
      );
    });
  });

  describe("POST assignment", () => {
    it("rejects unauthenticated assignment requests", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects users without administrator permissions", async () => {
      mocks.userFindUnique.mockResolvedValue({
        id: "customer-1",
        email: "customer@example.com",
        role: "CUSTOMER",
        isActive: true,
        accountStatus: "ACTIVE",
      });

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects missing order or personnel IDs", async () => {
      const response = await POST(
        makeRequest({
          orderId: "",
          personnelUserId: "",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("successfully assigns eligible delivery personnel", async () => {
      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      const data = await response.json();

      expect(response.status).toBe(201);
      expect(data.success).toBe(true);

      expect(mocks.assignmentCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            orderId: "order-1",
            deliveryPersonnelUserId: "personnel-1",
            assignedById: "admin-1",
            status: "ACTIVE",
          }),
        })
      );

      expect(mocks.auditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "admin-1",
            action: "DELIVERY_ASSIGNMENT_CREATED",
          }),
        })
      );
    });

    it("accepts eligible pending COD orders", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          payment: {
            provider: "CASH_ON_DELIVERY",
            status: "PENDING",
          },
        })
      );

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(201);
    });

    it("rejects unpaid online orders", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          payment: {
            provider: "PAYSTACK",
            status: "PENDING",
          },
        })
      );

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("rejects failed COD payments", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          payment: {
            provider: "CASH_ON_DELIVERY",
            status: "FAILED",
          },
        })
      );

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("rejects orders that are not ready for dispatch", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          status: "PENDING",
        })
      );

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("rejects orders without delivery details", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          deliveryPhone: null,
        })
      );

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("rejects inactive or unverified personnel", async () => {
      mocks.personnelFindFirst.mockResolvedValue(null);

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("rejects personnel outside the delivery region", async () => {
      mocks.personnelFindFirst.mockResolvedValue({
        ...eligiblePersonnel,
        deliveryPersonnelProfile: {
          ...eligiblePersonnel.deliveryPersonnelProfile,
          serviceRegions: ["Ashanti"],
        },
      });

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("preserves the previous assignment when reassigning", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          deliveryAssignments: [
            {
              id: "old-assignment",
              deliveryPersonnelUserId: "personnel-old",
            },
          ],
        })
      );

      mocks.assignmentCreate.mockResolvedValue({
        id: "new-assignment",
        status: "ACTIVE",
      });

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
          reason: "Previous driver unavailable.",
        })
      );

      expect(response.status).toBe(201);

      expect(mocks.assignmentUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: "old-assignment" },
          data: expect.objectContaining({
            status: "REASSIGNED",
            reason: "Previous driver unavailable.",
          }),
        })
      );

      expect(mocks.assignmentCreate).toHaveBeenCalled();
      expect(mocks.auditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "DELIVERY_ASSIGNMENT_REASSIGNED",
          }),
        })
      );
    });

    it("rejects assigning the same personnel twice", async () => {
      mocks.orderFindUnique.mockResolvedValue(
        makeAssignmentOrder({
          deliveryAssignments: [
            {
              id: "existing-assignment",
              deliveryPersonnelUserId: "personnel-1",
            },
          ],
        })
      );

      const response = await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(response.status).toBe(409);
      expect(mocks.assignmentCreate).not.toHaveBeenCalled();
    });

    it("uses serializable transaction isolation", async () => {
      await POST(
        makeRequest({
          orderId: "order-1",
          personnelUserId: "personnel-1",
        })
      );

      expect(mocks.transaction).toHaveBeenCalledWith(
        expect.any(Function),
        { isolationLevel: "Serializable" }
      );
    });
  });
});