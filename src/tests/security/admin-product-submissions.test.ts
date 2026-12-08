
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  productFindMany: vi.fn(),
  productFindUnique: vi.fn(),
  productFindFirst: vi.fn(),
  productUpdate: vi.fn(),
  productVariantUpdateMany: vi.fn(),
  productVariantUpdate: vi.fn(),
  sellerOfferUpdate: vi.fn(),
  storeFindFirst: vi.fn(),
  auditLogCreate: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/admin", () => ({
  requireAdmin: mocks.requireAdmin,
}));

vi.mock("@/lib/db", () => ({
  db: {
    product: {
      findMany: mocks.productFindMany,
      findUnique: mocks.productFindUnique,
      findFirst: mocks.productFindFirst,
      update: mocks.productUpdate,
    },
    productVariant: {
      updateMany: mocks.productVariantUpdateMany,
      update: mocks.productVariantUpdate,
    },
    sellerOffer: {
      update: mocks.sellerOfferUpdate,
    },
    store: {
      findFirst: mocks.storeFindFirst,
    },
    auditLog: {
      create: mocks.auditLogCreate,
    },
    $transaction: mocks.transaction,
  },
}));

import { GET, PATCH } from "@/app/api/admin/product-submissions/route";

const productId = "clh1234567890123456789012";

const admin = {
  id: "admin-1",
  email: "admin@example.com",
  role: "SUPER_ADMIN",
};

const originatingOffer = {
  id: "offer-store-1",
  sellerId: "seller-1",
  storeId: "store-1",
  variantId: "variant-1",
  price: 100,
  stockQuantity: 10,
  status: "PAUSED",
};

const product = {
  id: productId,
  title: "Test Product",
  categoryId: "category-1",
  submittedBySellerId: "seller-1",
  submissionStoreId: "store-1",
  status: "PENDING_REVIEW",
  variants: [
    {
      id: "variant-1",
      productId,
      stockQuantity: 10,
      isActive: false,
      sellerOffers: [originatingOffer],
    },
  ],
};

const tx = {
  product: {
    findUnique: mocks.productFindUnique,
    findFirst: mocks.productFindFirst,
    update: mocks.productUpdate,
  },
  productVariant: {
    updateMany: mocks.productVariantUpdateMany,
    update: mocks.productVariantUpdate,
  },
  sellerOffer: {
    update: mocks.sellerOfferUpdate,
  },
  store: {
    findFirst: mocks.storeFindFirst,
  },
  auditLog: {
    create: mocks.auditLogCreate,
  },
};

