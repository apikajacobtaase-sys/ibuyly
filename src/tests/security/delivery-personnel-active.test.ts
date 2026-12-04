
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  checkPermission: vi.fn(),
  transaction: vi.fn(),
  assignmentFindMany: vi.fn(),
  assignmentFindFirst: vi.fn(),
  shipmentCreate: vi.fn(),
  shipmentUpdateMany: vi.fn(),
  shipmentFindUnique: vi.fn(),
  orderUpdateMany: vi.fn(),
  auditLogCreate: vi.fn(),
  codOtpCreate: vi.fn(),
  codOtpUpdateMany: vi.fn(),
  sendArkeselSms: vi.fn(),
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("@/lib/arkesel", () => ({
  sendArkeselSms: mocks.sendArkeselSms,
}));

vi.mock("@/lib/permissions", () => ({
  checkDeliveryPersonnelPermission: mocks.checkPermission,
}));

vi.mock("@/lib/db", () => ({
  db: {
    deliveryAssignment: {
      findMany: mocks.assignmentFindMany,
    },
    codDeliveryOtp: {
      updateMany: mocks.codOtpUpdateMany,
    },
    $transaction: mocks.transaction,
  },
}));

import { GET, PATCH } from "@/app/api/delivery-personnel/active/route";

const tx = {
  deliveryAssignment: {
    findFirst: mocks.assignmentFindFirst,
  },
  shipment: {
    create: mocks.shipmentCreate,
    updateMany: mocks.shipmentUpdateMany,
    findUnique: mocks.shipmentFindUnique,
  },
  order: {
    updateMany: mocks.orderUpdateMany,
  },
  auditLog: {
    create: mocks.auditLogCreate,
  },
  codDeliveryOtp: {
    create: mocks.codOtpCreate,
  },
};

function makeRequest(body?: unknown) {
  return new Request(
    "http://localhost:3000/api/delivery-personnel/active",
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }
  );
}

function setPersonnel() {
  mocks.getServerSession.mockResolvedValue({
    user: {
      id: "personnel-1",
      role: "DELIVERY_PERSONNEL",
    },
  });

  mocks.checkPermission.mockResolvedValue(true);
}

function makeAssignment(overrides = {}) {
  return {
    id: "assignment-1",
    orderId: "order-1",
    order: {
      id: "order-1",
      status: "PROCESSING",
      shipment: null,
    },
    ...overrides,
  };
}

function makeCodAssignment() {
  return {
    id: "assignment-1",
    orderId: "order-1",
    order: {
      id: "order-1",
      status: "SHIPPED",
      deliveryPhone: "+233200000000",
      payment: {
        provider: "CASH_ON_DELIVERY",
        status: "PENDING",
      },
      shipment: {
        id: "shipment-1",
        status: "IN_TRANSIT",
      },
    },
  };
}

function makeShipment(overrides = {}) {
  return {
    id: "shipment-1",
    orderId: "order-1",
    status: "PICKED_UP",
    trackingNumber: null,
    estimatedDelivery: null,
    ...overrides,
  };
}

