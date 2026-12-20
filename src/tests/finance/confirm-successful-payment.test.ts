 import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { confirmSuccessfulPayment } from "@/lib/payments/confirm-successful-payment";

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: vi.fn(),
  },
}));

const sellerId = "seller-1";
const storeId = "store-1";
const orderId = "order-12345678";

function decimal(value: number) {
  return new Prisma.Decimal(value);
}

function createCurrentItem(productSellerId: string | null = sellerId) {
  return {
    id: "item-1",
    offerId: "offer-1",
    storeId,
    sellerId,
    variantId: "variant-1",
    flashDealId: null,
    quantity: 1,
    price: decimal(100),
    discountAmount: decimal(10),

    offer: {
      id: "offer-1",
      status: "ACTIVE",
      sellerId,
      variantId: "variant-1",

      seller: {
        id: sellerId,
        isActive: true,
        verificationStatus: "VERIFIED",
        commissionRate: decimal(5),
      },

      store: {
        id: storeId,
        sellerId,
        isActive: true,
        approvalStatus: "APPROVED",
        commissionRateOverride: null,
        settlementAccount: null,
      },
    },

    variant: {
      isActive: true,
      product: {
        id: "product-1",
        sellerId: productSellerId,
        status: "ACTIVE",
      },
    },
  };
}

function createLegacyItem() {
  return {
    id: "legacy-item-1",
    offerId: null,
    storeId: null,
    sellerId,
    variantId: "variant-1",
    flashDealId: null,
    quantity: 1,
    price: decimal(50),
    discountAmount: decimal(0),
    offer: null,

    variant: {
      isActive: true,
      product: {
        id: "product-1",
        sellerId,
        status: "ACTIVE",
      },
    },
  };
}

function createOrder(
  item: ReturnType<typeof createCurrentItem> | ReturnType<typeof createLegacyItem>,
  total: number,
  discount = 0,
) {
  return {
    id: orderId,
    status: "PENDING",

    payment: {
      id: "payment-1",
      status: "PENDING",
      provider: "PAYSTACK",
      amount: decimal(total),
      currency: "GHS",
    },

    discountCode:
      discount > 0
        ? {
            id: "discount-1",
            sellerId,
          }
        : null,

    discountAmount: decimal(discount),
    deliveryFee: decimal(0),
    totalAmount: decimal(total),
    items: [item],
  };
}

function setupTransaction(
  order: ReturnType<typeof createOrder>,
  claimCount = 1,
) {
  const tx = {
    order: {
      findUnique: vi.fn().mockResolvedValue(order),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },

    payment: {
      updateMany: vi.fn().mockResolvedValue({ count: claimCount }),
    },

    flashDeal: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },

    orderItem: {
      update: vi.fn().mockResolvedValue({}),
    },

    sellerFinancialRecord: {
      create: vi.fn().mockResolvedValue({}),
    },

    platformSettings: {
      findUnique: vi.fn().mockResolvedValue({
        defaultCommissionRate: decimal(5),
      }),
    },

    storeSettlement: {
      create: vi.fn().mockResolvedValue({
        id: "settlement-1",
      }),
    },

    settlementEvent: {
      create: vi.fn().mockResolvedValue({
        id: "settlement-event-1",
      }),
    },
  };

  vi.mocked(db.$transaction).mockImplementation(
    async (callback: any) => callback(tx) as any,
  );

  return tx;
}

