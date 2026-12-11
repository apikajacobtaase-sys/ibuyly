 import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { getServerSession } from "next-auth";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/admin/refunds/[id]/reconcile/route";
import { finalizeRefundOperation } from "@/lib/refunds/finalize-refund-operation";

vi.mock("@/lib/db", () => ({
  db: {
    refundOperation: {
      findUnique: vi.fn(),
    },
    auditLog: {
      create: vi.fn(),
    },
  },
}));

vi.mock("next-auth", () => ({
  getServerSession: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/refunds/finalize-refund-operation", () => ({
  finalizeRefundOperation: vi.fn(),
}));

const operationId = "refund-123";
const providerReference = "IBUY-refund-123";
const transactionReference = "transaction-123";

function createOperation(overrides: any = {}) {
  return {
    id: operationId,
    status: "PROCESSING",
    provider: "PAYSTACK",
    providerReference,
    amount: {
      toNumber: () => 25.5,
    },
    currency: "GHS",
    orderId: "order-123",
    payment: {
      provider: "PAYSTACK",
      providerTransactionId: transactionReference,
      status: "SUCCESSFUL",
      currency: "GHS",
      orderId: "order-123",
    },
    order: {
      id: "order-123",
    },
    ...overrides,
  };
}

function createResponse(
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

function createRefundResponse(overrides: any = {}) {
  return {
    status: true,
    message: "Refund retrieved",
    data: [
      {
        id: 456,
        reference: providerReference,
        transaction: 789,
        amount: 2550,
        currency: "GHS",
        status: "processed",
        ...overrides,
      },
    ],
  };
}

function createTransactionResponse(overrides: any = {}) {
  return {
    status: true,
    message: "Verification successful",
    data: {
      id: 789,
      reference: transactionReference,
      status: "success",
      currency: "GHS",
      ...overrides,
    },
  };
}

function mockSuccessfulFetch(
  refundBody: unknown = createRefundResponse(),
  transactionBody: unknown = createTransactionResponse(),
) {
  vi.mocked(fetch)
    .mockResolvedValueOnce(createResponse(refundBody))
    .mockResolvedValueOnce(createResponse(transactionBody));
}

async function callRoute() {
  return POST(
    new NextRequest("http://localhost/api/admin/refunds/refund-123/reconcile", {
      method: "POST",
    }),
    {
      params: Promise.resolve({ id: operationId }),
    },
  );
}

async function responseBody(response: Response) {
  return response.json();
}

describe("POST /api/admin/refunds/[id]/reconcile", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    vi.stubEnv("PAYSTACK_SECRET_KEY", "test-paystack-secret");

    vi.mocked(getServerSession).mockResolvedValue({
      user: {
        id: "admin-123",
        role: "SUPER_ADMIN",
      },
    } as any);

    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation() as any,
    );

    vi.mocked(db.auditLog.create).mockResolvedValue({} as any);

    vi.mocked(finalizeRefundOperation).mockResolvedValue({
      matched: true,
      status: "SUCCEEDED",
      alreadyFinalized: false,
    } as any);

    vi.stubGlobal("fetch", vi.fn());

    mockSuccessfulFetch();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("rejects unauthenticated requests", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(await responseBody(response)).toEqual({
      error: "Unauthorized. Super Admin only.",
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects users who are not super admins", async () => {
    vi.mocked(getServerSession).mockResolvedValue({
      user: {
        id: "admin-123",
        role: "ADMIN",
      },
    } as any);

    const response = await callRoute();

    expect(response.status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns 404 when the refund operation does not exist", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(null);

    const response = await callRoute();

    expect(response.status).toBe(404);
    expect(await responseBody(response)).toEqual({
      error: "Refund operation not found.",
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns success when the refund is already completed", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({ status: "SUCCEEDED" }) as any,
    );

    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(await responseBody(response)).toEqual({
      success: true,
      status: "SUCCEEDED",
      alreadyCompleted: true,
    });

    expect(fetch).not.toHaveBeenCalled();
    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects operations that cannot be reconciled", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({ status: "PENDING" }) as any,
    );

    const response = await callRoute();

    expect(response.status).toBe(409);
    expect(await responseBody(response)).toEqual({
      error: "Cannot reconcile refund from status PENDING.",
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects operations with incomplete Paystack references", async () => {
    vi.mocked(db.refundOperation.findUnique).mockResolvedValue(
      createOperation({
        providerReference: null,
      }) as any,
    );

    const response = await callRoute();

    expect(response.status).toBe(409);
    expect(await responseBody(response)).toEqual({
      error: "Refund operation has incomplete Paystack references.",
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it("rejects when the Paystack secret is missing", async () => {
    vi.stubEnv("PAYSTACK_SECRET_KEY", "");

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Paystack is not configured.",
    });

    expect(fetch).not.toHaveBeenCalled();
  });

  it("looks up the existing refund using its saved reference", async () => {
    const response = await callRoute();

    expect(response.status).toBe(200);

    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        href: expect.stringContaining(
          `reference=${encodeURIComponent(providerReference)}`,
        ),
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer test-paystack-secret",
        }),
        cache: "no-store",
      }),
    );
  });

  it("rejects unsuccessful Paystack refund lookup responses", async () => {
    vi.mocked(fetch).mockReset();

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse(
        {
          status: false,
          message: "Lookup failed",
          data: [],
        },
      ),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Invalid Paystack refund lookup response.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("returns 202 when Paystack has not returned the refund yet", async () => {
    vi.mocked(fetch).mockReset();

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse({
        status: true,
        data: [],
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(202);
    expect(await responseBody(response)).toEqual(
      expect.objectContaining({
        success: false,
        status: "PROCESSING",
        message: expect.stringContaining(
          "No new refund was submitted.",
        ),
      }),
    );

    expect(fetch).toHaveBeenCalledTimes(1);
    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects multiple refunds matching the same reference", async () => {
    vi.mocked(fetch).mockReset();

    const refund = createRefundResponse().data[0];

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse({
        status: true,
        data: [refund, refund],
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(409);
    expect(await responseBody(response)).toEqual({
      error:
        "Multiple Paystack refunds match this reference. Manual reconciliation is required.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects incomplete Paystack refund details", async () => {
    vi.mocked(fetch).mockReset();

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse({
        status: true,
        data: [
          {
            reference: providerReference,
            amount: 2550,
            currency: "GHS",
            status: "processed",
          },
        ],
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Paystack returned incomplete refund details.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects refund amount mismatches", async () => {
    vi.mocked(fetch).mockReset();

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse(
        createRefundResponse({
          amount: 5000,
        }),
      ),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Paystack refund amount or currency mismatch.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects refund currency mismatches", async () => {
    vi.mocked(fetch).mockReset();

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse(
        createRefundResponse({
          currency: "USD",
        }),
      ),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Paystack refund amount or currency mismatch.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects failed original transaction verification", async () => {
    vi.mocked(fetch).mockReset();

    mockSuccessfulFetch(
      createRefundResponse(),
      createTransactionResponse({
        status: "failed",
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error:
        "Paystack refund does not match the verified original transaction.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects mismatched original transaction IDs", async () => {
    vi.mocked(fetch).mockReset();

    mockSuccessfulFetch(
      createRefundResponse(),
      createTransactionResponse({
        id: 999,
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error:
        "Paystack refund does not match the verified original transaction.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("rejects unsupported Paystack refund statuses", async () => {
    vi.mocked(fetch).mockReset();

    mockSuccessfulFetch(
      createRefundResponse({
        status: "unknown-status",
      }),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Unsupported Paystack refund status: unknown-status",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });

  it("finalizes a verified successful refund and writes an audit log", async () => {
    vi.mocked(fetch).mockReset();
    mockSuccessfulFetch();

    const response = await callRoute();

    expect(response.status).toBe(200);
    expect(await responseBody(response)).toEqual({
      success: true,
      operationId,
      status: "SUCCEEDED",
      message: "Refund reconciliation completed.",
    });

    expect(finalizeRefundOperation).toHaveBeenCalledWith({
      status: "processed",
      refund_reference: providerReference,
      transaction_reference: transactionReference,
      amount: 2550,
      currency: "GHS",
    });

    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "admin-123",
        action: "REFUND_RECONCILED",
        resourceType: "RefundOperation",
        resourceId: operationId,
        metadata: expect.objectContaining({
          providerReference,
          providerRefundId: 456,
          providerStatus: "processed",
          resultStatus: "SUCCEEDED",
        }),
      }),
    });
  });

  it("returns 409 when the finalizer cannot match the refund", async () => {
    vi.mocked(fetch).mockReset();
    mockSuccessfulFetch();

    vi.mocked(finalizeRefundOperation).mockResolvedValue({
      matched: false,
      reason: "Refund operation could not be matched.",
    } as any);

    const response = await callRoute();

    expect(response.status).toBe(409);
    expect(await responseBody(response)).toEqual({
      error: "Refund operation could not be matched.",
    });

    expect(db.auditLog.create).not.toHaveBeenCalled();
  });

  it("returns a server error when the Paystack lookup fails", async () => {
    vi.mocked(fetch).mockReset();

    vi.mocked(fetch).mockResolvedValueOnce(
      createResponse(
        { message: "Unavailable" },
        503,
        false,
      ),
    );

    const response = await callRoute();

    expect(response.status).toBe(500);
    expect(await responseBody(response)).toEqual({
      error: "Paystack refund lookup returned HTTP 503.",
    });

    expect(finalizeRefundOperation).not.toHaveBeenCalled();
  });
});