describe("Delivery personnel active deliveries", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setPersonnel();

    mocks.assignmentFindMany.mockResolvedValue([
      {
        id: "assignment-1",
        acceptedAt: new Date(),
        order: {
          id: "order-1",
          status: "SHIPPED",
        },
      },
    ]);

    mocks.assignmentFindFirst.mockResolvedValue(makeAssignment());

    mocks.shipmentCreate.mockResolvedValue(makeShipment());

    mocks.shipmentUpdateMany.mockResolvedValue({
      count: 1,
    });

    mocks.shipmentFindUnique.mockResolvedValue(
      makeShipment({ status: "IN_TRANSIT" })
    );

    mocks.orderUpdateMany.mockResolvedValue({
      count: 1,
    });

    mocks.auditLogCreate.mockResolvedValue({});

    mocks.codOtpCreate.mockResolvedValue({
      id: "otp-1",
      orderId: "order-1",
      codeHash: "created-hash",
    });

    mocks.codOtpUpdateMany.mockResolvedValue({
      count: 1,
    });

    mocks.sendArkeselSms.mockResolvedValue({
      success: true,
      messageId: "sms-message-1",
    });

    mocks.transaction.mockImplementation(
      async (
        callback: (transaction: typeof tx) => Promise<unknown>
      ) => callback(tx)
    );
  });

  describe("GET - Retrieve active deliveries", () => {
    it("rejects unauthenticated users", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await GET();

      expect(response.status).toBe(401);
      expect(mocks.assignmentFindMany).not.toHaveBeenCalled();
    });

    it("rejects personnel without active delivery permission", async () => {
      mocks.checkPermission.mockResolvedValue(false);

      const response = await GET();

      expect(response.status).toBe(403);
      expect(mocks.assignmentFindMany).not.toHaveBeenCalled();
    });

    it("returns only the authenticated personnel's accepted active deliveries", async () => {
      const response = await GET();

      expect(response.status).toBe(200);

      const body = await response.json();

      expect(body.success).toBe(true);
      expect(body.deliveries).toHaveLength(1);

      expect(mocks.assignmentFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            deliveryPersonnelUserId: "personnel-1",
            status: "ACTIVE",
            acceptedAt: { not: null },
            order: {
              status: {
                notIn: ["DELIVERED", "CANCELLED", "REFUNDED"],
              },
            },
          }),
        })
      );
    });

    it("returns an empty list when there are no active deliveries", async () => {
      mocks.assignmentFindMany.mockResolvedValue([]);

      const response = await GET();

      expect(response.status).toBe(200);

      const body = await response.json();

      expect(body.success).toBe(true);
      expect(body.deliveries).toEqual([]);
    });

    it("handles database retrieval failures", async () => {
      mocks.assignmentFindMany.mockRejectedValue(
        new Error("Database unavailable")
      );

      const response = await GET();

      expect(response.status).toBe(500);
    });
  });

  describe("PATCH - Advance shipment tracking", () => {
    it("rejects unauthenticated users", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "PICKED_UP",
        })
      );

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects personnel without active delivery permission", async () => {
      mocks.checkPermission.mockResolvedValue(false);

      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "PICKED_UP",
        })
      );

      expect(response.status).toBe(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects invalid tracking requests", async () => {
      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "DELIVERED",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects missing assignment IDs", async () => {
      const response = await PATCH(
        makeRequest({
          assignmentId: "",
          status: "PICKED_UP",
        })
      );

      expect(response.status).toBe(400);
    });

    it("prevents updating another person's assignment", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(null);

      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "PICKED_UP",
        })
      );

      expect(response.status).toBe(404);
      expect(mocks.shipmentCreate).not.toHaveBeenCalled();
    });

    it("successfully creates a shipment when confirming pickup", async () => {
      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "PICKED_UP",
        })
      );

      expect(response.status).toBe(200);

      const body = await response.json();

      expect(body.success).toBe(true);
      expect(body.shipment.status).toBe("PICKED_UP");

      expect(mocks.shipmentCreate).toHaveBeenCalledWith({
        data: {
          orderId: "order-1",
          status: "PICKED_UP",
        },
      });

      expect(mocks.orderUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "order-1",
            status: "PROCESSING",
          },
          data: {
            status: "SHIPPED",
          },
        })
      );

      expect(mocks.auditLogCreate).toHaveBeenCalled();
    });

    it("successfully advances an existing shipment to IN_TRANSIT", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(
        makeAssignment({
          order: {
            id: "order-1",
            status: "SHIPPED",
            shipment: {
              id: "shipment-1",
              status: "PICKED_UP",
            },
          },
        })
      );

      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "IN_TRANSIT",
        })
      );

      expect(response.status).toBe(200);

      expect(mocks.shipmentUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "shipment-1",
            status: "PICKED_UP",
          },
          data: {
            status: "IN_TRANSIT",
          },
        })
      );

      expect(mocks.shipmentFindUnique).toHaveBeenCalledWith({
        where: { id: "shipment-1" },
      });
    });

    it("successfully advances IN_TRANSIT to OUT_FOR_DELIVERY", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(
        makeAssignment({
          order: {
            id: "order-1",
            status: "SHIPPED",
            shipment: {
              id: "shipment-1",
              status: "IN_TRANSIT",
            },
          },
        })
      );

      mocks.shipmentFindUnique.mockResolvedValue(
        makeShipment({ status: "OUT_FOR_DELIVERY" })
      );

      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "OUT_FOR_DELIVERY",
        })
      );

      expect(response.status).toBe(200);

      expect(mocks.shipmentUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: "shipment-1",
            status: "IN_TRANSIT",
          },
          data: {
            status: "OUT_FOR_DELIVERY",
          },
        })
      );
    });

    describe("COD delivery OTP", () => {
      beforeEach(() => {
        mocks.assignmentFindFirst.mockResolvedValue(
          makeCodAssignment()
        );

        mocks.shipmentFindUnique.mockResolvedValue(
          makeShipment({ status: "OUT_FOR_DELIVERY" })
        );
      });

      it("creates a COD OTP and sends it to the customer's delivery phone", async () => {
        const response = await PATCH(
          makeRequest({
            assignmentId: "assignment-1",
            status: "OUT_FOR_DELIVERY",
          })
        );

        expect(response.status).toBe(200);

        expect(mocks.codOtpCreate).toHaveBeenCalledWith({
          data: expect.objectContaining({
            orderId: "order-1",
            phone: "+233200000000",
            codeHash: expect.any(String),
            expiresAt: expect.any(Date),
            maxAttempts: 5,
          }),
        });

        expect(mocks.sendArkeselSms).toHaveBeenCalledWith(
          "+233200000000",
          expect.stringMatching(
            /verification code is \d{6}\. It expires in 5 minutes/
          )
        );

        expect(mocks.codOtpUpdateMany).toHaveBeenCalledWith({
          where: {
            id: "otp-1",
            codeHash: expect.any(String),
            verifiedAt: null,
            invalidatedAt: null,
          },
          data: {
            providerMessageId: "sms-message-1",
          },
        });
      });

      it("invalidates the exact OTP when SMS delivery fails", async () => {
        mocks.sendArkeselSms.mockResolvedValue({
          success: false,
          messageId: null,
        });

        const response = await PATCH(
          makeRequest({
            assignmentId: "assignment-1",
            status: "OUT_FOR_DELIVERY",
          })
        );

        expect(response.status).toBe(502);

        expect(mocks.codOtpUpdateMany).toHaveBeenCalledWith({
          where: {
            id: "otp-1",
            codeHash: expect.any(String),
            verifiedAt: null,
            invalidatedAt: null,
          },
          data: {
            invalidatedAt: expect.any(Date),
            invalidationReason: "SMS_FAILED",
          },
        });
      });

      it("handles SMS provider exceptions and invalidates the OTP", async () => {
        mocks.sendArkeselSms.mockRejectedValue(
          new Error("Arkesel unavailable")
        );

        const response = await PATCH(
          makeRequest({
            assignmentId: "assignment-1",
            status: "OUT_FOR_DELIVERY",
          })
        );

        expect(response.status).toBe(502);

        expect(mocks.codOtpUpdateMany).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              id: "otp-1",
              codeHash: expect.any(String),
            }),
            data: expect.objectContaining({
              invalidatedAt: expect.any(Date),
              invalidationReason: "SMS_FAILED",
            }),
          })
        );
      });

      it("does not report success when the OTP is no longer active after SMS submission", async () => {
        mocks.codOtpUpdateMany.mockResolvedValue({
          count: 0,
        });

        const response = await PATCH(
          makeRequest({
            assignmentId: "assignment-1",
            status: "OUT_FOR_DELIVERY",
          })
        );

        expect(response.status).toBe(409);

        const body = await response.json();

        expect(body.success).toBe(false);
        expect(mocks.sendArkeselSms).toHaveBeenCalled();
      });
    });

    it("rejects skipped tracking transitions", async () => {
      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "OUT_FOR_DELIVERY",
        })
      );

      expect(response.status).toBe(409);
      expect(mocks.shipmentCreate).not.toHaveBeenCalled();
      expect(mocks.auditLogCreate).not.toHaveBeenCalled();
    });

    it("does not allow personnel to mark an order as DELIVERED", async () => {
      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "DELIVERED",
        })
      );

      expect(response.status).toBe(400);
      expect(mocks.shipmentCreate).not.toHaveBeenCalled();
    });

    it.each(["DELIVERED", "CANCELLED", "REFUNDED"])(
      "rejects tracking updates for %s orders",
      async (orderStatus) => {
        mocks.assignmentFindFirst.mockResolvedValue(
          makeAssignment({
            order: {
              id: "order-1",
              status: orderStatus,
              shipment: null,
            },
          })
        );

        const response = await PATCH(
          makeRequest({
            assignmentId: "assignment-1",
            status: "PICKED_UP",
          })
        );

        expect(response.status).toBe(409);
        expect(mocks.shipmentCreate).not.toHaveBeenCalled();
      }
    );

    it("rejects concurrent shipment changes", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(
        makeAssignment({
          order: {
            id: "order-1",
            status: "SHIPPED",
            shipment: {
              id: "shipment-1",
              status: "PICKED_UP",
            },
          },
        })
      );

      mocks.shipmentUpdateMany.mockResolvedValue({
        count: 0,
      });

      const response = await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "IN_TRANSIT",
        })
      );

      expect(response.status).toBe(409);
      expect(mocks.auditLogCreate).not.toHaveBeenCalled();
    });

    it("records the tracking transition in the audit log", async () => {
      mocks.assignmentFindFirst.mockResolvedValue(
        makeAssignment({
          order: {
            id: "order-1",
            status: "SHIPPED",
            shipment: {
              id: "shipment-1",
              status: "PICKED_UP",
            },
          },
        })
      );

      await PATCH(
        makeRequest({
          assignmentId: "assignment-1",
          status: "IN_TRANSIT",
        })
      );

      expect(mocks.auditLogCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            userId: "personnel-1",
            action: "DELIVERY_TRACKING_UPDATED",
            resourceType: "Shipment",
            resourceId: "shipment-1",
            metadata: expect.objectContaining({
              orderId: "order-1",
              assignmentId: "assignment-1",
              previousStatus: "PICKED_UP",
              newStatus: "IN_TRANSIT",
            }),
          }),
        })
      );
    });
  });
});