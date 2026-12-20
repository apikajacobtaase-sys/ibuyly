import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    sellerOffer: {
      updateMany: vi.fn(),
    },
    order: {
      create: vi.fn(),
    },
  };

  return {
    tx,
    getServerSession: vi.fn(),
    cartItemFindMany: vi.fn(),
    cartItemDeleteMany: vi.fn(),
    deliveryZoneLocalityFindFirst: vi.fn(),
    transaction: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    cartItem: {
      findMany: mocks.cartItemFindMany,
      deleteMany: mocks.cartItemDeleteMany,
    },
    deliveryZoneLocality: {
      findFirst: mocks.deliveryZoneLocalityFindFirst,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

import { POST } from "@/app/api/checkout/route";

const validCartItem = () => ({
  id: "cart-item-1",
  quantity: 1,
  variantId: "variant-1",
  offer: {
    id: "offer-1",
    sellerId: "seller-1",
    storeId: "store-1",
    status: "ACTIVE",
    price: 100,
    stockQuantity: 10,
    variantId: "variant-1",
    flashDeals: [],
    variant: {
      id: "variant-1",
      isActive: true,
      product: {
        id: "product-1",
        title: "Test product",
        status: "ACTIVE",
      },
    },
    seller: {
      id: "seller-1",
      isActive: true,
      verificationStatus: "VERIFIED",
    },
    store: {
      id: "store-1",
      sellerId: "seller-1",
      isActive: true,
      approvalStatus: "APPROVED",
      seller: {
        id: "seller-1",
        isActive: true,
        verificationStatus: "VERIFIED",
      },
    },
  },
});

const validZoneLocality = () => ({
  deliveryZone: {
    baseDeliveryFee: 10,
    minOrderValue: null,
    codEnabled: true,
    onlinePayEnabled: true,
  },
  locality: {
    name: "Sunyani",
    district: {
      name: "Sunyani Municipal",
      region: {
        name: "Bono",
      },
    },
  },
});

function checkoutRequest() {
  return new Request("http://localhost:3000/api/checkout", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      cartItemIds: ["cart-item-1"],
      localityId: "locality-1",
      paymentMethod: "COD",
      address: {
        recipientName: "Test Customer",
        phone: "0240000000",
        street: "Test Street",
      },
    }),
  });
}

async function submitCheckout() {
  return POST(checkoutRequest());
}

describe("Multi-store checkout security", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: {
        id: "customer-1",
        email: "customer@example.com",
      },
    });

    mocks.cartItemFindMany.mockResolvedValue([validCartItem()] as any);

    mocks.deliveryZoneLocalityFindFirst.mockResolvedValue(
      validZoneLocality() as any
    );

    mocks.tx.sellerOffer.updateMany.mockResolvedValue({ count: 1 });
    mocks.tx.order.create.mockResolvedValue({ id: "order-1" });

    mocks.cartItemDeleteMany.mockResolvedValue({ count: 1 });

    mocks.transaction.mockImplementation(async (callback: any) =>
      callback(mocks.tx)
    );
  });

  it("rejects checkout when the store is inactive", async () => {
    const item = validCartItem();
    item.offer.store.isActive = false;

    mocks.cartItemFindMany.mockResolvedValue([item] as any);

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.sellerOffer.updateMany).not.toHaveBeenCalled();
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
  });

  it("rejects checkout when the offer's seller is inactive", async () => {
    const item = validCartItem();
    item.offer.seller.isActive = false;

    mocks.cartItemFindMany.mockResolvedValue([item] as any);

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
  });

  it("rejects checkout when the offer's seller is not verified", async () => {
    const item = validCartItem();
    item.offer.seller.verificationStatus = "PENDING";

    mocks.cartItemFindMany.mockResolvedValue([item] as any);

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
  });

  it("rejects checkout when the store's related seller is inactive", async () => {
    const item = validCartItem();
    item.offer.store.seller.isActive = false;

    mocks.cartItemFindMany.mockResolvedValue([item] as any);

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
  });

  it("rejects checkout when the store belongs to a different seller", async () => {
    const item = validCartItem();
    item.offer.store.sellerId = "seller-2";

    mocks.cartItemFindMany.mockResolvedValue([item] as any);

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
  });

  it("rejects checkout when the store's seller relation does not match the offer seller", async () => {
    const item = validCartItem();
    item.offer.store.seller.id = "seller-2";

    mocks.cartItemFindMany.mockResolvedValue([item] as any);

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
  });

  it("rechecks seller and store eligibility during atomic stock reservation", async () => {
    const response = await submitCheckout();

    expect(response.status).toBe(200);

    expect(mocks.tx.sellerOffer.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "offer-1",
          sellerId: "seller-1",
          storeId: "store-1",
          status: "ACTIVE",
          stockQuantity: { gte: 1 },
          store: {
            is: expect.objectContaining({
              id: "store-1",
              sellerId: "seller-1",
              isActive: true,
              approvalStatus: "APPROVED",
              seller: {
                is: {
                  id: "seller-1",
                  isActive: true,
                  verificationStatus: "VERIFIED",
                },
              },
            }),
          },
          seller: {
            is: {
              id: "seller-1",
              isActive: true,
              verificationStatus: "VERIFIED",
            },
          },
        }),
      })
    );
  });

  it("does not create an order if atomic stock reservation fails", async () => {
    mocks.tx.sellerOffer.updateMany.mockResolvedValue({ count: 0 });

    const response = await submitCheckout();

    expect(response.status).toBe(409);
    expect(mocks.tx.order.create).not.toHaveBeenCalled();
    expect(mocks.cartItemDeleteMany).not.toHaveBeenCalled();
  });

  it("records the authenticated customer and originating seller/store on order items", async () => {
    const response = await submitCheckout();

    expect(response.status).toBe(200);

    expect(mocks.tx.order.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          userId: "customer-1",
          items: {
            create: [
              expect.objectContaining({
                sellerId: "seller-1",
                store: {
                  connect: {
                    id: "store-1",
                  },
                },
                offer: {
                  connect: {
                    id: "offer-1",
                  },
                },
              }),
            ],
          },
        }),
      })
    );
  });
});