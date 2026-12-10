import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  authorizeSeller: vi.fn(),

  db: {
    orderItem: {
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

vi.mock("@/lib/seller-auth", () => ({
  authorizeSeller: mocks.authorizeSeller,
}));

import { POST } from "@/app/api/returns/route";

const userId = "customer-123";
const sellerId = "seller-123";
const orderId = "order-123";
const orderItemId = "item-123";

function createItem(overrides: any = {}) {
  return {
    id: orderItemId,
    orderId,
    sellerId,
    quantity: 2,
    status: "DELIVERED",
    deliveredAt: new Date(Date.now() - 24 * 60 * 60 * 1000),
    returns: [],
    order: {
      userId,
    },
    ...overrides,
  };
}

function createTransaction(overrides: any = {}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: orderId }]),

    orderItem: {
      findUnique: vi.fn().mockResolvedValue(createItem()),
    },

    refundOperationItem: {
      findMany: vi.fn().mockResolvedValue([]),
    },

    return: {
      create: vi.fn().mockResolvedValue({
        id: "return-123",
        orderId,
        orderItemId,
        createdById: userId,
        reason: "DAMAGED",
        quantity: 1,
        status: "REQUESTED",
      }),
    },

    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },

    ...overrides,
  };
}

function createRequest(
  body: any = {
    orderItemId,
    quantity: 1,
    reason: "DAMAGED",
  },
  rawBody?: string,
) {
  return new Request("http://localhost/api/returns", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: rawBody ?? JSON.stringify(body),
  });
}

async function callRoute(
  request = createRequest(),
) {
  return POST(request);
}

function setupTransaction(tx: any) {
  mocks.db.$transaction.mockImplementation(
    async (callback: any) => callback(tx),
  );

  return tx;
}

describe("Customer return request API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "CUSTOMER",
      },
    });

    mocks.authorizeSeller.mockResolvedValue({
      authorized: true,
      sellerId,
    });

    mocks.db.orderItem.findUnique.mockResolvedValue({
      orderId,
    });

    setupTransaction(createTransaction());
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(401);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects users without an authorized role", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "SUPPORT",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
  });

  it("rejects seller requests without seller authorization", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "SELLER_OWNER",
      },
    });

    mocks.authorizeSeller.mockResolvedValue({
      authorized: false,
      response: NextResponse.json(
        { error: "Seller access denied." },
        { status: 403 },
      ),
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(mocks.authorizeSeller).toHaveBeenCalledWith(
      "manage_orders",
    );
  });

  it("rejects malformed JSON", async () => {
    const response = await callRoute(
      createRequest(undefined, "invalid-json"),
    );

    expect(response.status).toBe(400);
  });

  it("rejects non-object request bodies", async () => {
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

  it("rejects missing order item IDs", async () => {
    const response = await callRoute(
      createRequest({
        quantity: 1,
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects empty order item IDs", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId: "   ",
        quantity: 1,
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects zero quantities", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: 0,
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects negative quantities", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: -1,
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects fractional quantities", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: 1.5,
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects string quantities", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: "1",
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects unsafe integer quantities", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: Number.MAX_SAFE_INTEGER + 1,
        reason: "DAMAGED",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects unsupported return reasons", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: 1,
        reason: "CHANGED_MIND",
      }),
    );

    expect(response.status).toBe(400);
  });

  it("accepts lowercase return reasons after normalization", async () => {
    const response = await callRoute(
      createRequest({
        orderItemId,
        quantity: 1,
        reason: "damaged",
      }),
    );

    expect(response.status).toBe(201);
  });

  it("returns 404 when the order item does not exist", async () => {
    mocks.db.orderItem.findUnique.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(404);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("returns 404 when the item disappears before transaction processing", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(null);

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(404);
  });

  it("rejects customers requesting returns for another customer's order", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        order: {
          userId: "another-customer",
        },
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(403);
    expect(data.error).toContain("own orders");
    expect(tx.return.create).not.toHaveBeenCalled();
  });

  it("rejects sellers requesting returns for another seller's item", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "SELLER_OWNER",
      },
    });

    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        sellerId: "another-seller",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(tx.return.create).not.toHaveBeenCalled();
  });

  it("rejects items that have not been delivered", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        status: "PROCESSING",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
  });

  it("rejects delivered items without a delivery timestamp", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        deliveredAt: null,
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
  });

  it("rejects returns outside the seven-day window", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        deliveredAt: new Date(
          Date.now() - 8 * 24 * 60 * 60 * 1000,
        ),
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
  });

  it("rejects future delivery timestamps", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        deliveredAt: new Date(Date.now() + 60 * 60 * 1000),
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
  });

  it("rejects quantities already reserved by successful refunds", async () => {
    const tx = createTransaction();

    tx.refundOperationItem.findMany.mockResolvedValue([
      { refundedQuantity: 2 },
    ]);

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
    expect(tx.return.create).not.toHaveBeenCalled();
  });

  it("rejects quantities already reserved by pending return requests", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        quantity: 2,
        returns: [
          {
            status: "REQUESTED",
            quantity: 2,
            refundOperationId: null,
          },
        ],
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(400);
  });

  it("does not count rejected return requests as reserved quantities", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        quantity: 2,
        returns: [
          {
            status: "REJECTED",
            quantity: 2,
            refundOperationId: null,
          },
        ],
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(201);
  });

  it("does not count returns already linked to refund operations twice", async () => {
    const tx = createTransaction();

    tx.orderItem.findUnique.mockResolvedValue(
      createItem({
        quantity: 2,
        returns: [
          {
            status: "RECEIVED",
            quantity: 2,
            refundOperationId: "refund-123",
          },
        ],
      }),
    );

    tx.refundOperationItem.findMany.mockResolvedValue([]);

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(201);
  });

  it("creates a return request for an authorized customer", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(201);
    expect(data.success).toBe(true);
    expect(data.return.id).toBe("return-123");

    expect(tx.return.create).toHaveBeenCalledWith({
      data: {
        orderId,
        orderItemId,
        createdById: userId,
        reason: "DAMAGED",
        quantity: 1,
        status: "REQUESTED",
      },
    });
  });

  it("allows an authorized seller to submit a return request", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "SELLER_OWNER",
      },
    });

    const tx = createTransaction();

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(201);
    expect(mocks.authorizeSeller).toHaveBeenCalledWith(
      "manage_orders",
    );
  });

  it("allows ADMIN to submit a return request", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "ADMIN",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(201);
  });

  it("allows SUPER_ADMIN to submit a return request", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "SUPER_ADMIN",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(201);
  });

  it("creates an audit log for a successful return request", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute();

    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: {
        userId,
        action: "RETURN_REQUESTED",
        resourceType: "Return",
        resourceId: "return-123",
        metadata: {
          orderId,
          orderItemId,
          quantity: 1,
          reason: "DAMAGED",
          submittedByRole: "CUSTOMER",
        },
      },
    });
  });

  it("locks the order row before checking return quantities", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute();

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.orderItem.findUnique).toHaveBeenCalledTimes(1);
    expect(tx.refundOperationItem.findMany).toHaveBeenCalledTimes(1);
  });

  it("returns no-store cache headers on successful responses", async () => {
    const response = await callRoute();

    expect(response.headers.get("Cache-Control")).toBe(
      "no-store",
    );
  });

  it("returns no-store cache headers on error responses", async () => {
    mocks.db.orderItem.findUnique.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.headers.get("Cache-Control")).toBe(
      "no-store",
    );
  });
});