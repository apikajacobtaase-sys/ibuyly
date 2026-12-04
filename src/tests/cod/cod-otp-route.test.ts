
import { beforeEach, describe, expect, it, vi } from "vitest";
import { hashOtp } from "@/lib/cod/otp";

const mocks = vi.hoisted(() => {
  const tx = {
    order: { findFirst: vi.fn(), updateMany: vi.fn() },
    codDeliveryOtp: { updateMany: vi.fn() },
    payment: { updateMany: vi.fn() },
    orderItem: { update: vi.fn(), updateMany: vi.fn() },
    sellerFinancialRecord: { create: vi.fn() },
    flashDeal: { updateMany: vi.fn() },
    shipment: { updateMany: vi.fn() },
    deliveryAssignment: { updateMany: vi.fn() },
    auditLog: { create: vi.fn() },
  };

  return {
    tx,
    getServerSession: vi.fn(),
    orderFindFirst: vi.fn(),
    otpUpdateMany: vi.fn(),
    sendArkeselSms: vi.fn(),
    transaction: vi.fn(),
  };
});

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/db", () => ({
  db: {
    order: {
      findFirst: mocks.orderFindFirst,
    },
    codDeliveryOtp: {
      updateMany: mocks.otpUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/arkesel", () => ({
  sendArkeselSms: mocks.sendArkeselSms,
}));

vi.mock("@/lib/payments/seller-ledger", () => ({
  calculateSellerLedger: vi.fn(() => new Map()),
}));

import { POST, PATCH } from "@/app/api/user/orders/[id]/cod-otp/route";

const params = {
  params: Promise.resolve({ id: "order-123" }),
};

function createOrder(overrides: Record<string, unknown> = {}) {
  return {
    id: "order-123",
    userId: "user-123",
    deliveryPhone: "0241234567",
    totalAmount: 100,
    deliveryFee: 0,
    discountAmount: 0,
    payment: {
      id: "payment-123",
      provider: "CASH_ON_DELIVERY",
      status: "PENDING",
      amount: 100,
      currency: "GHS",
    },
    shipment: {
      id: "shipment-123",
      status: "OUT_FOR_DELIVERY",
    },
    codDeliveryOtp: {
      id: "otp-123",
      codeHash: hashOtp("123456"),
      expiresAt: new Date(Date.now() + 300000),
      verifiedAt: null,
      invalidatedAt: null,
      invalidationReason: null,
      attempts: 0,
      maxAttempts: 5,
      resendCount: 0,
    },
    ...overrides,
  };
}