describe("confirmSuccessfulPayment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("creates Store-attributed SALE, DISCOUNT and FEE records for current checkout", async () => {
    const order = createOrder(createCurrentItem(), 90, 10);
    const tx = setupTransaction(order);

    const result = await confirmSuccessfulPayment({
      reference: "PAYSTACK-REF-001",
      verifiedVia: "webhook",
      paystackResponse: {
        status: "success",
      },
    });

    expect(result).toEqual({
      claimed: true,
      orderId,
    });

    expect(tx.payment.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.order.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.orderItem.update).toHaveBeenCalledTimes(1);

    expect(tx.platformSettings.findUnique).toHaveBeenCalledTimes(1);

    expect(tx.storeSettlement.create).toHaveBeenCalledTimes(1);
    expect(tx.settlementEvent.create).toHaveBeenCalledTimes(1);

    const records = tx.sellerFinancialRecord.create.mock.calls.map(
      (call: any) => call[0].data,
    );

    expect(records).toHaveLength(3);

    expect(records).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          sellerId,
          storeId,
          orderId,
          type: "SALE",
          amount: 100,
          currency: "GHS",
        }),

        expect.objectContaining({
          sellerId,
          storeId,
          orderId,
          type: "DISCOUNT",
          amount: -10,
          currency: "GHS",
        }),

        expect.objectContaining({
          sellerId,
          storeId,
          orderId,
          type: "FEE",
          amount: -4.5,
          currency: "GHS",
        }),
      ]),
    );

    const settlementCall = tx.storeSettlement.create.mock.calls[0][0];

    expect(settlementCall.data).toEqual(
      expect.objectContaining({
        storeId,
        orderId,
        sellerId,
        currency: "GHS",
        grossAmount: 90,
        commissionAmount: 4.5,
        netAmount: 85.5,
        status: "PENDING",
      }),
    );

    expect(settlementCall.data.idempotencyKey).toBeTruthy();
  });

  it("confirms current seller-offer checkout when the catalogue product has no assigned seller", async () => {
    const item = createCurrentItem(null);
    const order = createOrder(item, 90, 10);
    const tx = setupTransaction(order);

    const result = await confirmSuccessfulPayment({
      reference: "SHARED-CATALOGUE-REF-001",
      verifiedVia: "verify",
      paystackResponse: {
        status: "success",
      },
    });

    expect(result).toEqual({
      claimed: true,
      orderId,
    });

    expect(tx.payment.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.order.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.sellerFinancialRecord.create).toHaveBeenCalled();
    expect(tx.storeSettlement.create).toHaveBeenCalledTimes(1);
  });

  it("confirms legacy checkout without creating financial records or commission", async () => {
    const order = createOrder(createLegacyItem(), 50);
    const tx = setupTransaction(order);

    const result = await confirmSuccessfulPayment({
      reference: "LEGACY-REF-001",
      verifiedVia: "webhook",
      paystackResponse: {
        status: "success",
      },
    });

    expect(result).toEqual({
      claimed: true,
      orderId,
    });

    expect(tx.payment.updateMany).toHaveBeenCalledTimes(1);
    expect(tx.order.updateMany).toHaveBeenCalledTimes(1);

    expect(tx.orderItem.update).not.toHaveBeenCalled();

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();

    expect(tx.storeSettlement.create).not.toHaveBeenCalled();
    expect(tx.settlementEvent.create).not.toHaveBeenCalled();
  });

  it("flags legacy payment metadata for historical reconciliation", async () => {
    const order = createOrder(createLegacyItem(), 50);
    const tx = setupTransaction(order);

    await confirmSuccessfulPayment({
      reference: "LEGACY-REF-002",
      verifiedVia: "verify",
      paystackResponse: {
        status: "success",
      },
    });

    const paymentUpdate = tx.payment.updateMany.mock.calls[0][0];

    expect(paymentUpdate.data.metadata).toEqual(
      expect.objectContaining({
        legacyReconciliation: expect.objectContaining({
          status: "PENDING_RECONCILIATION",
          reason: "HISTORICAL_COMMISSION_RATE_MISSING",
          itemCount: 1,
          totalGrossAmount: 50,
          totalDiscountAmount: 0,
        }),
      }),
    );
  });

  it("rejects items with invalid seller ownership", async () => {
    const item = createCurrentItem();

    item.offer.sellerId = "another-seller";

    const order = createOrder(item, 90, 10);
    const tx = setupTransaction(order);

    await expect(
      confirmSuccessfulPayment({
        reference: "INVALID-REF-001",
        verifiedVia: "verify",
        paystackResponse: {
          status: "success",
        },
      }),
    ).rejects.toThrow(/eligibility validation failed/);

    expect(tx.payment.updateMany).not.toHaveBeenCalled();

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();

    expect(tx.storeSettlement.create).not.toHaveBeenCalled();
  });

  it("does not duplicate financial records for an already successful payment", async () => {
    const order = createOrder(createCurrentItem(), 90, 10);

    order.payment.status = "SUCCESSFUL";

    const tx = setupTransaction(order);

    const result = await confirmSuccessfulPayment({
      reference: "PAYSTACK-REF-001",
      verifiedVia: "webhook",
      paystackResponse: {
        status: "success",
      },
    });

    expect(result).toEqual({
      claimed: false,
      orderId,
    });

    expect(tx.payment.updateMany).not.toHaveBeenCalled();

    expect(tx.order.updateMany).not.toHaveBeenCalled();

    expect(tx.sellerFinancialRecord.create).not.toHaveBeenCalled();

    expect(tx.storeSettlement.create).not.toHaveBeenCalled();

    expect(tx.settlementEvent.create).not.toHaveBeenCalled();
  });
});