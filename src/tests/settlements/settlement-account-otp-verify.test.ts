 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const tx = {
    store: {
      findFirst: vi.fn(),
    },
    storeSettlementVerification: {
      findUnique: vi.fn(),
      delete: vi.fn(),
    },
    storeSettlementAccount: {
      upsert: vi.fn(),
    },
  };

  return {
    tx,
    authorizeSellerOwner: vi.fn(),
    storeFindFirst: vi.fn(),
    verificationFindUnique: vi.fn(),
    verificationDeleteMany: vi.fn(),
    verificationUpdateMany: vi.fn(),
    transaction: vi.fn(),
    verifyOtpHash: vi.fn(),
  };
});

vi.mock("@/lib/seller-auth", () => ({
  authorizeSellerOwner: mocks.authorizeSellerOwner,
}));

vi.mock("@/lib/db", () => ({
  db: {
    store: {
      findFirst: mocks.storeFindFirst,
    },
    storeSettlementVerification: {
      findUnique: mocks.verificationFindUnique,
      deleteMany: mocks.verificationDeleteMany,
      updateMany: mocks.verificationUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/cod/otp", () => ({
  verifyOtpHash: mocks.verifyOtpHash,
  OTP_MAX_ATTEMPTS: 5,
}));

import { POST } from "@/app/api/seller/settlements/account/verify/route";

function createChallenge(overrides: Record<string, unknown> = {}) {
  return {
    id: "verification-123",
    storeId: "store-123",
    provider: "MTN",
    accountName: "Test Seller",
    encryptedAccountNumber: "encrypted-account",
    accountNumberLast4: "4567",
    otpHash: "hashed-otp",
    expiresAt: new Date(Date.now() + 300000),
    attempts: 0,
    smsStatus: "SUBMITTED",
    emailStatus: "SUBMITTED",
    ...overrides,
  };
}

function createRequest(otp = "123456") {
  return new Request(
    "http://localhost/api/seller/settlements/account/verify",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        storeId: "store-123",
        otp,
      }),
    }
  );
}

describe("Settlement account OTP verification", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authorizeSellerOwner.mockResolvedValue({
      authorized: true,
      userId: "owner-123",
      sellerId: "seller-123",
    });

    mocks.storeFindFirst.mockResolvedValue({
      id: "store-123",
      approvalStatus: "APPROVED",
      isActive: true,
      settlementAccount: null,
    });

    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge()
    );

    mocks.verificationDeleteMany.mockResolvedValue({
      count: 1,
    });

    mocks.verificationUpdateMany.mockResolvedValue({
      count: 1,
    });

    mocks.verifyOtpHash.mockReturnValue(true);

    mocks.transaction.mockImplementation(
      async (callback) => callback(mocks.tx)
    );

    mocks.tx.store.findFirst.mockResolvedValue({
      approvalStatus: "APPROVED",
      isActive: true,
      settlementAccount: null,
    });

    mocks.tx.storeSettlementVerification.findUnique.mockResolvedValue(
      createChallenge()
    );

    mocks.tx.storeSettlementAccount.upsert.mockResolvedValue({
      id: "settlement-account-123",
      provider: "MTN",
      accountName: "Test Seller",
      accountNumberLast4: "4567",
      status: "PENDING",
      verifiedAt: new Date(),
    });

    mocks.tx.storeSettlementVerification.delete.mockResolvedValue({});
  });

  it("allows verification when SMS alone was submitted", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "SUBMITTED",
        emailStatus: "FAILED",
      })
    );

    mocks.tx.storeSettlementVerification.findUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "SUBMITTED",
        emailStatus: "FAILED",
      })
    );

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mocks.tx.storeSettlementAccount.upsert).toHaveBeenCalledTimes(1);
  });

  it("allows verification when email alone was submitted", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "FAILED",
        emailStatus: "SUBMITTED",
      })
    );

    mocks.tx.storeSettlementVerification.findUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "FAILED",
        emailStatus: "SUBMITTED",
      })
    );

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mocks.tx.storeSettlementAccount.upsert).toHaveBeenCalledTimes(1);
  });

  it("allows verification when both channels were submitted", async () => {
    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(mocks.tx.storeSettlementAccount.upsert).toHaveBeenCalledTimes(1);
  });

  it("rejects verification when both channels failed", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "FAILED",
        emailStatus: "FAILED",
      })
    );

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(409);
    expect(data.success).not.toBe(true);
    expect(mocks.transaction).not.toHaveBeenCalled();
    expect(mocks.tx.storeSettlementAccount.upsert).not.toHaveBeenCalled();
  });

  it("rejects verification when both channels are still pending", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "PENDING",
        emailStatus: "PENDING",
      })
    );

    const response = await POST(createRequest());

    expect(response.status).toBe(409);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects an expired verification challenge", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        expiresAt: new Date(Date.now() - 60000),
      })
    );

    const response = await POST(createRequest());

    expect(response.status).toBe(410);
    expect(mocks.verificationDeleteMany).toHaveBeenCalledWith({
      where: {
        storeId: "store-123",
        id: "verification-123",
      },
    });
  });

  it("rejects an incorrect OTP and increments attempts", async () => {
    mocks.verifyOtpHash.mockReturnValue(false);

    const response = await POST(createRequest("999999"));
    const data = await response.json();

    expect(response.status).toBe(400);
    expect(data.error).toBe("Incorrect verification code.");
    expect(data.remainingAttempts).toBe(4);

    expect(mocks.verificationUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "verification-123",
          attempts: { lt: 5 },
        },
        data: {
          attempts: { increment: 1 },
        },
      })
    );

    expect(mocks.tx.storeSettlementAccount.upsert).not.toHaveBeenCalled();
  });

  it("rejects verification after maximum attempts", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        attempts: 5,
      })
    );

    const response = await POST(createRequest());

    expect(response.status).toBe(429);
    expect(mocks.verifyOtpHash).not.toHaveBeenCalled();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.authorizeSellerOwner.mockResolvedValue({
      authorized: false,
      response: new Response(
        JSON.stringify({ error: "Unauthorized" }),
        { status: 401 }
      ),
    });

    const response = await POST(createRequest());

    expect(response.status).toBe(401);
    expect(mocks.storeFindFirst).not.toHaveBeenCalled();
  });

  it("rejects malformed OTP values", async () => {
    const response = await POST(createRequest("123"));

    expect(response.status).toBe(400);
    expect(mocks.storeFindFirst).not.toHaveBeenCalled();
  });

  it("rechecks delivery status inside the transaction", async () => {
    mocks.verificationFindUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "SUBMITTED",
        emailStatus: "FAILED",
      })
    );

    mocks.tx.storeSettlementVerification.findUnique.mockResolvedValue(
      createChallenge({
        smsStatus: "FAILED",
        emailStatus: "FAILED",
      })
    );

    const response = await POST(createRequest());

    expect(response.status).toBe(409);
    expect(mocks.tx.storeSettlementAccount.upsert).not.toHaveBeenCalled();
  });
});