import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { retryStoreSettlementTransfer } from "@/lib/settlements/retry-paystack-transfer";

vi.mock("@/lib/db", () => ({
  db: {
    storeSettlement: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    settlementEvent: {
      create: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

const settlementId = "settlement-1";
const adminId = "admin-1";
const reference = "12345678-1234-4123-8123-123456789abc";
const recipientCode = "RCP_test123";

function createSettlement(overrides = {}) {
  return {
    id: settlementId,
    status: "FAILED",
    attemptCount: 1,
    nextRetryAt: null,
    transferReference: reference,
    idempotencyKey: reference,
    recipientCode,
    netAmount: new Prisma.Decimal(85.5),
    ...overrides,
  };
}

function paystackResponse(status: string) {
  return {
    status: true,
    message: "Transfer processed",
    data: {
      reference,
      amount: 8550,
      currency: "GHS",
      status,
      transfer_code: "TRF_test123",
    },
  };
}

function mockFetch(...responses: Response[]) {
  const fetchMock = vi.fn();

  for (const response of responses) {
    fetchMock.mockResolvedValueOnce(response);
  }

  vi.stubGlobal("fetch", fetchMock);

  return fetchMock;
}

function jsonResponse(data: unknown) {
  return new Response(JSON.stringify(data), {
    status: 200,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function setupTransaction() {
  const tx = {
    storeSettlement: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
    settlementEvent: {
      create: vi.fn().mockResolvedValue({}),
    },
  };

  vi.mocked(db.$transaction).mockImplementation(
    async (callback: any) => callback(tx) as any,
  );

  return tx;
}

describe("retryStoreSettlementTransfer", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();

    process.env.PAYSTACK_SECRET_KEY = "test-secret-key";

    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement() as any,
    );

    vi.mocked(db.storeSettlement.updateMany).mockResolvedValue({
      count: 1,
    } as any);

    vi.mocked(db.settlementEvent.create).mockResolvedValue({} as any);
    vi.mocked(db.auditLog.create).mockResolvedValue({} as any);
  });

  it("successfully retries a transfer confirmed as failed", async () => {
    const fetchMock = mockFetch(
      jsonResponse(paystackResponse("failed")),
      jsonResponse(paystackResponse("success")),
    );

    setupTransaction();

    const result = await retryStoreSettlementTransfer(
      settlementId,
      adminId,
    );

    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        retried: true,
        status: "SUCCESSFUL",
        attemptCount: 2,
        reference,
      }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(2);

    const retryRequest = JSON.parse(
      fetchMock.mock.calls[1][1].body,
    );

    expect(retryRequest).toEqual(
      expect.objectContaining({
        amount: 8550,
        currency: "GHS",
        recipient: recipientCode,
        reference,
      }),
    );

    expect(db.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it("does not retry when the original transfer is still pending", async () => {
    const fetchMock = mockFetch(
      jsonResponse(paystackResponse("pending")),
    );

    const result = await retryStoreSettlementTransfer(
      settlementId,
      adminId,
    );

    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        retried: false,
        status: "PROCESSING",
        providerStatus: "pending",
      }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(db.storeSettlement.updateMany).not.toHaveBeenCalled();

    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("does not retry when the original transfer already succeeded", async () => {
    const fetchMock = mockFetch(
      jsonResponse(paystackResponse("success")),
    );

    const result = await retryStoreSettlementTransfer(
      settlementId,
      adminId,
    );

    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        retried: false,
        status: "SUCCESSFUL",
      }),
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(db.storeSettlement.updateMany).not.toHaveBeenCalled();
  });

  it("rejects settlements that have reached the maximum attempts", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        attemptCount: 3,
      }) as any,
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      retryStoreSettlementTransfer(settlementId, adminId),
    ).rejects.toThrow("Maximum transfer attempts reached.");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects settlements that are not FAILED", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        status: "PROCESSING",
      }) as any,
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      retryStoreSettlementTransfer(settlementId, adminId),
    ).rejects.toThrow(/Only FAILED settlements can be retried/);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not retry before the scheduled retry time", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        nextRetryAt: new Date(Date.now() + 60_000),
      }) as any,
    );

    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      retryStoreSettlementTransfer(settlementId, adminId),
    ).rejects.toThrow("Retry is not available until");

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("requires reconciliation when Paystack cannot verify the original transfer", async () => {
    const fetchMock = mockFetch(
      new Response(
        JSON.stringify({
          status: false,
          message: "Transfer not found",
        }),
        { status: 404 },
      ),
    );

    await expect(
      retryStoreSettlementTransfer(settlementId, adminId),
    ).rejects.toThrow(
      "Original transfer outcome is uncertain. Reconciliation required.",
    );

    expect(fetchMock).toHaveBeenCalledTimes(1);

    expect(db.$transaction).toHaveBeenCalledTimes(1);
  });

  it("preserves the original recipient and reference", async () => {
    const fetchMock = mockFetch(
      jsonResponse(paystackResponse("failed")),
      jsonResponse(paystackResponse("pending")),
    );

    setupTransaction();

    await retryStoreSettlementTransfer(settlementId, adminId);

    const retryRequest = JSON.parse(
      fetchMock.mock.calls[1][1].body,
    );

    expect(retryRequest.recipient).toBe(recipientCode);
    expect(retryRequest.reference).toBe(reference);
  });
});