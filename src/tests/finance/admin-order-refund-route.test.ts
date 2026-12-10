 import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  db: {
    $transaction: vi.fn(),
    refundOperation: {
      findUnique: vi.fn(),
    },
  },
  createRefundOperationInTransaction: vi.fn(),
  executeRefundOperation: vi.fn(),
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

vi.mock("@/lib/refunds/create-refund-operation", () => ({
  createRefundOperationInTransaction:
    mocks.createRefundOperationInTransaction,
}));

vi.mock("@/lib/refunds/execute-refund-operation", () => ({
  executeRefundOperation: mocks.executeRefundOperation,
}));

import { POST } from "@/app/api/admin/orders/[id]/refund/route";

const orderId = "order-123";
const operationId = "refund-123";
const userId = "admin-123";
const paymentId = "payment-123";

function createOperation(overrides: any = {}) {
  return {
    id: operationId,
    orderId,
    initiatedById: userId,
    initiatedByType: "ADMIN",
    reason: "Admin-initiated refund",
    idempotencyKey: "refund-key-123",
    status: "PENDING",
    amount: { toNumber: () => 100 },
    merchandiseAmount: { toNumber: () => 100 },
    deliveryFeeAmount: { toNumber: () => 0 },
    currency: "GHS",
    providerReference: null,
    createdAt: new Date(),
    items: [],
    ...overrides,
  };
}

function createOrder(overrides: any = {}) {
  return {
    id: orderId,
    totalAmount: { toNumber: () => 100 },
    deliveryFee: { toNumber: () => 0 },
    payment: {
      id: paymentId,
      status: "SUCCESSFUL",
      provider: "PAYSTACK",
      providerTransactionId: "transaction-123",
      amount: { toNumber: () => 100 },
    },
    items: [
      {
        id: "item-123",
        orderId,
        status: "PENDING",
        quantity: 1,
        offerId: "offer-123",
        sellerId: "seller-123",
      },
    ],
    ...overrides,
  };
}

function createTransaction(overrides: any = {}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: orderId }]),

    refundOperation: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
    },

    order: {
      findUnique: vi.fn().mockResolvedValue(createOrder()),
      update: vi.fn().mockResolvedValue({}),
    },

    orderItem: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },

    sellerOffer: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },

    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },

    ...overrides,
  };
}

function createRequest(options: {
  key?: string | null;
  body?: any;
  rawBody?: string;
} = {}) {
  const headers = new Headers();

  if (options.key !== null) {
    headers.set(
      "Idempotency-Key",
      options.key ?? "refund-key-123",
    );
  }

  return new NextRequest(
    `http://localhost/api/admin/orders/${orderId}/refund`,
    {
      method: "POST",
      headers,
      body:
        options.rawBody ??
        JSON.stringify(options.body ?? {}),
    },
  );
}

async function callRoute(
  request = createRequest(),
  id = orderId,
) {
  return POST(request, {
    params: Promise.resolve({ id }),
  });
}

function setupTransaction(tx: any) {
  mocks.db.$transaction.mockImplementation(
    async (callback: any) => callback(tx),
  );

  return tx;
}

function setupCurrentOperation(
  operation = createOperation({
    status: "PROCESSING",
  }),
) {
  mocks.db.refundOperation.findUnique.mockResolvedValue(
    operation,
  );
}

