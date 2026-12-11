import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { finalizeRefundOperation } from "@/lib/refunds/finalize-refund-operation";

vi.mock("@/lib/db", () => ({
  db: {
    refundOperation: {
      findFirst: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

const operationId = "refund-123";
const orderId = "order-123";
const paymentId = "payment-123";
const sellerId = "seller-123";
const storeId = "store-123";
const refundReference = "IBUY-refund-123";
const transactionReference = "transaction-123";

function decimal(value: number) {
  return new Prisma.Decimal(value);
}

function createOperation(overrides: any = {}) {
  return {
    id: operationId,
    status: "PROCESSING",
    provider: "PAYSTACK",
    providerReference: refundReference,
    amount: decimal(100),
    currency: "GHS",
    orderId,
    paymentId,
    initiatedById: "admin-123",
    payment: {
      id: paymentId,
      provider: "PAYSTACK",
      providerTransactionId: transactionReference,
      amount: decimal(100),
      currency: "GHS",
      orderId,
    },
    order: {
      id: orderId,
      paymentReference: transactionReference,
    },
    items: [
      {
        orderItemId: "order-item-123",
        grossAmount: decimal(100),
        discountAmount: decimal(0),
        commissionReversal: decimal(15),
        orderItem: {
          sellerId,
          storeId,
        },
      },
    ],
    ...overrides,
  };
}

function createTransaction(lockedOverrides: any = {}) {
  const locked = createOperation(lockedOverrides);

  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: orderId }]),

    refundOperation: {
      findUnique: vi.fn().mockResolvedValue(locked),
      update: vi.fn().mockResolvedValue({}),
      findMany: vi.fn().mockResolvedValue([
        {
          amount: decimal(100),
        },
      ]),
    },

    sellerFinancialRecord: {
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockResolvedValue({}),
    },

    return: {
      updateMany: vi.fn().mockResolvedValue({ count: 0 }),
    },

    payment: {
      update: vi.fn().mockResolvedValue({}),
    },

    order: {
      update: vi.fn().mockResolvedValue({}),
    },

    auditLog: {
      create: vi.fn().mockResolvedValue({}),
    },
  };
}

function setupTransaction(tx: any) {
  vi.mocked(db.$transaction).mockImplementation(
    async (callback: any) => callback(tx) as any,
  );

  return tx;
}

function createEvent(overrides: any = {}) {
  return {
    status: "processed",
    refund_reference: refundReference,
    transaction_reference: transactionReference,
    amount: 10000,
    currency: "GHS",
    ...overrides,
  };
}

describe("finalizeRefundOperation", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.mocked(db.refundOperation.findFirst).mockResolvedValue(
      createOperation() as any,
    );
  });

  it("returns unmatched when the refund reference is missing", async () => {
    const result = await finalizeRefundOperation({
      status: "processed",
      amount: 10000,
      currency: "GHS",
    });

    expect(result).toEqual({
      matched: false,
      reason: "Refund reference not supplied.",
    });

    expect(db.refundOperation.findFirst).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("returns unmatched when the refund operation does not exist", async () => {
    vi.mocked(db.refundOperation.findFirst).mockResolvedValue(null);

    const result = await finalizeRefundOperation(createEvent());

    expect(result).toEqual({
      matched: false,
      reason: "Refund operation not found.",
    });

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects unsupported provider statuses", async () => {
    await expect(
      finalizeRefundOperation(
        createEvent({ status: "unknown-status" }),
      ),
    ).rejects.toThrow("Unsupported Paystack refund status.");

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects transaction reference mismatches", async () => {
    await expect(
      finalizeRefundOperation(
        createEvent({
          transaction_reference: "wrong-transaction",
        }),
      ),
    ).rejects.toThrow("Paystack transaction reference mismatch.");

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("accepts the order payment reference as the transaction reference", async () => {
    const operation = createOperation({
      payment: {
        id: paymentId,
        providerTransactionId: "provider-transaction",
        amount: decimal(100),
        currency: "GHS",
        orderId,
      },
      order: {
        id: orderId,
        paymentReference: transactionReference,
      },
    });

    vi.mocked(db.refundOperation.findFirst).mockResolvedValue(
      operation as any,
    );

    const tx = setupTransaction(createTransaction());

    const result = await finalizeRefundOperation(createEvent());

    expect(result).toEqual(
      expect.objectContaining({
        matched: true,
        status: "SUCCEEDED",
      }),
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
  });

  it("rejects currency mismatches", async () => {
    await expect(
      finalizeRefundOperation(
        createEvent({ currency: "USD" }),
      ),
    ).rejects.toThrow("Paystack refund currency mismatch.");

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects invalid refund amounts", async () => {
    await expect(
      finalizeRefundOperation(
        createEvent({ amount: 0 }),
      ),
    ).rejects.toThrow("Invalid Paystack refund amount.");

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("rejects refund amounts that do not match the operation", async () => {
    await expect(
      finalizeRefundOperation(
        createEvent({ amount: 5000 }),
      ),
    ).rejects.toThrow("Paystack refund amount mismatch.");

    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("serializes refund finalization using an order row lock", async () => {
    const tx = setupTransaction(createTransaction());

    await finalizeRefundOperation(createEvent());

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);

    expect(db.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10000,
        timeout: 20000,
      }),
    );
  });

  it("rejects when the operation disappears inside the transaction", async () => {
    const tx = createTransaction();
    tx.refundOperation.findUnique.mockResolvedValue(null);

    setupTransaction(tx);

    await expect(
      finalizeRefundOperation(createEvent()),
    ).rejects.toThrow("Refund operation disappeared.");
  });

  it("does not duplicate successful refund processing", async () => {
    const tx = createTransaction({ status: "SUCCEEDED" });

    setupTransaction(tx);

    const result = await finalizeRefundOperation(createEvent());

    expect(result).toEqual({
      matched: true,
      status: "SUCCEEDED",
      alreadyFinalized: true,
    });

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
    expect(tx.refundOperation.update).not.toHaveBeenCalled();
  });

  it("does not duplicate failed refund processing", async () => {
    const tx = createTransaction({ status: "FAILED" });

    setupTransaction(tx);

    const result = await finalizeRefundOperation(
      createEvent({ status: "failed" }),
    );

    expect(result).toEqual({
      matched: true,
      status: "FAILED",
      alreadyFinalized: true,
    });

    expect(tx.refundOperation.update).not.toHaveBeenCalled();
  });

  it("does not duplicate reconciliation notifications", async () => {
    const tx = createTransaction({
      status: "REQUIRES_RECONCILIATION",
    });

    setupTransaction(tx);

    const result = await finalizeRefundOperation(
      createEvent({ status: "needs-attention" }),
    );

    expect(result).toEqual({
      matched: true,
      status: "REQUIRES_RECONCILIATION",
      alreadyFinalized: true,
    });

    expect(tx.refundOperation.update).not.toHaveBeenCalled();
  });

  it("rejects finalization from an invalid operation status", async () => {
    const tx = createTransaction({ status: "PENDING" });

    setupTransaction(tx);

    await expect(
      finalizeRefundOperation(createEvent()),
    ).rejects.toThrow(
      "Cannot finalize refund from status PENDING.",
    );

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("keeps pending provider events in PROCESSING", async () => {
    const tx = setupTransaction(createTransaction());

    const result = await finalizeRefundOperation(
      createEvent({ status: "pending" }),
    );

    expect(result).toEqual({
      matched: true,
      status: "PROCESSING",
    });

    expect(tx.refundOperation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "PROCESSING",
        }),
      }),
    );

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("keeps processing provider events in PROCESSING", async () => {
    const tx = setupTransaction(createTransaction());

    const result = await finalizeRefundOperation(
      createEvent({ status: "processing" }),
    );

    expect(result).toEqual({
      matched: true,
      status: "PROCESSING",
    });

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("moves needs-attention events to reconciliation", async () => {
    const tx = setupTransaction(createTransaction());

    const result = await finalizeRefundOperation(
      createEvent({ status: "needs-attention" }),
    );

    expect(result).toEqual({
      matched: true,
      status: "REQUIRES_RECONCILIATION",
    });

    expect(tx.refundOperation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      }),
    );

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("marks failed provider events as FAILED without accounting entries", async () => {
    const tx = setupTransaction(createTransaction());

    const result = await finalizeRefundOperation(
      createEvent({ status: "failed" }),
    );

    expect(result).toEqual({
      matched: true,
      status: "FAILED",
    });

    expect(tx.refundOperation.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
        }),
      }),
    );

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("creates refund, discount reversal and fee reversal ledger entries", async () => {
    const tx = setupTransaction(
      createTransaction({
        items: [
          {
            orderItemId: "order-item-123",
            grossAmount: decimal(100),
            discountAmount: decimal(10),
            commissionReversal: decimal(15),
            orderItem: {
              sellerId,
              storeId,
            },
          },
        ],
      }),
    );

    await finalizeRefundOperation(createEvent());

    expect(tx.sellerFinancialRecord.create).toHaveBeenCalledTimes(3);

    expect(tx.sellerFinancialRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          sellerId,
          storeId,
          orderId,
          refundOperationId: operationId,
          type: "REFUND",
          amount: -100,
          currency: "GHS",
        }),
      }),
    );

    expect(tx.sellerFinancialRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "DISCOUNT_REVERSAL",
          amount: 10,
        }),
      }),
    );

    expect(tx.sellerFinancialRecord.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          type: "FEE_REVERSAL",
          amount: 15,
        }),
      }),
    );
  });

  it("rejects accounting when refund ledger records already exist", async () => {
    const tx = createTransaction();

    tx.sellerFinancialRecord.findMany.mockResolvedValue([
      { id: "existing-record" },
    ]);

    setupTransaction(tx);

    await expect(
      finalizeRefundOperation(createEvent()),
    ).rejects.toThrow(
      "Refund accounting records already exist. Manual reconciliation required.",
    );

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("rejects refund items without a seller", async () => {
    const tx = setupTransaction(
      createTransaction({
        items: [
          {
            orderItemId: "order-item-123",
            grossAmount: decimal(100),
            discountAmount: decimal(0),
            commissionReversal: decimal(15),
            orderItem: {
              sellerId: null,
              storeId: null,
            },
          },
        ],
      }),
    );

    await expect(
      finalizeRefundOperation(createEvent()),
    ).rejects.toThrow(
      "Refund item order-item-123 has no seller.",
    );

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();
  });

  it("marks a linked received return as REFUNDED", async () => {
    const tx = setupTransaction(createTransaction());

    tx.return.updateMany.mockResolvedValue({ count: 1 });

    await finalizeRefundOperation(createEvent());

    expect(tx.return.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          refundOperationId: operationId,
          status: "RECEIVED",
        },
        data: expect.objectContaining({
          status: "REFUNDED",
          refundAmount: decimal(100),
          refundedAt: expect.any(Date),
        }),
      }),
    );
  });

  it("rejects multiple returns linked to one refund operation", async () => {
    const tx = setupTransaction(createTransaction());

    tx.return.updateMany.mockResolvedValue({ count: 2 });

    await expect(
      finalizeRefundOperation(createEvent()),
    ).rejects.toThrow(
      "Multiple returns linked to one refund operation.",
    );
  });

  it("rejects successful refunds exceeding the original payment", async () => {
    const tx = setupTransaction(createTransaction());

    tx.refundOperation.findMany.mockResolvedValue([
      { amount: decimal(100) },
      { amount: decimal(10) },
    ]);

    await expect(
      finalizeRefundOperation(createEvent()),
    ).rejects.toThrow(
      "Successful refunds exceed the original payment. Reconciliation required.",
    );

    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it("marks the payment and order REFUNDED when the full payment is refunded", async () => {
    const tx = setupTransaction(createTransaction());

    const result = await finalizeRefundOperation(createEvent());

    expect(result).toEqual({
      matched: true,
      status: "SUCCEEDED",
      totalRefundedCents: 10000,
      originalPaymentCents: 10000,
    });

    expect(tx.payment.update).toHaveBeenCalledWith({
      where: { id: paymentId },
      data: { status: "REFUNDED" },
    });

    expect(tx.order.update).toHaveBeenCalledWith({
      where: { id: orderId },
      data: { status: "REFUNDED" },
    });
  });

  it("does not mark the payment or order refunded after a partial refund", async () => {
    const tx = createTransaction();

    tx.refundOperation.findMany.mockResolvedValue([
      { amount: decimal(50) },
    ]);

    setupTransaction(tx);

    const result = await finalizeRefundOperation(
      createEvent({ amount: 10000 }),
    );

    expect(result).toEqual(
      expect.objectContaining({
        matched: true,
        status: "SUCCEEDED",
        totalRefundedCents: 5000,
        originalPaymentCents: 10000,
      }),
    );

    expect(tx.payment.update).not.toHaveBeenCalled();
    expect(tx.order.update).not.toHaveBeenCalled();
  });

  it("writes the refund success audit record", async () => {
    const tx = setupTransaction(createTransaction());

    await finalizeRefundOperation(createEvent());

    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "admin-123",
          action: "REFUND_OPERATION_SUCCEEDED",
          resourceType: "RefundOperation",
          resourceId: operationId,
        }),
      }),
    );

    expect(tx.auditLog.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "ORDER_REFUNDED",
          resourceType: "Order",
          resourceId: orderId,
        }),
      }),
    );
  });
});