function createPatchRequest(code: string) {
  return new Request("http://localhost", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
}

describe("COD OTP API", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.getServerSession.mockResolvedValue({
      user: { id: "user-123" },
    });

    mocks.transaction.mockImplementation(
      async (callback) => callback(mocks.tx)
    );

    mocks.tx.codDeliveryOtp.updateMany.mockResolvedValue({ count: 1 });
    mocks.otpUpdateMany.mockResolvedValue({ count: 1 });
  });

  describe("POST - Resend OTP", () => {
    it("rejects unauthenticated requests", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(401);
    });

    it("successfully resends an OTP", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(createOrder());

      mocks.sendArkeselSms.mockResolvedValue({
        success: true,
        messageId: "sms-123",
      });

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.success).toBe(true);
      expect(mocks.sendArkeselSms).toHaveBeenCalledTimes(1);

      expect(mocks.otpUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { providerMessageId: "sms-123" },
        })
      );
    });

    it("rejects orders belonging to another user or not found", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(null);

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(404);
    });

    it("allows resending an OTP invalidated by SMS failure", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() - 60000),
            verifiedAt: null,
            invalidatedAt: new Date(),
            invalidationReason: "SMS_FAILED",
            attempts: 0,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      mocks.sendArkeselSms.mockResolvedValue({
        success: true,
        messageId: "sms-recovery-123",
      });

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(200);
      expect(mocks.sendArkeselSms).toHaveBeenCalledTimes(1);
    });

    it("allows resending an expired OTP", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() - 60000),
            verifiedAt: null,
            invalidatedAt: new Date(),
            invalidationReason: "EXPIRED",
            attempts: 0,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      mocks.sendArkeselSms.mockResolvedValue({
        success: true,
        messageId: "sms-expired-123",
      });

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(200);
      expect(mocks.sendArkeselSms).toHaveBeenCalledTimes(1);
    });

    it("rejects resending an OTP invalidated by maximum attempts", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() + 300000),
            verifiedAt: null,
            invalidatedAt: new Date(),
            invalidationReason: "MAX_ATTEMPTS",
            attempts: 5,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(409);
      expect(mocks.sendArkeselSms).not.toHaveBeenCalled();
    });

    it("rejects requests when the resend limit is reached", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() + 300000),
            verifiedAt: null,
            invalidatedAt: null,
            invalidationReason: null,
            attempts: 0,
            maxAttempts: 5,
            resendCount: 3,
          },
        })
      );

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(429);
      expect(mocks.sendArkeselSms).not.toHaveBeenCalled();
    });

    it("returns an error when SMS delivery fails", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(createOrder());

      mocks.sendArkeselSms.mockResolvedValue({
        success: false,
        messageId: null,
      });

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(502);

      expect(mocks.otpUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            invalidatedAt: expect.any(Date),
            invalidationReason: "SMS_FAILED",
          }),
        })
      );
    });

    it("invalidates the OTP when the SMS provider throws an exception", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(createOrder());

      mocks.sendArkeselSms.mockRejectedValue(
        new Error("Arkesel connection failed")
      );

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(502);

      expect(mocks.otpUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            invalidatedAt: expect.any(Date),
            invalidationReason: "SMS_FAILED",
          }),
        })
      );
    });

    it("rejects the request if the OTP becomes inactive before saving the SMS provider ID", async () => {
      mocks.tx.order.findFirst.mockResolvedValue(createOrder());

      mocks.sendArkeselSms.mockResolvedValue({
        success: true,
        messageId: "sms-123",
      });

      mocks.otpUpdateMany.mockResolvedValueOnce({ count: 0 });

      const response = await POST(
        new Request("http://localhost"),
        params
      );

      expect(response.status).toBe(409);
    });
  });

  describe("PATCH - Verify OTP", () => {
    it("rejects unauthenticated requests", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await PATCH(
        createPatchRequest("123456"),
        params
      );

      expect(response.status).toBe(401);
    });

    it("successfully verifies OTP and confirms delivery", async () => {
      const order = createOrder();

      mocks.orderFindFirst.mockResolvedValue(order);

      mocks.tx.order.findFirst.mockResolvedValue({
        ...order,
        items: [],
        discountCode: null,
      });

      mocks.tx.payment.updateMany.mockResolvedValue({ count: 1 });
      mocks.tx.shipment.updateMany.mockResolvedValue({ count: 1 });
      mocks.tx.order.updateMany.mockResolvedValue({ count: 1 });

      const response = await PATCH(
        createPatchRequest("123456"),
        params
      );

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.success).toBe(true);
      expect(data.data.status).toBe("DELIVERED");
      expect(mocks.tx.payment.updateMany).toHaveBeenCalled();
      expect(mocks.tx.shipment.updateMany).toHaveBeenCalled();
      expect(mocks.tx.order.updateMany).toHaveBeenCalled();
      expect(mocks.tx.auditLog.create).toHaveBeenCalled();
    });

    it("rejects duplicate verification attempts", async () => {
      mocks.orderFindFirst.mockResolvedValue(createOrder());

      mocks.tx.order.findFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() + 300000),
            verifiedAt: new Date(),
            invalidatedAt: null,
            invalidationReason: null,
            attempts: 0,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      const response = await PATCH(
        createPatchRequest("123456"),
        params
      );

      expect(response.status).toBe(409);
      expect(mocks.tx.payment.updateMany).not.toHaveBeenCalled();
    });

    it("rejects malformed OTP codes", async () => {
      const response = await PATCH(
        createPatchRequest("12345"),
        params
      );

      expect(response.status).toBe(400);
      expect(mocks.orderFindFirst).not.toHaveBeenCalled();
    });

    it("rejects expired OTP codes", async () => {
      mocks.orderFindFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() - 60000),
            verifiedAt: null,
            invalidatedAt: null,
            invalidationReason: null,
            attempts: 0,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      const response = await PATCH(
        createPatchRequest("123456"),
        params
      );

      expect(response.status).toBe(410);

      expect(mocks.otpUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            invalidatedAt: expect.any(Date),
            invalidationReason: "EXPIRED",
          }),
        })
      );
    });

    it("rejects an already-used OTP", async () => {
      mocks.orderFindFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() + 300000),
            verifiedAt: new Date(),
            invalidatedAt: null,
            invalidationReason: null,
            attempts: 0,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      const response = await PATCH(
        createPatchRequest("123456"),
        params
      );

      expect(response.status).toBe(409);
    });

    it("increments attempts for an incorrect OTP", async () => {
      mocks.orderFindFirst.mockResolvedValue(createOrder());

      const response = await PATCH(
        createPatchRequest("654321"),
        params
      );

      expect(response.status).toBe(400);

      expect(mocks.tx.codDeliveryOtp.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { attempts: { increment: 1 } },
        })
      );
    });

    it("invalidates the OTP when the maximum attempt count is reached", async () => {
      mocks.orderFindFirst.mockResolvedValue(
        createOrder({
          codDeliveryOtp: {
            id: "otp-123",
            codeHash: hashOtp("123456"),
            expiresAt: new Date(Date.now() + 300000),
            verifiedAt: null,
            invalidatedAt: null,
            invalidationReason: null,
            attempts: 4,
            maxAttempts: 5,
            resendCount: 0,
          },
        })
      );

      const response = await PATCH(
        createPatchRequest("654321"),
        params
      );

      expect(response.status).toBe(429);
      expect(mocks.tx.codDeliveryOtp.updateMany).toHaveBeenCalledTimes(2);

      expect(mocks.tx.codDeliveryOtp.updateMany).toHaveBeenLastCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            invalidatedAt: expect.any(Date),
            invalidationReason: "MAX_ATTEMPTS",
          }),
        })
      );
    });

    it("rejects an incorrect OTP when the atomic attempt update conflicts", async () => {
      mocks.orderFindFirst.mockResolvedValue(createOrder());

      mocks.tx.codDeliveryOtp.updateMany.mockResolvedValueOnce({
        count: 0,
      });

      const response = await PATCH(
        createPatchRequest("654321"),
        params
      );

      expect(response.status).toBe(409);
      expect(mocks.tx.codDeliveryOtp.updateMany).toHaveBeenCalledTimes(1);
    });
  });
});