describe("Admin order refund API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "ADMIN",
      },
    });

    mocks.createRefundOperationInTransaction.mockResolvedValue(
      createOperation(),
    );

    mocks.executeRefundOperation.mockResolvedValue(undefined);

    setupCurrentOperation();

    setupTransaction(createTransaction());
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(mocks.db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects users without ADMIN role", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: userId,
        role: "CUSTOMER",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
  });

  it("rejects missing idempotency keys", async () => {
    const response = await callRoute(
      createRequest({ key: null }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects short idempotency keys", async () => {
    const response = await callRoute(
      createRequest({ key: "short" }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects excessively long idempotency keys", async () => {
    const response = await callRoute(
      createRequest({ key: "a".repeat(201) }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects malformed JSON", async () => {
    const response = await callRoute(
      createRequest({ rawBody: "invalid-json" }),
    );

    expect(response.status).toBe(400);
  });

  it("rejects an empty refund reason", async () => {
    const response = await callRoute(
      createRequest({ body: { reason: "   " } }),
    );

    expect(response.status).toBe(400);
  });

  it("returns 404 when the order does not exist", async () => {
    const tx = createTransaction();

    tx.$queryRaw.mockResolvedValue([]);

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(404);
  });

  it("returns 404 when the order record is missing", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(null);

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(404);
  });

  it("rejects orders without payment records", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({ payment: null }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects payments that are not successful", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        payment: {
          ...createOrder().payment,
          status: "PENDING",
        },
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects unsupported payment providers", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        payment: {
          ...createOrder().payment,
          provider: "OTHER",
        },
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects payments without a provider transaction reference", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        payment: {
          ...createOrder().payment,
          providerTransactionId: null,
        },
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects orders without items", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({ items: [] }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects order and payment amount mismatches", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        totalAmount: { toNumber: () => 120 },
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects unsupported order item statuses", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        items: [
          {
            ...createOrder().items[0],
            status: "RETURNED",
          },
        ],
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects stock restoration when offer information is missing", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        items: [
          {
            ...createOrder().items[0],
            offerId: null,
          },
        ],
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects failed stock restoration", async () => {
    const tx = createTransaction();

    tx.sellerOffer.updateMany.mockResolvedValue({
      count: 0,
    });

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
  });

  it("rejects conflicting idempotency requests", async () => {
    const tx = createTransaction();

    tx.refundOperation.findUnique.mockResolvedValue(
      createOperation({
        reason: "Different refund reason",
      }),
    );

    setupTransaction(tx);

    const response = await callRoute();

    expect(response.status).toBe(409);
    expect(tx.order.findUnique).not.toHaveBeenCalled();
  });

  it("returns the existing operation for an identical idempotency request", async () => {
    const existing = createOperation({
      status: "PROCESSING",
    });

    const tx = createTransaction();

    tx.refundOperation.findUnique.mockResolvedValue(existing);

    setupTransaction(tx);
    setupCurrentOperation(existing);

    const response = await callRoute();

    expect(response.status).toBe(202);

    expect(mocks.createRefundOperationInTransaction)
      .not.toHaveBeenCalled();

    expect(mocks.executeRefundOperation)
      .not.toHaveBeenCalled();
  });

  it("cancels the order and restores stock before creating a refund", async () => {
    const tx = createTransaction();

    setupTransaction(tx);

    await callRoute();

    expect(tx.orderItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "item-123",
          status: "PENDING",
        }),
        data: {
          status: "CANCELLED",
        },
      }),
    );

    expect(tx.sellerOffer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "offer-123",
          sellerId: "seller-123",
        },
        data: {
          stockQuantity: {
            increment: 1,
          },
        },
      }),
    );

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: orderId },
      data: { status: "CANCELLED" },
    });

    expect(mocks.createRefundOperationInTransaction)
      .toHaveBeenCalledTimes(1);
  });

  it("does not restore stock for shipped items", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        items: [
          {
            ...createOrder().items[0],
            status: "SHIPPED",
          },
        ],
      }),
    );

    setupTransaction(tx);

    await callRoute();

    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
    expect(tx.orderItem.updateMany).toHaveBeenCalled();
  });

  it("does not restore stock for delivered items", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        items: [
          {
            ...createOrder().items[0],
            status: "DELIVERED",
          },
        ],
      }),
    );

    setupTransaction(tx);

    await callRoute();

    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
  });

  it("passes remaining quantities to the refund creator", async () => {
    const tx = createTransaction();

    tx.refundOperation.findMany.mockResolvedValue([
      {
        deliveryFeeAmount: { toNumber: () => 0 },
        items: [
          {
            orderItemId: "item-123",
            refundedQuantity: 1,
          },
        ],
      },
    ]);

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        items: [
          {
            ...createOrder().items[0],
            quantity: 2,
          },
        ],
      }),
    );

    setupTransaction(tx);

    await callRoute();

    expect(mocks.createRefundOperationInTransaction)
      .toHaveBeenCalledWith(
        tx,
        expect.objectContaining({
          orderId,
          initiatedById: userId,
          initiatedByType: "ADMIN",
          items: [
            {
              orderItemId: "item-123",
              quantity: 1,
            },
          ],
        }),
      );
  });

  it("returns 200 when the refund succeeds", async () => {
    setupTransaction(createTransaction());

    mocks.createRefundOperationInTransaction.mockResolvedValue(
      createOperation(),
    );

    setupCurrentOperation(
      createOperation({
        status: "SUCCEEDED",
      }),
    );

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.status).toBe("SUCCEEDED");

    expect(mocks.executeRefundOperation).toHaveBeenCalledWith(
      operationId,
    );
  });

  it("returns 202 while Paystack confirmation is pending", async () => {
    setupTransaction(createTransaction());

    setupCurrentOperation(
      createOperation({
        status: "PROCESSING",
      }),
    );

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(202);
    expect(data.success).toBe(false);
    expect(data.status).toBe("PROCESSING");
  });

  it("returns 202 when reconciliation is required", async () => {
    setupTransaction(createTransaction());

    setupCurrentOperation(
      createOperation({
        status: "REQUIRES_RECONCILIATION",
      }),
    );

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(202);
    expect(data.status).toBe("REQUIRES_RECONCILIATION");
  });

  it("returns 502 when Paystack rejects the refund", async () => {
    setupTransaction(createTransaction());

    setupCurrentOperation(
      createOperation({
        status: "FAILED",
      }),
    );

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(502);
    expect(data.status).toBe("FAILED");
  });

  it("does not execute an already reserved processing operation", async () => {
    const existing = createOperation({
      status: "PROCESSING",
    });

    const tx = createTransaction();

    tx.refundOperation.findUnique.mockResolvedValue(existing);

    setupTransaction(tx);
    setupCurrentOperation(existing);

    const response = await callRoute();

    expect(response.status).toBe(202);

    expect(mocks.executeRefundOperation)
      .not.toHaveBeenCalled();
  });

  it("returns the existing successful operation when no new refund is required", async () => {
    const existing = createOperation({
      status: "SUCCEEDED",
    });

    const tx = createTransaction();

    tx.refundOperation.findMany.mockResolvedValue([
      {
        ...existing,
        deliveryFeeAmount: { toNumber: () => 0 },
        items: [
          {
            orderItemId: "item-123",
            refundedQuantity: 1,
          },
        ],
      },
    ]);

    setupTransaction(tx);
    setupCurrentOperation(existing);

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.status).toBe("SUCCEEDED");

    expect(mocks.createRefundOperationInTransaction)
      .not.toHaveBeenCalled();

    expect(mocks.executeRefundOperation)
      .not.toHaveBeenCalled();
  });

  it("does not submit a refund again when execution throws", async () => {
    setupTransaction(createTransaction());

    mocks.executeRefundOperation.mockRejectedValue(
      new Error("Network timeout"),
    );

    setupCurrentOperation(
      createOperation({
        status: "REQUIRES_RECONCILIATION",
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(202);
  });

  it("returns an error if the operation cannot be reloaded", async () => {
    setupTransaction(createTransaction());

    mocks.db.refundOperation.findUnique.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(500);
  });

  it("uses the order row lock inside the transaction", async () => {
    const tx = setupTransaction(createTransaction());

    await callRoute();

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });
});