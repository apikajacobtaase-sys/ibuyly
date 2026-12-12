import { beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "crypto";

const mocks = vi.hoisted(() => {
  const tx = {
    arkeselSmsWebhookEvent: {
      create: vi.fn(),
    },
    storeSettlementVerification: {
      findFirst: vi.fn(),
      update: vi.fn(),
    },
  };

  return {
    tx,
    transaction: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({
  db: {
    $transaction: mocks.transaction,
  },
}));

import { GET } from "@/app/api/webhooks/arkesel/sms/route";

const WEBHOOK_SECRET = "test-arkesel-webhook-secret";

function createSignature(
  params: Record<string, string>,
  timestamp: string,
  secret = WEBHOOK_SECRET
) {
  const sortedPayload = Object.fromEntries(
    Object.entries(params).sort(([a], [b]) =>
      a < b ? -1 : a > b ? 1 : 0
    )
  );

  return (
    "v1=" +
    createHmac("sha256", secret)
      .update(`${timestamp}.${JSON.stringify(sortedPayload)}`)
      .digest("hex")
  );
}

function createRequest(options: {
  smsId?: string;
  status?: string;
  timestamp?: string;
  signature?: string;
  webhookId?: string;
  extraParams?: Record<string, string>;
} = {}) {
  const timestamp =
    options.timestamp ?? Math.floor(Date.now() / 1000).toString();

  const params = {
    sms_id: options.smsId ?? "sms-123",
    status: options.status ?? "DELIVERED",
    ...options.extraParams,
  };

  const signature =
    options.signature ?? createSignature(params, timestamp);

  const query = new URLSearchParams(params);

  return new Request(
    `http://localhost/api/webhooks/arkesel/sms?${query.toString()}`,
    {
      method: "GET",
      headers: {
        "X-Arkesel-Webhook-Timestamp": timestamp,
        "X-Arkesel-Webhook-Signature": signature,
        "X-Arkesel-Webhook-Id":
          options.webhookId ?? "webhook-123",
      },
    }
  );
}

function createVerification(
  overrides: Record<string, unknown> = {}
) {
  return {
    id: "verification-123",
    smsStatus: "PENDING",
    ...overrides,
  };
}

describe("Arkesel SMS delivery webhook", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.ARKESEL_WEBHOOK_SECRET = WEBHOOK_SECRET;

    mocks.transaction.mockImplementation(
      async (callback) => callback(mocks.tx)
    );

    mocks.tx.arkeselSmsWebhookEvent.create.mockResolvedValue({
      id: "event-123",
    });

    mocks.tx.storeSettlementVerification.findFirst.mockResolvedValue(
      createVerification()
    );

    mocks.tx.storeSettlementVerification.update.mockResolvedValue({
      id: "verification-123",
    });
  });

  describe("Signature verification", () => {
    it("accepts a valid Arkesel signature", async () => {
      const response = await GET(createRequest());

      expect(response.status).toBe(200);
    });

    it("rejects an invalid signature", async () => {
      const response = await GET(
        createRequest({
          signature: "v1=" + "a".repeat(64),
        })
      );

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects an expired timestamp", async () => {
      const expiredTimestamp = (
        Math.floor(Date.now() / 1000) - 600
      ).toString();

      const params = {
        sms_id: "sms-123",
        status: "DELIVERED",
      };

      const response = await GET(
        createRequest({
          timestamp: expiredTimestamp,
          signature: createSignature(
            params,
            expiredTimestamp
          ),
        })
      );

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects a missing webhook secret", async () => {
      delete process.env.ARKESEL_WEBHOOK_SECRET;

      const response = await GET(createRequest());

      expect(response.status).toBe(503);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("supports multiple signatures during secret rotation", async () => {
      const request = createRequest();

      const headers = new Headers(request.headers);

      headers.set(
        "X-Arkesel-Webhook-Signature",
        `v1=${"a".repeat(64)}, ${headers.get(
          "X-Arkesel-Webhook-Signature"
        )}`
      );

      const rotatedRequest = new Request(request.url, {
        method: "GET",
        headers,
      });

      const response = await GET(rotatedRequest);

      expect(response.status).toBe(200);
    });
  });

  describe("Webhook validation", () => {
    it("rejects missing SMS message IDs", async () => {
      const response = await GET(
        createRequest({
          smsId: "",
        })
      );

      expect(response.status).toBe(400);
    });

    it("rejects missing webhook IDs", async () => {
      const request = createRequest();

      const headers = new Headers(request.headers);
      headers.delete("X-Arkesel-Webhook-Id");

      const response = await GET(
        new Request(request.url, {
          method: "GET",
          headers,
        })
      );

      expect(response.status).toBe(400);
    });
  });

  describe("Delivery status processing", () => {
    it("updates a verification to DELIVERED", async () => {
      const response = await GET(createRequest());

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.updated).toBe(true);

      expect(
        mocks.tx.storeSettlementVerification.update
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "verification-123",
          },
          data: expect.objectContaining({
            smsStatus: "DELIVERED",
            smsProviderError: null,
          }),
        })
      );
    });

    it("updates a verification to QUEUED", async () => {
      const response = await GET(
        createRequest({
          status: "QUEUED",
        })
      );

      expect(response.status).toBe(200);

      expect(
        mocks.tx.storeSettlementVerification.update
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            smsStatus: "QUEUED",
          }),
        })
      );
    });

    it("does not allow SUBMITTED to overwrite QUEUED", async () => {
      mocks.tx.storeSettlementVerification.findFirst.mockResolvedValue(
        createVerification({
          smsStatus: "QUEUED",
        })
      );

      const response = await GET(
        createRequest({
          status: "SUBMITTED",
        })
      );

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.reason).toBe("STALE_STATUS");

      expect(
        mocks.tx.storeSettlementVerification.update
      ).not.toHaveBeenCalled();
    });

    it("does not overwrite DELIVERED with another status", async () => {
      mocks.tx.storeSettlementVerification.findFirst.mockResolvedValue(
        createVerification({
          smsStatus: "DELIVERED",
        })
      );

      const response = await GET(
        createRequest({
          status: "SUBMITTED",
        })
      );

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.alreadyFinal).toBe(true);

      expect(
        mocks.tx.storeSettlementVerification.update
      ).not.toHaveBeenCalled();
    });

    it("does not overwrite EXPIRED with DELIVERED", async () => {
      mocks.tx.storeSettlementVerification.findFirst.mockResolvedValue(
        createVerification({
          smsStatus: "EXPIRED",
        })
      );

      const response = await GET(
        createRequest({
          status: "DELIVERED",
        })
      );

      expect(response.status).toBe(200);

      expect(
        mocks.tx.storeSettlementVerification.update
      ).not.toHaveBeenCalled();
    });

    it("records provider failure status", async () => {
      const response = await GET(
        createRequest({
          status: "NOT_DELIVERED",
        })
      );

      expect(response.status).toBe(200);

      expect(
        mocks.tx.storeSettlementVerification.update
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            smsStatus: "NOT_DELIVERED",
            smsProviderError: "NOT_DELIVERED",
          }),
        })
      );
    });

    it("records unknown statuses without updating verification", async () => {
      const response = await GET(
        createRequest({
          status: "NEW_PROVIDER_STATUS",
        })
      );

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.reason).toBe("UNKNOWN_STATUS");

      expect(
        mocks.tx.arkeselSmsWebhookEvent.create
      ).toHaveBeenCalled();

      expect(
        mocks.tx.storeSettlementVerification.update
      ).not.toHaveBeenCalled();
    });
  });

  describe("Message and event tracking", () => {
    it("records callbacks for unknown SMS message IDs", async () => {
      mocks.tx.storeSettlementVerification.findFirst.mockResolvedValue(
        null
      );

      const response = await GET(createRequest());

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.reason).toBe("UNKNOWN_MESSAGE");

      expect(
        mocks.tx.arkeselSmsWebhookEvent.create
      ).toHaveBeenCalled();
    });

    it("records webhook events before looking up the SMS message", async () => {
      await GET(createRequest());

      expect(
        mocks.tx.arkeselSmsWebhookEvent.create
      ).toHaveBeenCalledBefore(
        mocks.tx.storeSettlementVerification.findFirst
      );
    });

    it("acknowledges duplicate webhook IDs", async () => {
      const duplicateError = Object.assign(
        new Error("Duplicate webhook"),
        { code: "P2002" }
      );

      mocks.tx.arkeselSmsWebhookEvent.create.mockRejectedValue(
        duplicateError
      );

      const response = await GET(createRequest());

      const data = await response.json();

      expect(response.status).toBe(200);
      expect(data.duplicate).toBe(true);

      expect(
        mocks.tx.storeSettlementVerification.update
      ).not.toHaveBeenCalled();
    });

    it("returns 500 when database processing fails", async () => {
      mocks.transaction.mockRejectedValue(
        new Error("Database unavailable")
      );

      const response = await GET(createRequest());

      expect(response.status).toBe(500);
    });
  });
});