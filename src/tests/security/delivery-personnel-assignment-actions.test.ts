 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  checkPermission: vi.fn(),
  transaction: vi.fn(),
  assignmentFindFirst: vi.fn(),
  assignmentUpdateMany: vi.fn(),
  assignmentFindUnique: vi.fn(),
  auditLogCreate: vi.fn(),
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/permissions", () => ({
  checkDeliveryPersonnelPermission: mocks.checkPermission,
}));

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: mocks.transaction,
  },
}));

import {
  PATCH,
  POST,
} from "@/app/api/delivery-personnel/assignments/[id]/route";

const tx = {
  deliveryAssignment: {
    findFirst: mocks.assignmentFindFirst,
    updateMany: mocks.assignmentUpdateMany,
    findUnique: mocks.assignmentFindUnique,
  },
  auditLog: {
    create: mocks.auditLogCreate,
  },
};

const context = {
  params: Promise.resolve({ id: "assignment-1" }),
};

function makeRequest(method: string, body?: unknown) {
  return new Request(
    "http://localhost:3000/api/delivery-personnel/assignments/assignment-1",
    {
      method,
      headers: { "Content-Type": "application/json" },
      ...(body !== undefined
        ? { body: JSON.stringify(body) }
        : {}),
    }
  );
}

function setPersonnel() {
  mocks.getServerSession.mockResolvedValue({
    user: {
      id: "personnel-1",
      role: "DELIVERY_PERSONNEL",
    },
  });

  mocks.checkPermission.mockResolvedValue(true);
}

function makeAssignment(overrides = {}) {
  return {
    id: "assignment-1",
    orderId: "order-1",
    acceptedAt: null,
    ...overrides,
  };
}

describe("Delivery personnel assignment actions", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setPersonnel();

    mocks.assignmentFindFirst.mockResolvedValue(
      makeAssignment()
    );

    mocks.assignmentUpdateMany.mockResolvedValue({
      count: 1,
    });

    mocks.assignmentFindUnique.mockResolvedValue({
      id: "assignment-1",
      orderId: "order-1",
      status: "ACTIVE",
      acceptedAt: new Date(),
    });

    mocks.auditLogCreate.mockResolvedValue({});

    mocks.transaction.mockImplementation(
      async (
        callback: (transaction: typeof tx) => Promise<unknown>
      ) => callback(tx)
    );
  });

  describe("PATCH - Accept assignment", () => {
    it("rejects unauthenticated users", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await PATCH(makeRequest("PATCH"), context);

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects personnel without active delivery permission", async () => {
      mocks.checkPermission.mockResolvedValue(false);

      const response = await PATCH(makeRequest("PATCH"), context);

      expect(response.status).toBe(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("prevents accepting another person's assignment", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(null);

      const response = await PATCH(makeRequest("PATCH"), context);

      expect(response.status).toBe(404);
      expect(mocks.assignmentUpdateMany).not.toHaveBeenCalled();
    });

    it("successfully accepts an assigned delivery", async () => {
      const response = await PATCH(makeRequest("PATCH"), context);

      expect(response.status).toBe(200);

      const body = await response.json();

      expect(body.success).toBe(true);
      expect(mocks.assignmentUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: "assignment-1",
            deliveryPersonnelUserId: "personnel-1",
            status: "ACTIVE",
            acceptedAt: null,
          }),
          data: expect.objectContaining({
            acceptedAt: expect.any(Date),
          }),
        })
      );

      expect(mocks.auditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "personnel-1",
            action: "DELIVERY_ASSIGNMENT_ACCEPTED",
          }),
        })
      );
    });

    it("prevents accepting an already accepted assignment", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(
        makeAssignment({ acceptedAt: new Date() })
      );

      const response = await PATCH(makeRequest("PATCH"), context);

      expect(response.status).toBe(409);
      expect(mocks.assignmentUpdateMany).not.toHaveBeenCalled();
    });

    it("rejects concurrent assignment changes", async () => {
      mocks.assignmentUpdateMany.mockResolvedValue({
        count: 0,
      });

      const response = await PATCH(makeRequest("PATCH"), context);

      expect(response.status).toBe(409);
      expect(mocks.auditLogCreate).not.toHaveBeenCalled();
    });
  });

  describe("POST - Reject assignment", () => {
    it("rejects unauthenticated users", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await POST(
        makeRequest("POST", { reason: "Vehicle unavailable" }),
        context
      );

      expect(response.status).toBe(401);
    });

    it("rejects invalid rejection reasons", async () => {
      const response = await POST(
        makeRequest("POST", { reason: "No" }),
        context
      );

      expect(response.status).toBe(400);
      expect(mocks.assignmentUpdateMany).not.toHaveBeenCalled();
    });

    it("prevents rejecting another person's assignment", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(null);

      const response = await POST(
        makeRequest("POST", { reason: "Vehicle unavailable" }),
        context
      );

      expect(response.status).toBe(404);
    });

    it("successfully rejects an assignment and records the reason", async () => {
      const response = await POST(
        makeRequest("POST", {
          reason: "Vehicle unavailable",
        }),
        context
      );

      expect(response.status).toBe(200);

      const body = await response.json();

      expect(body.success).toBe(true);

      expect(mocks.assignmentUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: "assignment-1",
            deliveryPersonnelUserId: "personnel-1",
            status: "ACTIVE",
            acceptedAt: null,
          }),
          data: expect.objectContaining({
            status: "CANCELLED",
            reason: "Vehicle unavailable",
            endedAt: expect.any(Date),
          }),
        })
      );

      expect(mocks.auditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            action: "DELIVERY_ASSIGNMENT_REJECTED",
            metadata: expect.objectContaining({
              orderId: "order-1",
              reason: "Vehicle unavailable",
            }),
          }),
        })
      );
    });

    it("prevents rejecting an already accepted assignment", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(
        makeAssignment({ acceptedAt: new Date() })
      );

      const response = await POST(
        makeRequest("POST", {
          reason: "Vehicle unavailable",
        }),
        context
      );

      expect(response.status).toBe(409);
      expect(mocks.assignmentUpdateMany).not.toHaveBeenCalled();
    });

    it("rejects concurrent assignment changes", async () => {
      mocks.assignmentUpdateMany.mockResolvedValue({
        count: 0,
      });

      const response = await POST(
        makeRequest("POST", {
          reason: "Vehicle unavailable",
        }),
        context
      );

      expect(response.status).toBe(409);
      expect(mocks.auditLogCreate).not.toHaveBeenCalled();
    });
  });
});