function makeRequest(body: unknown) {
  return new Request(
    "http://localhost:3000/api/admin/product-submissions",
    {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );
}

function setAdmin() {
  mocks.requireAdmin.mockResolvedValue({
    user: admin,
    error: null,
  });
}

describe("Admin product submission review security", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setAdmin();

    mocks.productFindMany.mockResolvedValue([]);
    mocks.productFindUnique.mockResolvedValue(product);
    mocks.productFindFirst.mockResolvedValue(null);

    mocks.storeFindFirst.mockResolvedValue({
      id: "store-1",
    });

    mocks.productUpdate.mockResolvedValue({});
    mocks.productVariantUpdateMany.mockResolvedValue({ count: 1 });
    mocks.productVariantUpdate.mockResolvedValue({});
    mocks.sellerOfferUpdate.mockResolvedValue({});
    mocks.auditLogCreate.mockResolvedValue({});

    mocks.transaction.mockImplementation(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx)
    );
  });

  it("rejects unauthorized requests", async () => {
    mocks.requireAdmin.mockResolvedValue({
      user: null,
      error: new Response("Unauthorized", { status: 401 }),
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects submissions without a seller", async () => {
    mocks.productFindUnique.mockResolvedValue({
      ...product,
      submittedBySellerId: null,
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.storeFindFirst).not.toHaveBeenCalled();
    expect(mocks.productUpdate).not.toHaveBeenCalled();
  });

  it("rejects historical submissions without an originating store", async () => {
    mocks.productFindUnique.mockResolvedValue({
      ...product,
      submissionStoreId: null,
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.storeFindFirst).not.toHaveBeenCalled();
    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalled();
    expect(mocks.productUpdate).not.toHaveBeenCalled();
  });

  it("rejects an originating store belonging to another seller", async () => {
    mocks.storeFindFirst.mockResolvedValue(null);

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);

    expect(mocks.storeFindFirst).toHaveBeenCalledWith({
      where: {
        id: "store-1",
        sellerId: "seller-1",
      },
      select: {
        id: true,
      },
    });

    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalled();
    expect(mocks.productUpdate).not.toHaveBeenCalled();
  });

  it("rejects submissions without an originating seller offer", async () => {
    mocks.productFindUnique.mockResolvedValue({
      ...product,
      variants: [
        {
          ...product.variants[0],
          sellerOffers: [],
        },
      ],
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalled();
  });

  it("rejects offers belonging to a different seller", async () => {
    mocks.productFindUnique.mockResolvedValue({
      ...product,
      variants: [
        {
          ...product.variants[0],
          sellerOffers: [
            {
              ...originatingOffer,
              sellerId: "another-seller",
            },
          ],
        },
      ],
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalled();
  });

  it("rejects submissions that have already been reviewed", async () => {
    mocks.productFindUnique.mockResolvedValue({
      ...product,
      status: "ACTIVE",
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.storeFindFirst).not.toHaveBeenCalled();
    expect(mocks.productUpdate).not.toHaveBeenCalled();
    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalled();
  });

  it("approves only the originating store offer when the seller has offers in multiple stores", async () => {
    const otherStoreOffer = {
      ...originatingOffer,
      id: "offer-store-2",
      storeId: "store-2",
      status: "PAUSED",
    };

    mocks.productFindUnique.mockResolvedValue({
      ...product,
      variants: [
        {
          ...product.variants[0],
          sellerOffers: [
            originatingOffer,
            otherStoreOffer,
          ],
        },
      ],
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.action).toBe("APPROVED");

    expect(mocks.productUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: productId,
        },
        data: expect.objectContaining({
          sellerId: null,
          status: "ACTIVE",
        }),
      })
    );

    expect(mocks.sellerOfferUpdate).toHaveBeenCalledTimes(1);

    expect(mocks.sellerOfferUpdate).toHaveBeenCalledWith({
      where: {
        id: "offer-store-1",
        storeId: "store-1",
      },
      data: {
        status: "ACTIVE",
      },
    });

    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: "offer-store-2",
        }),
      })
    );

    expect(mocks.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "PRODUCT_SUBMISSION_APPROVED",
          metadata: expect.objectContaining({
            storeId: "store-1",
          }),
        }),
      })
    );
  });

  it("rejects the product and pauses only its originating store offer", async () => {
    const otherStoreOffer = {
      ...originatingOffer,
      id: "offer-store-2",
      storeId: "store-2",
    };

    mocks.productFindUnique.mockResolvedValue({
      ...product,
      variants: [
        {
          ...product.variants[0],
          sellerOffers: [
            originatingOffer,
            otherStoreOffer,
          ],
        },
      ],
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "REJECT",
        reason: "The product information is insufficient.",
      })
    );

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.action).toBe("REJECTED");

    expect(mocks.productUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: productId,
        },
        data: expect.objectContaining({
          status: "REJECTED",
          reviewNote: "The product information is insufficient.",
        }),
      })
    );

    expect(mocks.sellerOfferUpdate).toHaveBeenCalledTimes(1);

    expect(mocks.sellerOfferUpdate).toHaveBeenCalledWith({
      where: {
        id: "offer-store-1",
        storeId: "store-1",
      },
      data: {
        status: "PAUSED",
      },
    });

    expect(mocks.auditLogCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          action: "PRODUCT_SUBMISSION_REJECTED",
          metadata: expect.objectContaining({
            storeId: "store-1",
          }),
        }),
      })
    );
  });

  it("prevents approval when a duplicate catalogue product exists", async () => {
    mocks.productFindFirst.mockResolvedValue({
      id: "existing-product",
      title: "Test Product",
    });

    const response = await PATCH(
      makeRequest({
        productId,
        action: "APPROVE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.productUpdate).not.toHaveBeenCalled();
    expect(mocks.sellerOfferUpdate).not.toHaveBeenCalled();
  });

  it("rejects malformed review data", async () => {
    const response = await PATCH(
      makeRequest({
        productId: "",
        action: "INVALID",
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("requires a rejection reason", async () => {
    const response = await PATCH(
      makeRequest({
        productId,
        action: "REJECT",
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("includes storeId in the admin submission GET response", async () => {
    mocks.productFindMany.mockResolvedValue([
      {
        ...product,
        seller: {
          businessName: "Test Seller",
        },
        category: {
          id: "category-1",
          name: "Electronics",
        },
        images: [],
        variants: [
          {
            ...product.variants[0],
            sellerOffers: [originatingOffer],
          },
        ],
      },
    ]);

    const response = await GET();
    const data = await response.json();

    expect(response.status).toBe(200);

    expect(data.submissions[0].variants[0].sellerOffers[0]).toEqual(
      expect.objectContaining({
        storeId: "store-1",
      })
    );
  });
});
