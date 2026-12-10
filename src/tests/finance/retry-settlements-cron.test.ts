import { beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { initiateStoreSettlement } from "@/lib/settlements/paystack-transfer";
import { GET } from "@/app/api/cron/retry-settlements/route";

vi.mock("@/lib/db", () => ({
  db: {
    storeSettlement: {
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/settlements/paystack-transfer", () => ({
  initiateStoreSettlement: vi.fn(),
}));

const settlement1 = { id: "settlement-1" };
const settlement2 = { id: "settlement-2" };

function createRequest(secret?: string) {
  return new Request(
    "http://localhost/api/cron/retry-settlements",
    {
      method: "GET",
      headers: secret
        ? { authorization: `Bearer ${secret}` }
        : {},
    },
  );
}

describe("Settlement retry cron", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.CRON_SECRET = "test-cron-secret";
    process.env.PAYSTACK_SECRET_KEY = "test-paystack-secret";

    vi.mocked(db.storeSettlement.findMany).mockResolvedValue(
      [] as any,
    );

    vi.mocked(initiateStoreSettlement).mockResolvedValue({
      success: true,
      settlementId: settlement1.id,
      reference: "test-reference",
      transferCode: "TRF_test",
      providerStatus: "pending",
      message: "Transfer initiated",
    });
  });

  it("rejects requests without authorization", async () => {
    const response = await GET(createRequest());

    expect(response.status).toBe(401);
    expect(db.storeSettlement.findMany).not.toHaveBeenCalled();
  });

  it("rejects requests with an invalid cron secret", async () => {
    const response = await GET(
      createRequest("wrong-secret"),
    );

    expect(response.status).toBe(401);
    expect(db.storeSettlement.findMany).not.toHaveBeenCalled();
  });

  it("rejects requests when the cron secret is missing", async () => {
    delete process.env.CRON_SECRET;

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    expect(response.status).toBe(401);
    expect(db.storeSettlement.findMany).not.toHaveBeenCalled();
  });
it("counts insufficient-balance retries as scheduled retries, not failures", async () => {
  vi.mocked(db.storeSettlement.findMany).mockResolvedValue(
    [settlement1] as any,
  );

  vi.mocked(initiateStoreSettlement).mockRejectedValue(
    new Error(
      "Insufficient Paystack balance. Settlement retry scheduled.",
    ),
  );

  const response = await GET(
    createRequest("test-cron-secret"),
  );

  const body = await response.json();

  expect(response.status).toBe(200);
  expect(body.examined).toBe(1);
  expect(body.initiated).toBe(0);
  expect(body.scheduledRetries).toBe(1);
  expect(body.failedToInitiate).toBe(0);
  expect(body.errors).toHaveLength(0);
});
  it("returns an error when Paystack credentials are missing", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    expect(response.status).toBe(500);
    expect(db.storeSettlement.findMany).not.toHaveBeenCalled();
  });

  it("selects only due pending settlements with confirmed orders", async () => {
    vi.mocked(db.storeSettlement.findMany).mockResolvedValue(
      [settlement1] as any,
    );

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    expect(response.status).toBe(200);

    expect(db.storeSettlement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          status: "PENDING",
          attemptCount: {
            gt: 0,
            lt: 3,
          },
          nextRetryAt: {
            lte: expect.any(Date),
          },
          order: {
            status: "CONFIRMED",
          },
        }),
      }),
    );

    expect(initiateStoreSettlement).toHaveBeenCalledWith(
      settlement1.id,
    );
  });

  it("processes no more than two settlements per execution", async () => {
    vi.mocked(db.storeSettlement.findMany).mockResolvedValue(
      [settlement1, settlement2] as any,
    );

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    expect(response.status).toBe(200);

    expect(db.storeSettlement.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 2,
      }),
    );

    expect(initiateStoreSettlement).toHaveBeenCalledTimes(2);
  });

  it("continues processing when an individual settlement fails", async () => {
    vi.mocked(db.storeSettlement.findMany).mockResolvedValue(
      [settlement1, settlement2] as any,
    );

    vi.mocked(initiateStoreSettlement)
      .mockRejectedValueOnce(
        new Error("Transfer initiation failed"),
      )
      .mockResolvedValueOnce({
        success: true,
        settlementId: settlement2.id,
        reference: "test-reference-2",
        transferCode: "TRF_test2",
        providerStatus: "pending",
        message: "Transfer initiated",
      });

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(initiateStoreSettlement).toHaveBeenCalledTimes(2);
    expect(body.examined).toBe(2);
    expect(body.initiated).toBe(1);
    expect(body.failedToInitiate).toBe(1);
    expect(body.errors).toHaveLength(1);
    expect(body.errors[0].settlementId).toBe(settlement1.id);
  });

  it("handles an empty retry queue successfully", async () => {
    vi.mocked(db.storeSettlement.findMany).mockResolvedValue(
      [] as any,
    );

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.examined).toBe(0);
    expect(body.initiated).toBe(0);
    expect(body.failedToInitiate).toBe(0);
    expect(initiateStoreSettlement).not.toHaveBeenCalled();
  });

  it("returns HTTP 500 when the database query fails", async () => {
    vi.mocked(db.storeSettlement.findMany).mockRejectedValue(
      new Error("Database unavailable"),
    );

    const response = await GET(
      createRequest("test-cron-secret"),
    );

    expect(response.status).toBe(500);
  });
});