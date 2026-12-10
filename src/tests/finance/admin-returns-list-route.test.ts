import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  db: {
    return: {
      findMany: vi.fn(),
    },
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

import { GET } from "@/app/api/admin/returns/route";

const returns = [
  {
    id: "return-1",
    status: "REQUESTED",
    quantity: 1,
    reason: "DAMAGED",
    order: {
      id: "order-1",
      user: {
        id: "customer-1",
        firstName: "John",
        lastName: "Doe",
        email: "john@example.com",
        phone: "0240000000",
      },
    },
    orderItem: {
      id: "item-1",
      variant: {
        id: "variant-1",
        product: {
          id: "product-1",
          name: "Laptop",
        },
      },
    },
    refundOperation: null,
  },
];

function createRequest(status?: string) {
  const url = new URL("http://localhost/api/admin/returns");

  if (status !== undefined) {
    url.searchParams.set("status", status);
  }

  return new Request(url.toString(), {
    method: "GET",
  });
}

async function callRoute(status?: string) {
  return GET(createRequest(status));
}

describe("Admin returns listing API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: {
        id: "super-admin-123",
        role: "SUPER_ADMIN",
      },
    });

    mocks.db.return.findMany.mockResolvedValue(returns);
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(mocks.db.return.findMany).not.toHaveBeenCalled();
  });

  it("rejects sessions without SUPER_ADMIN role", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: "admin-123",
        role: "ADMIN",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(mocks.db.return.findMany).not.toHaveBeenCalled();
  });

  it("rejects CUSTOMER role", async () => {
    mocks.getServerSession.mockResolvedValue({
      user: {
        id: "customer-123",
        role: "CUSTOMER",
      },
    });

    const response = await callRoute();

    expect(response.status).toBe(403);
  });

  it("returns all return requests when no status filter is provided", async () => {
    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.returns).toEqual(returns);

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: undefined,
      }),
    );
  });

  it.each([
    "REQUESTED",
    "APPROVED",
    "REJECTED",
    "RECEIVED",
    "REFUNDED",
  ])("supports the %s status filter", async (status) => {
    const response = await callRoute(status);

    expect(response.status).toBe(200);

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status },
      }),
    );
  });

  it("rejects unsupported status filters", async () => {
    const response = await callRoute("PROCESSING");

    expect(response.status).toBe(400);
    expect(mocks.db.return.findMany).not.toHaveBeenCalled();
  });

  it("rejects lowercase status filters", async () => {
    const response = await callRoute("requested");

    expect(response.status).toBe(400);
  });

  it("rejects empty status filters only when supplied as invalid values", async () => {
    const response = await callRoute("");

    expect(response.status).toBe(200);

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: undefined,
      }),
    );
  });

  it("includes customer details", async () => {
    await callRoute();

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          order: {
            include: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  email: true,
                  phone: true,
                },
              },
            },
          },
        }),
      }),
    );
  });

  it("includes order item, variant and product information", async () => {
    await callRoute();

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          orderItem: {
            include: {
              variant: {
                include: {
                  product: true,
                },
              },
            },
          },
        }),
      }),
    );
  });

  it("includes associated refund operation details", async () => {
    await callRoute();

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        include: expect.objectContaining({
          refundOperation: true,
        }),
      }),
    );
  });

  it("sorts return requests newest first", async () => {
    await callRoute();

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        orderBy: {
          createdAt: "desc",
        },
      }),
    );
  });

  it("limits results to 100 records", async () => {
    await callRoute();

    expect(mocks.db.return.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 100,
      }),
    );
  });

  it("returns an empty array when there are no return requests", async () => {
    mocks.db.return.findMany.mockResolvedValue([]);

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.returns).toEqual([]);
  });

  it("returns database results without changing their structure", async () => {
    const expected = [
      ...returns,
      {
        id: "return-2",
        status: "APPROVED",
        order: {
          id: "order-2",
          user: null,
        },
        orderItem: null,
        refundOperation: {
          id: "refund-2",
          status: "PROCESSING",
        },
      },
    ];

    mocks.db.return.findMany.mockResolvedValue(expected);

    const response = await callRoute();
    const data = await response.json();

    expect(data.returns).toEqual(expected);
  });

  it("returns 500 when the database query fails", async () => {
    mocks.db.return.findMany.mockRejectedValue(
      new Error("Database unavailable"),
    );

    const response = await callRoute();
    const data = await response.json();

    expect(response.status).toBe(500);
    expect(data.error).toBe(
      "Unable to retrieve return requests.",
    );
  });
});