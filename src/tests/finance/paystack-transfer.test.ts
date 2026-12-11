 import { beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { initiateStoreSettlement } from "@/lib/settlements/paystack-transfer";

vi.mock("@/lib/db", () => ({
  db: {
    storeSettlement: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
    settlementEvent: {
      create: vi.fn(),
    },
    $transaction: vi.fn(),
  },
}));

const settlementId = "settlement-1";
const reference = "12345678-1234-4123-8123-123456789abc";
const recipientCode = "RCP_test123";

function createSettlement(overrides = {}) {
  return {
    id: settlementId,
    status: "PENDING",
    attemptCount: 0,
    nextRetryAt: null,
    idempotencyKey: reference,
    transferReference: null,
    provider: null,
    recipientCode: null,
    recipientName: null,
    recipientAccountLast4: null,
    accountId: null,
    netAmount: new Prisma.Decimal(85.5),
    order: {
      status: "CONFIRMED",
    },
    store: {
      settlementAccount: {
        id: "account-1",
        provider: "MTN",
        status: "ACTIVE",
        verifiedAt: new Date(),
        paystackRecipientCode: recipientCode,
        accountName: "Test Customer",
        accountNumberLast4: "1234",
      },
    },
    ...overrides,
  };
}

function paystackResponse(overrides = {}) {
  return {
    status: true,
    message: "Transfer initiated",
    data: {
      reference,
      amount: 8550,
      currency: "GHS",
      status: "pending",
      transfer_code: "TRF_test123",
      recipient: recipientCode,
      ...overrides,
    },
  };
}

function jsonResponse(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function setupTransaction(updateCount = 1) {
  const tx = {
    storeSettlement: {
      updateMany: vi.fn().mockResolvedValue({ count: updateCount }),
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

describe("initiateStoreSettlement", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.unstubAllGlobals();

    process.env.PAYSTACK_SECRET_KEY = "test-secret-key";

    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement() as any,
    );

    setupTransaction();

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(paystackResponse())),
    );
  });

  it("rejects settlements that have reached the maximum of three attempts", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        attemptCount: 3,
        nextRetryAt: new Date(Date.now() - 60_000),
        provider: "MTN",
        recipientCode,
        recipientName: "Test Customer",
        recipientAccountLast4: "1234",
      }) as any,
    );

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow(/maximum.*attempt/i);

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a missing Paystack secret key before initiating a transfer", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow(/PAYSTACK_SECRET_KEY/);

    expect(fetch).not.toHaveBeenCalled();
  });

  it("successfully initiates a store settlement", async () => {
    const result = await initiateStoreSettlement(settlementId);

    expect(result.success).toBe(true);
    expect(result.reference).toBe(reference);
    expect(result.providerStatus).toBe("pending");
    expect(fetch).toHaveBeenCalledOnce();
  });

  it("rejects a settlement that does not exist", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(null);

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow("Settlement not found.");
  });

  it("rejects a settlement that is not pending", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({ status: "PROCESSING" }) as any,
    );

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow("cannot be initiated");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("prevents duplicate transfers when two requests initiate the same settlement concurrently", async () => {
    let claimAttempts = 0;

    const tx = {
      storeSettlement: {
        updateMany: vi.fn().mockImplementation(async () => {
          claimAttempts++;

          // Simulate the database allowing only the first atomic claim.
          return { count: claimAttempts === 1 ? 1 : 0 };
        }),
      },
      settlementEvent: {
        create: vi.fn().mockResolvedValue({}),
      },
    };

    vi.mocked(db.$transaction).mockImplementation(
      async (callback: any) => callback(tx) as any,
    );

    const results = await Promise.allSettled([
      initiateStoreSettlement(settlementId),
      initiateStoreSettlement(settlementId),
    ]);

    const successful = results.filter(
      (result) => result.status === "fulfilled",
    );

    const rejected = results.filter(
      (result) => result.status === "rejected",
    );

    expect(successful).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(fetch).toHaveBeenCalledOnce();

    // Count only the two atomic PENDING -> PROCESSING claim attempts.
    const claimAttemptsRecorded =
      tx.storeSettlement.updateMany.mock.calls.filter(
        ([args]: [any]) => args.where.status === "PENDING",
      );

    expect(claimAttemptsRecorded).toHaveLength(2);
  });

  it("rejects an unconfirmed order", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        order: { status: "PENDING" },
      }) as any,
    );

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow("order has not been confirmed");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects a retry that is not yet due", async () => {
    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        attemptCount: 1,
        nextRetryAt: new Date(Date.now() + 60_000),
        provider: "MTN",
        recipientCode,
        recipientName: "Test Customer",
        recipientAccountLast4: "1234",
      }) as any,
    );

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow("Settlement retry is not yet eligible.");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("preserves the original recipient snapshot on retry", async () => {
    const originalRecipient = "RCP_original123";

    vi.mocked(db.storeSettlement.findUnique).mockResolvedValue(
      createSettlement({
        attemptCount: 1,
        nextRetryAt: new Date(Date.now() - 60_000),
        provider: "MTN",
        recipientCode: originalRecipient,
        recipientName: "Original Recipient",
        recipientAccountLast4: "5678",
        accountId: "original-account",
        store: {
          settlementAccount: {
            id: "new-account",
            provider: "TELECEL",
            status: "ACTIVE",
            verifiedAt: new Date(),
            paystackRecipientCode: "RCP_new123",
            accountName: "New Recipient",
            accountNumberLast4: "9999",
          },
        },
      }) as any,
    );

    // Paystack must acknowledge the original destination.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(
          paystackResponse({
            recipient: originalRecipient,
          }),
        ),
      ),
    );

    await initiateStoreSettlement(settlementId);

    const requestBody = JSON.parse(
      String(vi.mocked(fetch).mock.calls[0][1]?.body),
    );

    expect(requestBody.recipient).toBe(originalRecipient);
    expect(requestBody.reference).toBe(reference);
  });

  it("moves an uncertain network failure to reconciliation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("Network timeout")),
    );

    await expect(
      initiateStoreSettlement(settlementId),
    ).rejects.toThrow("outcome is uncertain");

    expect(db.$transaction).toHaveBeenCalled();
  });

  it("uses GHS pesewas when submitting the transfer", async () => {
    await initiateStoreSettlement(settlementId);

    const requestBody = JSON.parse(
      String(vi.mocked(fetch).mock.calls[0][1]?.body),
    );

    expect(requestBody.amount).toBe(8550);
    expect(requestBody.currency).toBe("GHS");
  });
});