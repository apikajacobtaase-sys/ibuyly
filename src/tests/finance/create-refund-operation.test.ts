 import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import {
  createRefundOperation,
  createRefundOperationInTransaction,
  type CreateRefundInput,
} from "@/lib/refunds/create-refund-operation";

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: vi.fn(),
  },
}));

const orderId = "order-1";
const orderItemId = "item-1";
const sellerId = "seller-1";
const paymentId = "payment-1";

const input: CreateRefundInput = {
  orderId,
  initiatedById: "admin-1",
  initiatedByType: "ADMIN",
  reason: "Customer cancellation",
  idempotencyKey: "refund-key-123",
  items: [{ orderItemId, quantity: 1 }],
};

function decimal(value: number) {
  return new Prisma.Decimal(value);
}

function createOrder(overrides: any = {}) {
  return {
    id: orderId,
    totalAmount: decimal(110),
    deliveryFee: decimal(10),
    discountAmount: decimal(0),
    payment: {
      id: paymentId,
      status: "SUCCESSFUL",
      provider: "PAYSTACK",
      providerTransactionId: "transaction-123",
      currency: "GHS",
      amount: decimal(110),
    },
    discountCode: null,
    items: [
      {
        id: orderItemId,
        sellerId,
        offerId: "offer-1",
        variantId: "variant-1",
        quantity: 1,
        price: decimal(100),
        discountAmount: decimal(0),
        commissionAmount: decimal(15),
        status: "CANCELLED",
        offer: {
          id: "offer-1",
          sellerId,
          variantId: "variant-1",
          seller: {
            id: sellerId,
          },
        },
      },
    ],
    ...overrides,
  };
}

function createLedger() {
  return [
    {
      sellerId,
      type: "SALE",
      amount: decimal(100),
      currency: "GHS",
    },
    {
      sellerId,
      type: "FEE",
      amount: decimal(-15),
      currency: "GHS",
    },
  ];
}

function createTransaction(overrides: any = {}) {
  return {
    $queryRaw: vi.fn().mockResolvedValue([{ id: orderId }]),

    refundOperation: {
      findUnique: vi.fn().mockResolvedValue(null),
      findMany: vi.fn().mockResolvedValue([]),
      create: vi.fn().mockImplementation(async ({ data }: any) => ({
        id: "refund-1",
        ...data,
        items: data.items.create,
      })),
    },

    order: {
      findUnique: vi.fn().mockResolvedValue(createOrder()),
    },

    sellerFinancialRecord: {
      findMany: vi.fn().mockResolvedValue(createLedger()),
    },

    ...overrides,
  };
}

function setupTransaction(tx: any) {
  vi.mocked(db.$transaction).mockImplementation(
    async (callback: any) => callback(tx) as any,
  );

  return tx;
}

