
import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { handleFailedPayment } from "@/lib/payments/handle-failed-payment";

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: vi.fn(),
  },
}));

const sellerId = "seller-1";
const storeId = "store-1";
const orderId = "order-12345678";
const discountCodeId = "discount-1";
const flashDealId = "flash-deal-1";

function createCurrentItem() {
  return {
    id: "item-1",
    offerId: "offer-1",
    storeId,
    sellerId,
    variantId: "variant-1",
    flashDealId,
    quantity: 2,

    offer: {
      id: "offer-1",
      sellerId,
      storeId,
      variantId: "variant-1",

      store: {
        id: storeId,
        sellerId,
      },
    },

    variant: {
      product: {
        sellerId,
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
    quantity: 3,

    offer: null,

    variant: {
      product: {
        sellerId,
      },
    },
  };
}

function createOrder(
  item: any,
  options: {
    status?: string;
    discountCodeId?: string | null;
  } = {},
) {
  return {
    id: orderId,
    status: options.status ?? "PENDING",
    discountCodeId: options.discountCodeId ?? null,
    items: [item],
  };
}

function setupTransaction(
  order: any,
  options: {
    paymentClaimCount?: number;
    orderUpdateCount?: number;
    offerRestoreCount?: number;
    variantRestoreCount?: number;
    flashDealReleaseCount?: number;
    discountReleaseCount?: number;
  } = {},
) {
  const tx = {
    order: {
      findUnique: vi.fn().mockResolvedValue(order),

      updateMany: vi.fn().mockResolvedValue({
        count: options.orderUpdateCount ?? 1,
      }),
    },

    payment: {
      updateMany: vi.fn().mockResolvedValue({
        count: options.paymentClaimCount ?? 1,
      }),
    },

    sellerOffer: {
      updateMany: vi.fn().mockResolvedValue({
        count: options.offerRestoreCount ?? 1,
      }),
    },

    productVariant: {
      updateMany: vi.fn().mockResolvedValue({
        count: options.variantRestoreCount ?? 1,
      }),
    },

    flashDeal: {
      updateMany: vi.fn().mockResolvedValue({
        count: options.flashDealReleaseCount ?? 1,
      }),
    },

    discountCode: {
      updateMany: vi.fn().mockResolvedValue({
        count: options.discountReleaseCount ?? 1,
      }),
    },
  };

  vi.mocked(db.$transaction).mockImplementation(
    async (callback: any) => callback(tx) as any,
  );

  return tx;
}

const failureInput = {
  orderId,
  paystackResponse: {
    status: "failed",
    gateway_response: "Insufficient funds",
  },
  failureReason: "Insufficient funds",
  verifiedVia: "verify" as const,
};

describe("handleFailedPayment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("restores SellerOffer inventory for current checkout", async () => {
    const order = createOrder(createCurrentItem());
    const tx = setupTransaction(order);

    const result = await handleFailedPayment(failureInput);

    expect(result).toEqual({
      processed: true,
    });

    expect(tx.payment.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          orderId,
          status: "PENDING",
        },
        data: expect.objectContaining({
          status: "FAILED",
        }),
      }),
    );

    expect(tx.order.updateMany).toHaveBeenCalledWith({
      where: {
        id: orderId,
        status: "PENDING",
      },
      data: {
        status: "CANCELLED",
      },
    });

    expect(tx.sellerOffer.updateMany).toHaveBeenCalledWith({
      where: {
        id: "offer-1",
        sellerId,
        storeId,
        variantId: "variant-1",
      },
      data: {
        stockQuantity: {
          increment: 2,
        },
      },
    });

    expect(tx.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it("restores ProductVariant inventory for legacy checkout", async () => {
    const order = createOrder(createLegacyItem());
    const tx = setupTransaction(order);

    const result = await handleFailedPayment(failureInput);

    expect(result).toEqual({
      processed: true,
    });

    expect(tx.productVariant.updateMany).toHaveBeenCalledWith({
      where: {
        id: "variant-1",
        product: {
          is: {
            sellerId,
          },
        },
      },
      data: {
        stockQuantity: {
          increment: 3,
        },
      },
    });

    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
  });

  it("rejects invalid SellerOffer ownership", async () => {
    const item = createCurrentItem();

    item.offer.sellerId = "another-seller";

    const order = createOrder(item);
    const tx = setupTransaction(order);

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(
      /Seller-offer ownership validation failed/,
    );

    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
  });

  it("rejects invalid legacy product ownership", async () => {
    const item = createLegacyItem();

    item.variant.product.sellerId = "another-seller";

    const order = createOrder(item);
    const tx = setupTransaction(order);

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(
      /Legacy product ownership validation failed/,
    );

    expect(tx.productVariant.updateMany).not.toHaveBeenCalled();
  });

  it("does not restore inventory when payment was already claimed", async () => {
    const order = createOrder(createCurrentItem());

    const tx = setupTransaction(order, {
      paymentClaimCount: 0,
    });

    const result = await handleFailedPayment(failureInput);

    expect(result).toEqual({
      processed: false,
    });

    expect(tx.order.updateMany).not.toHaveBeenCalled();
    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
    expect(tx.productVariant.updateMany).not.toHaveBeenCalled();
    expect(tx.flashDeal.updateMany).not.toHaveBeenCalled();
  });

  it("does not process an order that is no longer pending", async () => {
    const order = createOrder(createCurrentItem(), {
      status: "CANCELLED",
    });

    const tx = setupTransaction(order);

    const result = await handleFailedPayment(failureInput);

    expect(result).toEqual({
      processed: false,
    });

    expect(tx.payment.updateMany).not.toHaveBeenCalled();
    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
  });

  it("releases flash-deal reservations after restoring inventory", async () => {
    const order = createOrder(createCurrentItem());
    const tx = setupTransaction(order);

    await handleFailedPayment(failureInput);

    expect(tx.flashDeal.updateMany).toHaveBeenCalledWith({
      where: {
        id: flashDealId,
        reservedQuantity: {
          gte: 2,
        },
      },
      data: {
        reservedQuantity: {
          decrement: 2,
        },
      },
    });
  });

  it("releases discount-code usage after failed payment", async () => {
    const order = createOrder(createCurrentItem(), {
      discountCodeId,
    });

    const tx = setupTransaction(order);

    await handleFailedPayment(failureInput);

    expect(tx.discountCode.updateMany).toHaveBeenCalledWith({
      where: {
        id: discountCodeId,
        usedCount: {
          gt: 0,
        },
      },
      data: {
        usedCount: {
          decrement: 1,
        },
      },
    });
  });

  it("rejects invalid order quantities", async () => {
    const item = createCurrentItem();

    item.quantity = 0;

    const order = createOrder(item);
    const tx = setupTransaction(order);

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(/Invalid quantity/);

    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
  });

  it("rejects an order that cannot be cancelled", async () => {
    const order = createOrder(createCurrentItem());

    const tx = setupTransaction(order, {
      orderUpdateCount: 0,
    });

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(
      /could not be cancelled after payment failure/,
    );

    expect(tx.sellerOffer.updateMany).not.toHaveBeenCalled();
  });

  it("rejects when SellerOffer inventory cannot be restored", async () => {
    const order = createOrder(createCurrentItem());

    const tx = setupTransaction(order, {
      offerRestoreCount: 0,
    });

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(
      /Could not restore seller-offer inventory/,
    );
  });

  it("rejects when legacy ProductVariant inventory cannot be restored", async () => {
    const order = createOrder(createLegacyItem());

    const tx = setupTransaction(order, {
      variantRestoreCount: 0,
    });

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(
      /Could not restore legacy product inventory/,
    );
  });

  it("rejects when flash-deal reservation cannot be released", async () => {
    const order = createOrder(createCurrentItem());

    const tx = setupTransaction(order, {
      flashDealReleaseCount: 0,
    });

    await expect(
      handleFailedPayment(failureInput),
    ).rejects.toThrow(
      /Could not release flash-deal reservation/,
    );
  });
});