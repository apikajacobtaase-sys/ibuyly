 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  authorizeSellerOwner: vi.fn(),
  userFindUnique: vi.fn(),
  storeFindFirst: vi.fn(),
  verificationFindUnique: vi.fn(),
  verificationUpsert: vi.fn(),
  verificationUpdateMany: vi.fn(),
  sendBmsOtpSms: vi.fn(),
  sendEmail: vi.fn(),
  generateOtp: vi.fn(),
  hashOtp: vi.fn(),
  encryptSettlementAccount: vi.fn(),
}));

vi.mock("@/lib/seller-auth", () => ({
  authorizeSellerOwner: mocks.authorizeSellerOwner,
  ACTIVE_STORE_COOKIE: "active-store",
}));

vi.mock("next/headers", () => ({
  cookies: vi.fn().mockResolvedValue({
    get: vi.fn().mockReturnValue({
      value: "store-123",
    }),
  }),
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: mocks.userFindUnique,
    },
    store: {
      findFirst: mocks.storeFindFirst,
    },
    storeSettlementVerification: {
      findUnique: mocks.verificationFindUnique,
      upsert: mocks.verificationUpsert,
      updateMany: mocks.verificationUpdateMany,
    },
  },
}));

vi.mock("@/lib/mnotify", () => ({
  sendBmsOtpSms: mocks.sendBmsOtpSms,
}));

vi.mock("@/lib/email", () => ({
  sendEmail: mocks.sendEmail,
}));

vi.mock("@/lib/cod/otp", () => ({
  generateOtp: mocks.generateOtp,
  hashOtp: mocks.hashOtp,
  OTP_EXPIRY_MINUTES: 5,
  OTP_MAX_RESENDS: 3,
}));

vi.mock("@/lib/settlements/encryption", () => ({
  encryptSettlementAccount: mocks.encryptSettlementAccount,
}));

import { POST } from "@/app/api/seller/settlements/account/route";

function createRequest(overrides: Record<string, unknown> = {}) {
  return new Request("http://localhost/api/seller/settlements/account", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      storeId: "store-123",
      provider: "MTN",
      accountName: "Test Seller",
      accountNumber: "0241234567",
      phoneNumber: "0241234567",
      storeEmail: "store@example.com",
      ...overrides,
    }),
  });
}

describe("Settlement account OTP delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.authorizeSellerOwner.mockResolvedValue({
      authorized: true,
      userId: "owner-123",
      sellerId: "seller-123",
    });

    mocks.userFindUnique.mockResolvedValue({
      email: "owner@example.com",
    });

    mocks.storeFindFirst.mockResolvedValue({
      id: "store-123",
      approvalStatus: "APPROVED",
      isActive: true,
      settlementAccount: null,
    });

    mocks.verificationFindUnique.mockResolvedValue(null);
    mocks.verificationUpsert.mockResolvedValue({});
    mocks.verificationUpdateMany.mockResolvedValue({ count: 1 });

    mocks.generateOtp.mockReturnValue("123456");
    mocks.hashOtp.mockReturnValue("hashed-otp");
    mocks.encryptSettlementAccount.mockReturnValue("encrypted-account");

    mocks.sendBmsOtpSms.mockResolvedValue({
      success: true,
      messageId: "sms-123",
    });

    mocks.sendEmail.mockResolvedValue({
      success: true,
      id: "email-123",
    });
  });

  it("accepts delivery when both SMS and email succeed", async () => {
    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.success).toBe(true);
    expect(data.delivery).toEqual({
      sms: "SUBMITTED",
      email: "SUBMITTED",
    });

    expect(mocks.sendBmsOtpSms).toHaveBeenCalledTimes(1);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);

    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "store@example.com",
      })
    );
  });

  it("accepts delivery when SMS succeeds but email fails", async () => {
    mocks.sendEmail.mockResolvedValue({
      success: false,
      error: "Email provider unavailable",
    });

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.delivery).toEqual({
      sms: "SUBMITTED",
      email: "FAILED",
    });
  });

  it("accepts delivery when email succeeds but SMS fails", async () => {
    mocks.sendBmsOtpSms.mockResolvedValue({
      success: false,
      error: "SMS provider unavailable",
    });

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.delivery).toEqual({
      sms: "FAILED",
      email: "SUBMITTED",
    });
  });

  it("returns 502 when both delivery channels fail", async () => {
    mocks.sendBmsOtpSms.mockResolvedValue({
      success: false,
      error: "SMS provider unavailable",
    });

    mocks.sendEmail.mockResolvedValue({
      success: false,
      error: "Email provider unavailable",
    });

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(502);
    expect(data.success).not.toBe(true);

    expect(mocks.verificationUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          smsStatus: "FAILED",
          emailStatus: "FAILED",
        }),
      })
    );
  });

  it("allows SMS delivery when the owner has no registered email", async () => {
    mocks.userFindUnique.mockResolvedValue({
      email: null,
    });

    const response = await POST(createRequest());
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.delivery).toEqual({
      sms: "SUBMITTED",
      email: "SUBMITTED",
    });

    expect(mocks.sendBmsOtpSms).toHaveBeenCalledTimes(1);

    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "store@example.com",
      })
    );

    expect(mocks.verificationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          emailAddress: "store@example.com",
        }),
      })
    );
  });

  it("uses the supplied store email instead of the authenticated owner's email", async () => {
    const response = await POST(
      createRequest({
        storeEmail: "business@example.com",
      })
    );

    expect(response.status).toBe(200);

    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "business@example.com",
      })
    );

    expect(mocks.sendEmail).not.toHaveBeenCalledWith(
      expect.objectContaining({
        to: "owner@example.com",
      })
    );

    expect(mocks.verificationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          emailAddress: "business@example.com",
        }),
      })
    );
  });

  it("resets both delivery channels when updating an existing challenge", async () => {
    mocks.verificationFindUnique.mockResolvedValue({
      id: "verification-123",
      resendCount: 1,
      expiresAt: new Date(Date.now() + 60000),
    });

    await POST(createRequest());

    expect(mocks.verificationUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({
          emailAddress: "store@example.com",
          smsMessageId: null,
          smsStatus: "PENDING",
          smsStatusUpdatedAt: null,
          smsProviderError: null,
          emailMessageId: null,
          emailStatus: "PENDING",
          emailStatusUpdatedAt: null,
          emailProviderError: null,
        }),
      })
    );
  });

  it("rejects an invalid store email address", async () => {
    const response = await POST(
      createRequest({
        storeEmail: "invalid-email",
      })
    );

    expect(response.status).toBe(400);
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.sendBmsOtpSms).not.toHaveBeenCalled();
  });
});