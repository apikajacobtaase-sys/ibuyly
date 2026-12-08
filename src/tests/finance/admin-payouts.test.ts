 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  userFindUnique: vi.fn(),
  payoutFindMany: vi.fn(),
  payoutFindUnique: vi.fn(),
  payoutUpdate: vi.fn(),
  sellerFinancialRecordCreate: vi.fn(),
  auditLogCreate: vi.fn(),
  sellerProfileFindUnique: vi.fn(),
  notificationCreate: vi.fn(),
  transaction: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: mocks.userFindUnique,
    },
    payout: {
      findMany: mocks.payoutFindMany,
      findUnique: mocks.payoutFindUnique,
    },
    sellerProfile: {
      findUnique: mocks.sellerProfileFindUnique,
    },
    notification: {
      create: mocks.notificationCreate,
    },
    $transaction: mocks.transaction,
  },
}));

import { GET, PATCH } from "@/app/api/admin/payouts/route";

const payout = {
  id: "clpayout123456789012345",
  sellerId: "seller-1",
  amount: 125.5,
  currency: "GHS",
  status: "PROCESSING",
  paymentMethod: "MOBILE_MONEY",
  paymentDetails: {
    network: "MTN",
  },
  processedAt: new Date("2026-12-06T10:00:00Z"),
  paidAt: null,
  processedBy: "admin-1",
  notes: null,
  createdAt: new Date("2026-12-06T09:00:00Z"),
};

const tx = {
  $queryRaw: mocks.queryRaw,
  payout: {
    findUnique: mocks.payoutFindUnique,
    update: mocks.payoutUpdate,
  },
  sellerFinancialRecord: {
    create: mocks.sellerFinancialRecordCreate,
  },
  auditLog: {
    create: mocks.auditLogCreate,
  },
};

function makeRequest(body: unknown) {
  return new Request("http://localhost:3000/api/admin/payouts", {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });
}

function setAdmin() {
  mocks.getServerSession.mockResolvedValue({
    user: {
      id: "admin-1",
      email: "admin@example.com",
      role: "ADMIN",
    },
  });

  mocks.userFindUnique.mockResolvedValue({
    id: "admin-1",
    email: "admin@example.com",
    role: "ADMIN",
    isActive: true,
    accountStatus: "ACTIVE",
  });
}

describe("Admin payout API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setAdmin();

    mocks.payoutFindUnique.mockResolvedValue(payout);

    mocks.payoutUpdate.mockImplementation(
      async ({ data }: { data: Record<string, unknown> }) => ({
        ...payout,
        ...data,
      })
    );

    mocks.sellerFinancialRecordCreate.mockResolvedValue({});
    mocks.auditLogCreate.mockResolvedValue({});
    mocks.notificationCreate.mockResolvedValue({});
    mocks.sellerProfileFindUnique.mockResolvedValue({
      userId: "seller-user-1",
    });

   mocks.queryRaw
  .mockReset()
  .mockResolvedValueOnce([{ id: payout.id }])
  .mockResolvedValueOnce([])
  .mockResolvedValueOnce([]);

    mocks.transaction.mockImplementation(
      async (callback: (transaction: typeof tx) => Promise<unknown>) =>
        callback(tx)
    );
  });

  it("rejects unauthenticated administrators", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "PAID",
        paymentReference: "TX-12345",
      })
    );

    expect(response.status).toBe(401);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects users without administrator privileges", async () => {
    mocks.userFindUnique.mockResolvedValue({
      id: "user-1",
      email: "customer@example.com",
      role: "CUSTOMER",
      isActive: true,
      accountStatus: "ACTIVE",
    });

    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "PAID",
        paymentReference: "TX-12345",
      })
    );

    expect(response.status).toBe(403);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects invalid payout status transitions", async () => {
    mocks.payoutFindUnique.mockResolvedValue({
      ...payout,
      status: "PAID",
    });

    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "PAID",
        paymentReference: "TX-12345",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.payoutUpdate).not.toHaveBeenCalled();
    expect(mocks.sellerFinancialRecordCreate).not.toHaveBeenCalled();
  });

  it("requires a payment reference before marking a payout as paid", async () => {
    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "PAID",
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.payoutUpdate).not.toHaveBeenCalled();
    expect(mocks.sellerFinancialRecordCreate).not.toHaveBeenCalled();
  });

  it("rejects duplicate payment references", async () => {
    mocks.queryRaw
      .mockReset()
      .mockResolvedValueOnce([{ id: payout.id }])
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ id: "another-payout" }]);

    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "PAID",
        paymentReference: "TX-DUPLICATE",
      })
    );

    expect(response.status).toBe(409);
    expect(mocks.payoutUpdate).not.toHaveBeenCalled();
    expect(mocks.sellerFinancialRecordCreate).not.toHaveBeenCalled();
  });

  it("records paidAt and exactly one financial ledger entry when a payout is paid", async () => {
    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "PAID",
        paymentReference: "TX-20261206-001",
      })
    );

    expect(response.status).toBe(200);

    const updateCall = mocks.payoutUpdate.mock.calls[0][0];

    expect(updateCall.data.status).toBe("PAID");
    expect(updateCall.data.paidAt).toBeInstanceOf(Date);

    expect(
      updateCall.data.paidAt.getTime()
    ).toBeGreaterThan(0);

    expect(mocks.sellerFinancialRecordCreate).toHaveBeenCalledTimes(1);

    expect(mocks.sellerFinancialRecordCreate).toHaveBeenCalledWith({
      data: expect.objectContaining({
        sellerId: payout.sellerId,
        storeId: null,
        type: "PAYOUT",
        amount: -payout.amount,
        currency: payout.currency,
      }),
    });

    expect(mocks.auditLogCreate).toHaveBeenCalledTimes(1);
    expect(mocks.notificationCreate).toHaveBeenCalledTimes(1);
  });

  it("does not create a payout ledger entry when the payout is only approved", async () => {
    mocks.payoutFindUnique.mockResolvedValue({
      ...payout,
      status: "PENDING",
    });

    mocks.queryRaw.mockReset().mockResolvedValueOnce([{ id: payout.id }]);

    const response = await PATCH(
      makeRequest({
        payoutId: payout.id,
        status: "APPROVED",
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.payoutUpdate).toHaveBeenCalled();
    expect(mocks.sellerFinancialRecordCreate).not.toHaveBeenCalled();
  });

  it("returns the actual paidAt timestamp in the GET response", async () => {
    const actualPaidAt = new Date("2026-12-06T14:00:00Z");

    mocks.payoutFindMany.mockResolvedValue([
      {
        ...payout,
        status: "PAID",
        paidAt: actualPaidAt,
        seller: {
          businessName: "Jacob Electronics",
          user: {
            email: "seller@example.com",
          },
        },
      },
    ]);

    const response = await GET(
      new Request("http://localhost:3000/api/admin/payouts")
    );

    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.payouts[0].paidAt).toBe(actualPaidAt.toISOString());
  });
});