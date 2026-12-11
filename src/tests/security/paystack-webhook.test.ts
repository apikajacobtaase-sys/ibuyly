
import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";

const mocks = vi.hoisted(() => {
  const storeSettlementUpdateMany = vi.fn();
  const settlementEventCreate = vi.fn();

  const tx = {
    storeSettlement: {
      updateMany: storeSettlementUpdateMany,
    },
    settlementEvent: {
      create: settlementEventCreate,
    },
  };

  return {
    orderFindUnique: vi.fn(),
    confirmSuccessfulPayment: vi.fn(),
    finalizeRefundOperation: vi.fn(),
    storeSettlementFindUnique: vi.fn(),
    storeSettlementUpdateMany,
    settlementEventCreate,
    transaction: vi.fn(async (callback: (tx: typeof tx) => unknown) =>
      callback(tx)
    ),
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    order: {
      findUnique: mocks.orderFindUnique,
    },
    storeSettlement: {
      findUnique: mocks.storeSettlementFindUnique,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/payments/confirm-successful-payment", () => ({
  confirmSuccessfulPayment: mocks.confirmSuccessfulPayment,
}));

vi.mock("@/lib/refunds/finalize-refund-operation", () => ({
  finalizeRefundOperation: mocks.finalizeRefundOperation,
}));

import { POST } from "@/app/api/webhooks/paystack/route";

const SECRET = "test-paystack-secret";
const MODERN_SECRET = "test-modern-webhook-secret";
const WEBHOOK_KEY_ID = "whk_test123";

function createRequest(
  body: string,
  signature?: string,
  extraHeaders: Record<string, string> = {}
) {
  return new Request("http://localhost/api/webhooks/paystack", {
    method: "POST",
    headers: {
      ...(signature ? { "x-paystack-signature": signature } : {}),
      ...extraHeaders,
    },
    body,
  });
}

function sign(body: string) {
  return crypto
    .createHmac("sha512", SECRET)
    .update(body)
    .digest("hex");
}

function signModern(body: string, timestamp: string, secret: string) {
  const signature = crypto
    .createHmac("sha512", secret)
    .update(`${timestamp}.`)
    .update(body)
    .digest("hex");

  return `${WEBHOOK_KEY_ID}:${signature}`;
}

function createEvent(event: string, data: Record<string, unknown>) {
  return JSON.stringify({ event, data });
}

function createSettlement(status = "PROCESSING") {
  return {
    id: "settlement-1",
    status,
    netAmount: {
      toString: () => "100.00",
    },
    transferReference: "settlement-reference-123",
  };
}

function createTransferData(overrides: Record<string, unknown> = {}) {
  return {
    reference: "settlement-reference-123",
    amount: 10000,
    currency: "GHS",
    transfer_code: "TRF_test123",
    status: "success",
    ...overrides,
  };
}

async function sendTransferEvent(
  event: string,
  data = createTransferData()
) {
  const body = createEvent(event, data);
  return POST(createRequest(body, sign(body)));
}

describe("Paystack webhook security", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.PAYSTACK_SECRET_KEY = SECRET;
    delete process.env.PAYSTACK_WEBHOOK_SECRET;

    mocks.confirmSuccessfulPayment.mockResolvedValue({
      claimed: true,
      orderId: "order-1",
    });

    mocks.finalizeRefundOperation.mockResolvedValue({
      matched: true,
      status: "SUCCEEDED",
    });

    mocks.storeSettlementFindUnique.mockResolvedValue(createSettlement());

    mocks.storeSettlementUpdateMany.mockResolvedValue({
      count: 1,
    });

    mocks.settlementEventCreate.mockResolvedValue({
      id: "event-1",
    });

    mocks.transaction.mockImplementation(
      async (callback: (tx: unknown) => unknown) => {
        const tx = {
          storeSettlement: {
            updateMany: mocks.storeSettlementUpdateMany,
          },
          settlementEvent: {
            create: mocks.settlementEventCreate,
          },
        };

        return callback(tx);
      }
    );
  });

  // -----------------------------------------------------
  // WEBHOOK SECURITY
  // -----------------------------------------------------

  it("rejects requests when the secret is missing", async () => {
    delete process.env.PAYSTACK_SECRET_KEY;

    const response = await POST(createRequest("{}"));

    expect(response.status).toBe(500);
  });

  it("rejects requests without a signature", async () => {
    const response = await POST(createRequest("{}"));

    expect(response.status).toBe(401);
  });

  it("rejects an invalid signature", async () => {
    const body = createEvent("refund.processed", {
      status: "processed",
    });

    const response = await POST(createRequest(body, "invalid"));

    expect(response.status).toBe(401);
    expect(mocks.finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects a signature generated for a different request body", async () => {
    const body = createEvent("refund.processed", {
      status: "processed",
    });

    const wrongSignature = sign(body + "modified");

    const response = await POST(createRequest(body, wrongSignature));

    expect(response.status).toBe(401);
    expect(mocks.finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("accepts a valid modern timestamped signature", async () => {
    process.env.PAYSTACK_WEBHOOK_SECRET = MODERN_SECRET;

    const body = createEvent("some.unknown.event", {});
    const timestamp = String(Math.floor(Date.now() / 1000));

    const signature = signModern(body, timestamp, MODERN_SECRET);

    const response = await POST(
      createRequest(body, undefined, {
        "paystack-signature": `t=${timestamp},v1=${signature}`,
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects a modern signature with an invalid hash", async () => {
    process.env.PAYSTACK_WEBHOOK_SECRET = MODERN_SECRET;

    const body = createEvent("some.unknown.event", {});
    const timestamp = String(Math.floor(Date.now() / 1000));

    const response = await POST(
      createRequest(body, undefined, {
        "paystack-signature": `t=${timestamp},v1=${WEBHOOK_KEY_ID}:${"a".repeat(128)}`,
      })
    );

    expect(response.status).toBe(401);
  });

  it("rejects an expired modern signature", async () => {
    process.env.PAYSTACK_WEBHOOK_SECRET = MODERN_SECRET;

    const body = createEvent("some.unknown.event", {});
    const timestamp = String(Math.floor(Date.now() / 1000) - 600);

    const signature = signModern(body, timestamp, MODERN_SECRET);

    const response = await POST(
      createRequest(body, undefined, {
        "paystack-signature": `t=${timestamp},v1=${signature}`,
      })
    );

    expect(response.status).toBe(401);
  });

  it("rejects a modern signature with a malformed timestamp", async () => {
    process.env.PAYSTACK_WEBHOOK_SECRET = MODERN_SECRET;

    const body = createEvent("some.unknown.event", {});

    const response = await POST(
      createRequest(body, undefined, {
        "paystack-signature": `t=invalid,v1=${WEBHOOK_KEY_ID}:${"a".repeat(128)}`,
      })
    );

    expect(response.status).toBe(401);
  });

  it("rejects malformed JSON", async () => {
    const body = "{invalid-json";

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(400);
  });

  it("rejects malformed webhook payloads", async () => {
    const body = JSON.stringify({
      event: "refund.processed",
      data: null,
    });

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(400);
  });

  it("acknowledges unknown event types without processing them", async () => {
    const body = createEvent("some.unknown.event", {});

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(200);
    expect(mocks.finalizeRefundOperation).not.toHaveBeenCalled();
    expect(mocks.confirmSuccessfulPayment).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // REFUND EVENTS
  // -----------------------------------------------------

  it("processes a correctly signed successful refund event", async () => {
    const data = {
      status: "processed",
      refund_reference: "IBUY-refund-1",
      transaction_reference: "PAY-REF-1",
      amount: "1000",
      currency: "GHS",
    };

    const body = createEvent("refund.processed", data);

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(200);
    expect(mocks.finalizeRefundOperation).toHaveBeenCalledWith(data);
  });

  it("accepts a pending refund event without a refund reference", async () => {
    const data = {
      status: "pending",
      refund_reference: null,
      amount: "1000",
      currency: "GHS",
    };

    const body = createEvent("refund.pending", data);

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(200);
    expect(mocks.finalizeRefundOperation).toHaveBeenCalledWith(data);
  });

  it("rejects refund event and payload status mismatches", async () => {
    const body = createEvent("refund.processed", {
      status: "pending",
      refund_reference: "IBUY-refund-1",
    });

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(500);
    expect(mocks.finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("returns 500 when refund finalization fails so Paystack can retry", async () => {
    mocks.finalizeRefundOperation.mockRejectedValue(
      new Error("Database unavailable")
    );

    const body = createEvent("refund.processed", {
      status: "processed",
      refund_reference: "IBUY-refund-1",
      transaction_reference: "PAY-REF-1",
      amount: "1000",
      currency: "GHS",
    });

    const response = await POST(createRequest(body, sign(body)));

    expect(response.status).toBe(500);
  });

  // -----------------------------------------------------
  // SETTLEMENT TRANSFER VALIDATION
  // -----------------------------------------------------

  it("rejects transfer events without a reference", async () => {
    const response = await sendTransferEvent(
      "transfer.success",
      createTransferData({ reference: undefined })
    );

    expect(response.status).toBe(500);
    expect(mocks.storeSettlementFindUnique).not.toHaveBeenCalled();
  });

  it("rejects transfer events with an invalid amount", async () => {
    const response = await sendTransferEvent(
      "transfer.success",
      createTransferData({ amount: -100 })
    );

    expect(response.status).toBe(500);
    expect(mocks.storeSettlementUpdateMany).not.toHaveBeenCalled();
  });

  it("rejects transfer events with an unexpected currency", async () => {
    const response = await sendTransferEvent(
      "transfer.success",
      createTransferData({ currency: "USD" })
    );

    expect(response.status).toBe(500);
    expect(mocks.storeSettlementUpdateMany).not.toHaveBeenCalled();
  });

  it("returns 500 when the settlement cannot be found", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(null);

    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(500);
    expect(mocks.storeSettlementUpdateMany).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // SUCCESSFUL TRANSFERS
  // -----------------------------------------------------

  it("processes a successful transfer notification", async () => {
    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(200);

    expect(mocks.storeSettlementUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "settlement-1",
          status: "PROCESSING",
          transferReference: "settlement-reference-123",
        },
        data: expect.objectContaining({
          status: "SUCCESSFUL",
          failureReason: null,
        }),
      })
    );

    expect(mocks.settlementEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "TRANSFER_SUCCESS",
        }),
      })
    );
  });

  it("does not process duplicate successful notifications", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(
      createSettlement("SUCCESSFUL")
    );

    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(200);
    expect(mocks.storeSettlementUpdateMany).not.toHaveBeenCalled();
    expect(mocks.settlementEventCreate).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // FAILED TRANSFERS
  // -----------------------------------------------------

  it("processes a failed transfer notification", async () => {
    const response = await sendTransferEvent(
      "transfer.failed",
      createTransferData({ status: "failed" })
    );

    expect(response.status).toBe(200);

    expect(mocks.storeSettlementUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
          failureReason: "Paystack confirmed transfer failure.",
        }),
      })
    );

    expect(mocks.settlementEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "TRANSFER_FAILED",
        }),
      })
    );
  });

  it("does not process duplicate failed notifications", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(
      createSettlement("FAILED")
    );

    const response = await sendTransferEvent(
      "transfer.failed",
      createTransferData({ status: "failed" })
    );

    expect(response.status).toBe(200);
    expect(mocks.storeSettlementUpdateMany).not.toHaveBeenCalled();
    expect(mocks.settlementEventCreate).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // REVERSED TRANSFERS
  // -----------------------------------------------------

  it("processes a reversed transfer and records reconciliation", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(
      createSettlement("SUCCESSFUL")
    );

    const response = await sendTransferEvent(
      "transfer.reversed",
      createTransferData({ status: "reversed" })
    );

    expect(response.status).toBe(200);

    expect(mocks.storeSettlementUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "REVERSED",
        }),
      })
    );

    expect(mocks.settlementEventCreate).toHaveBeenCalledTimes(2);

    expect(mocks.settlementEventCreate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "TRANSFER_REVERSED",
        }),
      })
    );

    expect(mocks.settlementEventCreate).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "RECONCILIATION_REQUIRED",
        }),
      })
    );
  });

  it("does not process duplicate reversed notifications", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(
      createSettlement("REVERSED")
    );

    const response = await sendTransferEvent(
      "transfer.reversed",
      createTransferData({ status: "reversed" })
    );

    expect(response.status).toBe(200);
    expect(mocks.storeSettlementUpdateMany).not.toHaveBeenCalled();
    expect(mocks.settlementEventCreate).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // AMOUNT MISMATCH
  // -----------------------------------------------------

  it("moves a settlement to reconciliation when the amount mismatches", async () => {
    const response = await sendTransferEvent(
      "transfer.success",
      createTransferData({ amount: 20000 })
    );

    expect(response.status).toBe(200);

    expect(mocks.storeSettlementUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "settlement-1",
          status: {
            in: ["PROCESSING", "SUCCESSFUL", "FAILED"],
          },
        },
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      })
    );

    expect(mocks.settlementEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "RECONCILIATION_REQUIRED",
          description: "Paystack transfer amount mismatch.",
        }),
      })
    );
  });

  it("does not create a reconciliation event when the amount-mismatch update loses a race", async () => {
    mocks.storeSettlementUpdateMany.mockResolvedValue({
      count: 0,
    });

    const response = await sendTransferEvent(
      "transfer.success",
      createTransferData({ amount: 20000 })
    );

    expect(response.status).toBe(200);
    expect(mocks.settlementEventCreate).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // CONFLICTING EVENTS
  // -----------------------------------------------------

  it("requires reconciliation when a failed transfer later reports success", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(
      createSettlement("FAILED")
    );

    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(200);

    expect(mocks.storeSettlementUpdateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: "settlement-1",
          status: "FAILED",
        },
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      })
    );

    expect(mocks.settlementEventCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          eventType: "RECONCILIATION_REQUIRED",
        }),
      })
    );
  });

  it("does not create a conflict event when the conditional update loses a race", async () => {
    mocks.storeSettlementFindUnique.mockResolvedValue(
      createSettlement("FAILED")
    );

    mocks.storeSettlementUpdateMany.mockResolvedValue({
      count: 0,
    });

    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(200);
    expect(mocks.settlementEventCreate).not.toHaveBeenCalled();
  });

  // -----------------------------------------------------
  // CONCURRENT STATE CHANGES AND DATABASE FAILURES
  // -----------------------------------------------------

  it("returns 500 when the settlement changes during a valid transfer update", async () => {
    mocks.storeSettlementUpdateMany.mockResolvedValue({
      count: 0,
    });

    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(500);
    expect(mocks.settlementEventCreate).not.toHaveBeenCalled();
  });

  it("returns 500 when settlement event creation fails", async () => {
    mocks.settlementEventCreate.mockRejectedValue(
      new Error("Database unavailable")
    );

    const response = await sendTransferEvent("transfer.success");

    expect(response.status).toBe(500);
  });
});