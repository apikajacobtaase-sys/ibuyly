 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  db: {
    return: {
      findUnique: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/db", () => ({
  db: mocks.db,
}));

import { PATCH } from "@/app/api/admin/returns/[id]/route";

const userId = "super-admin-123";
const returnId = "return-123";
const orderId = "order-123";

function createReturn(overrides: any = {}) {
  return {
    id: returnId,
    orderId,
    orderItemId: "item-123",
    status: "REQUESTED",
    reason: "DAMAGED",
    quantity: 1,
    reviewNote: null,
    reviewedById: null,
    reviewedAt: null,
    receivedAt: null,
    ...overrides,
  };
}

function createTransaction(overrides: any = {}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: orderId }]),

    return: {
      findUnique: vi.fn().mockResolvedValue(createReturn()),
      update: vi.fn().mockImplementation(async ({ data }: any) => ({
        ...createReturn(),
        ...data,
      })),
    },

    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },

    ...overrides,
  };
}

function createRequest(
  body: any = {
    action: "APPROVE",
  },
  rawBody?: string,
) {
  return new Request(
    `http://localhost/api/admin/returns/${returnId}`,
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: rawBody ?? JSON.stringify(body),
    },
  );
}

async function callRoute(
  request = createRequest(),
  id = returnId,
) {
  return PATCH(request, {
    params: Promise.resolve({ id }),
  });
}

function setupTransaction(tx: any) {
  mocks.db.$transaction.mockImplementation(
    async (callback: any) => callback(tx),
  );

  return tx;
}

describe("Admin return review API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "SUPER_ADMIN",
      },
    });

    mocks.db.return.findUnique.mockResolvedValue({
      orderId,
    });

    setupTransaction(createTransaction());
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects users without SUPER_ADMIN role", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "ADMIN",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
  });

  it("rejects CUSTOMER role", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "CUSTOMER",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
  });

  it("rejects malformed JSON", async () => {
    const response = await callRoute(
      createRequest(undefined, "invalid-json"),
    );

    expect(response.status).toBe(400);
  });

  it("rejects null request bodies", async () => {
    const response = await callRoute(
      createRequest(undefined, "null"),
    );

    expect(response.status).toBe(400);
  });

  it("rejects array request bodies", async () => {
    const response = await callRoute(
      createRequest(undefined, "[]"),
    );

    expect(response.status).toBe(400);
  });

  it("rejects missing actions", async () => {
    const response = await callRoute(
      createRequest({}),
    );

    expect(response.status).toBe(400);
  });

  it("rejects unsupported actions", async () => {
    const response = await callRoute(
      createRequest({
        action: "REFUND",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects non-string actions", async () => {
    const response = await callRoute(
      createRequest({
        action: 123,
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects non-string review notes", async () => {
    const response = await callRoute(
      createRequest({
        action: "APPROVE",
        reviewNote: 123,
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects review notes exceeding 1000 characters", async () => {
    const response = await callRoute(
      createRequest({
        action: "APPROVE",
        reviewNote: "a".repeat(1001),
      }),
    );

    expect(response.status).toBe(400);
  });

  it("returns 404 when the initial return request does not exist", async () => {
    mocks.db.return.findUnique.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(404);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("returns 404 when the return disappears inside the transaction", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(null);

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(404);
  });

  it("rejects a return whose order association changes", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        orderId: "different-order",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("approves a requested return", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "APPROVE",
        reviewNote: "Approved for inspection.",
      }),
    );

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.message).toBe(
      "Return request approved successfully.",
    );

    expect(tx.return.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: returnId },
        data: expect.objectContaining({
          status: "APPROVED",
          reviewedById: userId,
          reviewNote: "Approved for inspection.",
        }),
      }),
    );
  });

  it("rejects a requested return", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "REJECT",
        reviewNote: "Item does not qualify.",
      }),
    );

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.message).toBe(
      "Return request rejected successfully.",
    );

    expect(tx.return.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: returnId },
        data: expect.objectContaining({
          status: "REJECTED",
          reviewedById: userId,
          reviewNote: "Item does not qualify.",
        }),
      }),
    );
  });

  it("marks an approved return as received", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "APPROVED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "RECEIVE",
        reviewNote: "Item received.",
      }),
    );

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.message).toBe(
      "Returned item marked as received successfully.",
    );

    expect(tx.return.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: returnId },
        data: expect.objectContaining({
          status: "RECEIVED",
          reviewNote: "Item received.",
        }),
      }),
    );
  });

  it("does not allow approval of an already approved return", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "APPROVED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
    expect(tx.return.update).not.toHaveBeenCalled();
  });

  it("does not allow approval of a rejected return", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "REJECTED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
  });

  it("does not allow rejection of an approved return", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "APPROVED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "REJECT",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("does not allow rejection of an already rejected return", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "REJECTED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "REJECT",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("does not allow receiving a return that has not been approved", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "REQUESTED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "RECEIVE",
      }),
    );

    expect(response.status).toBe(400);
    expect(tx.return.update).not.toHaveBeenCalled();
  });

  it("does not allow receiving a rejected return", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "REJECTED",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute(
      createRequest({
        action: "RECEIVE",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("trims review notes before saving", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute(
      createRequest({
        action: "APPROVE",
        reviewNote: "  Approved.  ",
      }),
    );

    expect(tx.return.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          reviewNote: "Approved.",
        }),
      }),
    );
  });

  it("does not overwrite the review note when none is provided", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute(
      createRequest({
        action: "APPROVE",
      }),
    );

    const updateCall = tx.return.update.mock.calls[0][0];

    expect(updateCall.data).not.toHaveProperty("reviewNote");
  });

  it("does not overwrite the review note when an empty note is provided", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute(
      createRequest({
        action: "APPROVE",
        reviewNote: "   ",
      }),
    );

    const updateCall = tx.return.update.mock.calls[0][0];

    expect(updateCall.data).not.toHaveProperty("reviewNote");
  });

  it("records an approval audit log", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute(
      createRequest({
        action: "APPROVE",
        reviewNote: "Approved.",
      }),
    );

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        action: "RETURN_APPROVED",
        resourceType: "Return",
        resourceId: returnId,
        metadata: expect.objectContaining({
          orderId,
          previousStatus: "REQUESTED",
          newStatus: "APPROVED",
          reviewNote: "Approved.",
        }),
      }),
    });
  });

  it("records a rejection audit log", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute(
      createRequest({
        action: "REJECT",
      }),
    );

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        action: "RETURN_REJECTED",
        resourceType: "Return",
        resourceId: returnId,
      }),
    });
  });

  it("records a receipt audit log", async () => {
    const tx = createTransaction();

    tx.return.findUnique.mockResolvedValue(
      createReturn({
        status: "APPROVED",
      }),
    );

    setupTransaction(tx);

    await callRoute(
      createRequest({
        action: "RECEIVE",
      }),
    );

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId,
        action: "RETURN_RECEIVED",
        resourceType: "Return",
        resourceId: returnId,
      }),
    });
  });

  it("locks the order row before updating the return", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute();

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.return.findUnique).toHaveBeenCalledTimes(1);
  });

  it("returns no-store cache headers on successful responses", async () => {
    const response = await callRoute();

    expect(response.headers.get("Cache-Control")).toBe(
      "no-store",
    );
  });

  it("does not update the return when audit logging fails", async () => {
    const tx = createTransaction();

    tx.auditLog.create.mockRejectedValue(
      new Error("Audit database failure"),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(tx.return.update).toHaveBeenCalledTimes(1);
  });
});