describe("createRefundOperation", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("successfully creates a refund operation", async () => {
    const tx = setupTransaction(createTransaction());

    const result = await createRefundOperationInTransaction(
      tx as any,
      input,
    );

    expect(result).toEqual(
      expect.objectContaining({
        id: "refund-1",
        orderId,
        paymentId,
        amount: 100,
        merchandiseAmount: 100,
        deliveryFeeAmount: 0,
        currency: "GHS",
        provider: "PAYSTACK",
        status: "PENDING",
        idempotencyKey: input.idempotencyKey,
      }),
    );

    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.refundOperation.create).toHaveBeenCalledTimes(1);

    expect(tx.refundOperation.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          amount: 100,
          merchandiseAmount: 100,
          status: "PENDING",
        }),
        include: {
          items: true,
        },
      }),
    );
  });

  it("rejects an empty refund request", async () => {
    const tx = createTransaction();

    await expect(
      createRefundOperationInTransaction(tx as any, {
        ...input,
        items: [],
      }),
    ).rejects.toThrow("A refund must contain at least one item");

    expect(tx.order.findUnique).not.toHaveBeenCalled();
  });

  it("rejects duplicate refund items", async () => {
    const tx = createTransaction();

    await expect(
      createRefundOperationInTransaction(tx as any, {
        ...input,
        items: [
          { orderItemId, quantity: 1 },
          { orderItemId, quantity: 1 },
        ],
      }),
    ).rejects.toThrow("Invalid or duplicate refund item.");

    expect(tx.order.findUnique).not.toHaveBeenCalled();
  });

  it("rejects invalid refund quantities", async () => {
    const tx = createTransaction();

    await expect(
      createRefundOperationInTransaction(tx as any, {
        ...input,
        items: [{ orderItemId, quantity: 0 }],
      }),
    ).rejects.toThrow("Invalid or duplicate refund item.");
  });

  it("rejects an order that cannot be found", async () => {
    const tx = createTransaction();

    tx.$queryRaw.mockResolvedValue([]);

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow("Order not found.");

    expect(tx.order.findUnique).not.toHaveBeenCalled();
  });

  it("rejects unsuccessful payments", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        payment: {
          id: paymentId,
          status: "PENDING",
          provider: "PAYSTACK",
          providerTransactionId: "transaction-123",
          currency: "GHS",
          amount: decimal(110),
        },
      }),
    );

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow("A successful Paystack payment");

    expect(tx.refundOperation.create).not.toHaveBeenCalled();
  });

  it("rejects payments with unsupported currencies", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        payment: {
          id: paymentId,
          status: "SUCCESSFUL",
          provider: "PAYSTACK",
          providerTransactionId: "transaction-123",
          currency: "USD",
          amount: decimal(110),
        },
      }),
    );

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow("Unsupported refund currency.");
  });

  it("rejects order and payment amount mismatches", async () => {
    const tx = createTransaction();

    tx.order.findUnique.mockResolvedValue(
      createOrder({
        totalAmount: decimal(100),
      }),
    );

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow(
      "Order total and successful payment do not reconcile.",
    );
  });

  it("rejects invalid seller ownership relationships", async () => {
    const order = createOrder();
    order.items[0].offer.sellerId = "another-seller";

    const tx = createTransaction();
    tx.order.findUnique.mockResolvedValue(order);

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow(
      /Seller ownership or offer relationship is invalid/,
    );

    expect(tx.refundOperation.create).not.toHaveBeenCalled();
  });

  it("rejects refunds when the original seller ledger does not reconcile", async () => {
    const tx = createTransaction();

    tx.sellerFinancialRecord.findMany.mockResolvedValue([
      {
        sellerId,
        type: "SALE",
        amount: decimal(90),
        currency: "GHS",
      },
      {
        sellerId,
        type: "FEE",
        amount: decimal(-15),
        currency: "GHS",
      },
    ]);

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow(/SALE ledger does not match/);

    expect(tx.refundOperation.create).not.toHaveBeenCalled();
  });

  it("rejects refund reservations exceeding the original item quantity", async () => {
    const tx = createTransaction();

    tx.refundOperation.findMany.mockResolvedValue([
      {
        amount: decimal(100),
        deliveryFeeAmount: decimal(0),
        items: [
          {
            orderItemId,
            refundedQuantity: 1,
            discountAmount: decimal(0),
            commissionReversal: decimal(15),
          },
        ],
      },
    ]);

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow(
      "Requested refund exceeds the remaining refundable quantity.",
    );

    expect(tx.refundOperation.create).not.toHaveBeenCalled();
  });

  it("returns an existing operation for an identical idempotent request", async () => {
    const existing = {
      id: "existing-refund",
      orderId,
      reason: input.reason,
      initiatedById: input.initiatedById!,
      initiatedByType: input.initiatedByType,
      deliveryFeeAmount: decimal(0),
      items: [
        {
          orderItemId,
          refundedQuantity: 1,
        },
      ],
    };

    const tx = createTransaction();
    tx.refundOperation.findUnique.mockResolvedValue(existing);

    const result = await createRefundOperationInTransaction(
      tx as any,
      input,
    );

    expect(result).toBe(existing);
    expect(tx.order.findUnique).not.toHaveBeenCalled();
    expect(tx.refundOperation.create).not.toHaveBeenCalled();
  });

  it("rejects reuse of an idempotency key for a different request", async () => {
    const tx = createTransaction();

    tx.refundOperation.findUnique.mockResolvedValue({
      id: "existing-refund",
      orderId,
      reason: "Different reason",
      initiatedById: input.initiatedById!,
      initiatedByType: input.initiatedByType,
      deliveryFeeAmount: decimal(0),
      items: [
        {
          orderItemId,
          refundedQuantity: 1,
        },
      ],
    });

    await expect(
      createRefundOperationInTransaction(tx as any, input),
    ).rejects.toThrow(
      "Idempotency key was already used for a different refund request.",
    );
  });

  it("creates an authorized delivery-fee refund after all items are cancelled", async () => {
    const tx = setupTransaction(createTransaction());

    tx.refundOperation.findMany.mockResolvedValue([
      {
        amount: decimal(100),
        deliveryFeeAmount: decimal(0),
        items: [
          {
            orderItemId,
            refundedQuantity: 1,
            discountAmount: decimal(0),
            commissionReversal: decimal(15),
          },
        ],
      },
    ]);

    const result = await createRefundOperationInTransaction(
      tx as any,
      {
        ...input,
        items: [],
        includeDeliveryFee: true,
      },
    );

    expect(result).toEqual(
      expect.objectContaining({
        amount: 10,
        merchandiseAmount: 0,
        deliveryFeeAmount: 10,
      }),
    );
  });

  it("rejects delivery-fee refunds when items are not cancelled", async () => {
    const order = createOrder();
    order.items[0].status = "DELIVERED";

    const tx = createTransaction();
    tx.order.findUnique.mockResolvedValue(order);

    await expect(
      createRefundOperationInTransaction(tx as any, {
        ...input,
        includeDeliveryFee: true,
      }),
    ).rejects.toThrow(
      "Delivery fee can only be refunded after every order item is cancelled and fully accounted for.",
    );
  });

  it("runs the public function inside a serializable transaction", async () => {
    const tx = createTransaction();
    setupTransaction(tx);

    await createRefundOperation(input);

    expect(db.$transaction).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 10000,
        timeout: 20000,
      }),
    );
  });
});