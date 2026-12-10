import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { executeRefundOperation } from "@/lib/refunds/execute-refund-operation";

vi.mock("@/lib/db", () => ({
  db: {
    refundOperation: {
      findUnique: vi.fn(),
      updateMany: vi.fn(),
    },
  },
}));

const operationId = "refund-123";
const providerReference = `IBUY-${operationId}`;

function createOperation(overrides: any = {}) {
  return {
    id: operationId,
    status: "PENDING",
    provider: "PAYSTACK",
    amount: new Prisma.Decimal(25.5),
    orderId: "order-123",
    payment: {
      provider: "PAYSTACK",
      providerTransactionId: "transaction-123",
      status: "SUCCESSFUL",
      orderId: "order-123",
    },
    order: {
      id: "order-123",
    },
    ...overrides,
  };
}

function mockResponse(
  body: unknown,
  status = 200,
  ok = true,
): Response {
  return {
    ok,
    status,
    json: vi.fn().mockResolvedValue(body),
  } as unknown as Response;
}

function successfulPaystackResponse(
  reference = providerReference,
) {
  return {
    status: true,
    message: "Refund pending",
    data: {
      id: 123,
      status: "pending",
      reference,
    },
  };
}

describe("executeRefundOperation", () => {
  const originalSecret = process.env.PAYSTACK_SECRET_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("PAYSTACK_SECRET_KEY", "test-paystack-secret");

    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation() as any,
    );

    vi.mocked(db.refundOperation.updateMany).mockResolvedValue({
      count: 1,
    } as any);

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        mockResponse(successfulPaystackResponse()),
      ),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();

    if (originalSecret === undefined) {
      delete process.env.PAYSTACK_SECRET_KEY;
    } else {
      process.env.PAYSTACK_SECRET_KEY = originalSecret;
    }
  });

  it("successfully submits a refund to Paystack", async () => {
    const result = await executeRefundOperation(operationId);

    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        status: "PROCESSING",
        providerReference,
        providerStatus: "pending",
      }),
    );

    expect(fetch).toHaveBeenCalledWith(
      "https://api.paystack.co/refund",
      expect.objectContaining({
        method: "POST",
        headers: expect.objectContaining({
          Authorization: "Bearer test-paystack-secret",
        }),
        body: JSON.stringify({
          transaction: "transaction-123",
          amount: 2550,
          reference: providerReference,
        }),
        cache: "no-store",
      }),
    );

    expect(db.refundOperation.updateMany).toHaveBeenCalledTimes(2);
  });

  it("rejects execution when the Paystack secret is missing", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow("PAYSTACK_SECRET_KEY is not configured.");

    expect(db.refundOperation.findUnique).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects an operation that does not exist", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(null);

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow("Refund operation not found.");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns successfully when the refund is already completed", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({ status: "SUCCEEDED" }) as any,
    );

    const result = await executeRefundOperation(operationId);

    expect(result).toEqual({
      success: true,
      status: "SUCCEEDED",
      alreadyCompleted: true,
    });

    expect(db.refundOperation.updateMany).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects operations that are not pending", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({ status: "PROCESSING" }) as any,
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "Refund operation cannot be submitted from status PROCESSING.",
    );

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects payments that are not Paystack payments", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({ provider: "OTHER_PROVIDER" }) as any,
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow("A valid Paystack payment is required.");

    expect(db.refundOperation.updateMany).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects payments without a provider transaction ID", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({
        payment: {
          provider: "PAYSTACK",
          providerTransactionId: null,
          status: "SUCCESSFUL",
          orderId: "order-123",
        },
      }) as any,
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow("A valid Paystack payment is required.");

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects unsuccessful or mismatched original payments", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({
        payment: {
          provider: "PAYSTACK",
          providerTransactionId: "transaction-123",
          status: "PENDING",
          orderId: "order-123",
        },
      }) as any,
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "The original payment is not eligible for refund.",
    );

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects invalid refund amounts", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({
        amount: new Prisma.Decimal(0),
      }) as any,
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow("Invalid refund amount.");

    expect(db.refundOperation.updateMany).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not submit when another request already claimed the operation", async () => {
    vi.mocked(db.refundOperation.updateMany).mockResolvedValueOnce({
      count: 0,
    } as any);

    vi.mocked(db.refundOperation.findUnique)
      .mockResolvedValueOnce(createOperation() as any)
      .mockResolvedValueOnce({
        status: "PROCESSING",
      } as any);

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "Refund operation was already claimed or changed status: PROCESSING.",
    );

    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns successfully when a concurrent request already completed the refund", async () => {
    vi.mocked(db.refundOperation.updateMany).mockResolvedValueOnce({
      count: 0,
    } as any);

    vi.mocked(db.refundOperation.findUnique)
      .mockResolvedValueOnce(createOperation() as any)
      .mockResolvedValueOnce({
        status: "SUCCEEDED",
      } as any);

    const result = await executeRefundOperation(operationId);

    expect(result).toEqual({
      success: true,
      status: "SUCCEEDED",
      alreadyCompleted: true,
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it("moves the operation to reconciliation after a network failure", async () => {
    vi.mocked(fetch).mockRejectedValueOnce(
      new Error("Network timeout"),
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "Paystack refund outcome is unknown. Reconcile using the saved refund reference; do not resubmit.",
    );

    expect(db.refundOperation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          id: operationId,
          status: "PROCESSING",
        },
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      }),
    );
  });

  it("moves the operation to reconciliation when Paystack returns unreadable JSON", async () => {
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: vi.fn().mockRejectedValue(new Error("Invalid JSON")),
    } as any);

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "Paystack returned an unreadable response. Reconciliation is required.",
    );

    expect(db.refundOperation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      }),
    );
  });

  it("marks a definitive Paystack rejection as failed", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      mockResponse(
        {
          status: false,
          message: "Refund rejected",
        },
        400,
        false,
      ),
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow("Paystack rejected the refund: Refund rejected.");

    expect(db.refundOperation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "FAILED",
        }),
      }),
    );
  });

  it("requires reconciliation for uncertain Paystack server errors", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      mockResponse(
        {
          status: false,
          message: "Internal server error",
        },
        500,
        false,
      ),
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "Paystack refund outcome is uncertain. Reconciliation is required.",
    );

    expect(db.refundOperation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      }),
    );
  });

  it("requires reconciliation when Paystack returns a different reference", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      mockResponse(
        successfulPaystackResponse("WRONG-REFERENCE"),
      ),
    );

    await expect(
      executeRefundOperation(operationId),
    ).rejects.toThrow(
      "Paystack returned an unexpected refund reference. Reconciliation is required.",
    );

    expect(db.refundOperation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          providerReference,
        }),
        data: expect.objectContaining({
          status: "REQUIRES_RECONCILIATION",
        }),
      }),
    );
  });

  it("keeps an accepted refund processing until webhook confirmation", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      mockResponse(successfulPaystackResponse()),
    );

    const result = await executeRefundOperation(operationId);

    expect(result).toEqual(
      expect.objectContaining({
        success: true,
        status: "PROCESSING",
        providerReference,
      }),
    );

    expect(db.refundOperation.updateMany).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: {
          id: operationId,
          status: "PROCESSING",
          providerReference,
        },
        data: expect.objectContaining({
          providerResponse: expect.any(Object),
        }),
      }),
    );

    expect(db.refundOperation.updateMany).not.toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          status: "SUCCEEDED",
        }),
      }),
    );
  });
});