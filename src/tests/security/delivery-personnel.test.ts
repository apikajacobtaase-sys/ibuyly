 import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  adminFindUnique: vi.fn(),
  userFindFirst: vi.fn(),
  personnelFindUnique: vi.fn(),
  personnelCreate: vi.fn(),
  profileUpdate: vi.fn(),
  userUpdate: vi.fn(),
  transaction: vi.fn(),
  logAudit: vi.fn(),
  personnelFindMany: vi.fn(),
personnelCount: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  authOptions: {},
}));

vi.mock("next-auth", () => ({
  getServerSession: mocks.getServerSession,
}));

vi.mock("@/lib/db", () => ({
  db: {
    user: {
      findUnique: mocks.adminFindUnique,
      findFirst: mocks.userFindFirst,
      findMany: mocks.personnelFindMany,
      count: mocks.personnelCount,
    },
    $transaction: mocks.transaction,
  },
}));

vi.mock("@/lib/audit", () => ({
  logAudit: mocks.logAudit,
}));

import { GET, POST } from "@/app/api/admin/delivery-personnel/route";
import { PATCH } from "@/app/api/admin/delivery-personnel/[id]/route";

const admin = {
  id: "admin-1",
  email: "admin@example.com",
  role: "SUPER_ADMIN",
  isActive: true,
  accountStatus: "ACTIVE",
};

const personnel = {
  id: "personnel-1",
  email: "delivery@example.com",
  firstName: "Jacob",
  lastName: "Awingura",
  phone: "0240000000",
  role: "DELIVERY_PERSONNEL",
  isActive: false,
  accountStatus: "DISABLED",
  deliveryPersonnelProfile: {
    id: "profile-1",
    status: "PENDING_VERIFICATION",
    vehicleType: "Motorcycle",
    vehicleRegistration: "GR-1234-26",
    serviceRegions: ["Accra"],
  },
};

const tx = {
  user: {
    create: mocks.personnelCreate,
    findUnique: mocks.personnelFindUnique,
    update: mocks.userUpdate,
  },
  deliveryPersonnelProfile: {
    update: mocks.profileUpdate,
  },
};

function makeRequest(
  url: string,
  method: string,
  body?: unknown
) {
  return new Request(url, {
    method,
    headers: { "Content-Type": "application/json" },
    ...(body !== undefined
      ? { body: JSON.stringify(body) }
      : {}),
  });
}

function setAdmin() {
  mocks.getServerSession.mockResolvedValue({
    user: {
      id: admin.id,
      email: admin.email,
      role: admin.role,
    },
  });

  mocks.adminFindUnique.mockResolvedValue(admin);
}

function setPersonnel(status = "PENDING_VERIFICATION") {
  mocks.personnelFindUnique.mockResolvedValue({
    ...personnel,
    deliveryPersonnelProfile: {
      ...personnel.deliveryPersonnelProfile,
      status,
    },
  });

  mocks.profileUpdate.mockResolvedValue({
    ...personnel.deliveryPersonnelProfile,
    status: "ACTIVE",
  });

  mocks.userUpdate.mockResolvedValue({
    ...personnel,
    isActive: true,
    accountStatus: "ACTIVE",
  });
}

describe("Delivery personnel security", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    setAdmin();
mocks.personnelFindMany.mockResolvedValue([]);
mocks.personnelCount.mockResolvedValue(0);
    mocks.userFindFirst.mockResolvedValue(null);
    mocks.personnelCreate.mockResolvedValue(personnel);
    mocks.logAudit.mockResolvedValue(undefined);

    mocks.transaction.mockImplementation(
      async (
        callback: (transaction: typeof tx) => Promise<unknown>
      ) => callback(tx)
    );

    setPersonnel();
  });
describe("Personnel listing", () => {
  const url = "http://localhost/api/admin/delivery-personnel";

  it("rejects unauthenticated requests", async () => {
    mocks.getServerSession.mockResolvedValue(null);

    const response = await GET(makeRequest(url, "GET"));

    expect(response.status).toBe(401);
    expect(mocks.personnelFindMany).not.toHaveBeenCalled();
  });

  it("rejects users without administrator permissions", async () => {
    mocks.adminFindUnique.mockResolvedValue({
      ...admin,
      role: "CUSTOMER",
    });

    const response = await GET(makeRequest(url, "GET"));

    expect(response.status).toBe(403);
    expect(mocks.personnelFindMany).not.toHaveBeenCalled();
  });

  it("returns personnel records and pagination", async () => {
    mocks.personnelFindMany.mockResolvedValue([personnel]);
    mocks.personnelCount.mockResolvedValue(1);

    const response = await GET(makeRequest(url, "GET"));
    const data = await response.json();

    expect(response.status).toBe(200);
    expect(data.personnel).toHaveLength(1);
    expect(data.pagination).toEqual({
      page: 1,
      limit: 20,
      total: 1,
      totalPages: 1,
    });
  });

  it("filters personnel by status", async () => {
    const response = await GET(
      makeRequest(`${url}?status=ACTIVE`, "GET")
    );

    expect(response.status).toBe(200);

    expect(mocks.personnelFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          deliveryPersonnelProfile: expect.objectContaining({
            is: { status: "ACTIVE" },
          }),
        }),
      })
    );
  });

  it("rejects invalid status filters", async () => {
    const response = await GET(
      makeRequest(`${url}?status=INVALID`, "GET")
    );

    expect(response.status).toBe(400);
    expect(mocks.personnelFindMany).not.toHaveBeenCalled();
  });

  it("supports pagination parameters", async () => {
    const response = await GET(
      makeRequest(`${url}?page=2&limit=10`, "GET")
    );

    expect(response.status).toBe(200);

    expect(mocks.personnelFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skip: 10,
        take: 10,
      })
    );
  });
});
  describe("Onboarding", () => {
    const validData = {
      firstName: "Jacob",
      lastName: "Awingura",
      email: "delivery@example.com",
      phone: "0240000000",
      vehicleType: "Motorcycle",
      vehicleRegistration: "GR-1234-26",
      serviceRegions: ["Accra"],
    };

    it("rejects unauthenticated requests", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await POST(
        makeRequest(
          "http://localhost/api/admin/delivery-personnel",
          "POST",
          validData
        )
      );

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects users without administrator permissions", async () => {
      mocks.adminFindUnique.mockResolvedValue({
        ...admin,
        role: "CUSTOMER",
      });

      const response = await POST(
        makeRequest(
          "http://localhost/api/admin/delivery-personnel",
          "POST",
          validData
        )
      );

      expect(response.status).toBe(403);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects duplicate email or phone numbers", async () => {
      mocks.userFindFirst.mockResolvedValue({
        email: validData.email,
        phone: validData.phone,
      });

      const response = await POST(
        makeRequest(
          "http://localhost/api/admin/delivery-personnel",
          "POST",
          validData
        )
      );

      expect(response.status).toBe(409);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("rejects invalid onboarding information", async () => {
      const response = await POST(
        makeRequest(
          "http://localhost/api/admin/delivery-personnel",
          "POST",
          { email: "invalid-email" }
        )
      );

      expect(response.status).toBe(400);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });

    it("creates disabled delivery personnel pending verification", async () => {
      const response = await POST(
        makeRequest(
          "http://localhost/api/admin/delivery-personnel",
          "POST",
          validData
        )
      );

      const data = await response.json();

      expect(response.status).toBe(201);

      expect(mocks.personnelCreate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            email: "delivery@example.com",
            role: "DELIVERY_PERSONNEL",
            isActive: false,
            accountStatus: "DISABLED",
          }),
        })
      );

      expect(data.temporaryPassword).toBeTruthy();

      expect(mocks.logAudit).toHaveBeenCalledWith(
        expect.objectContaining({
          userId: admin.id,
          action: "DELIVERY_PERSONNEL_CREATED",
        })
      );
    });
  });

  describe("Status management", () => {
    const url =
      "http://localhost/api/admin/delivery-personnel/personnel-1";

    const params = {
      params: Promise.resolve({ id: "personnel-1" }),
    };

    it("activates personnel pending verification", async () => {
      setPersonnel("PENDING_VERIFICATION");

      const response = await PATCH(
        makeRequest(url, "PATCH", {
          action: "ACTIVATE",
        }),
        params
      );

      expect(response.status).toBe(200);

      expect(mocks.profileUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "ACTIVE",
            verifiedById: admin.id,
          }),
        })
      );

      expect(mocks.userUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            isActive: true,
            accountStatus: "ACTIVE",
          },
        })
      );
    });

    it("suspends active personnel", async () => {
      setPersonnel("ACTIVE");

      const response = await PATCH(
        makeRequest(url, "PATCH", {
          action: "SUSPEND",
          reason: "Repeated delivery complaints",
        }),
        params
      );

      expect(response.status).toBe(200);

      expect(mocks.profileUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            status: "SUSPENDED",
            suspensionReason: "Repeated delivery complaints",
          }),
        })
      );

      expect(mocks.userUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            isActive: false,
            accountStatus: "SUSPENDED",
          },
        })
      );
    });

    it("rejects invalid status transitions", async () => {
      setPersonnel("INACTIVE");

      const response = await PATCH(
        makeRequest(url, "PATCH", {
          action: "ACTIVATE",
        }),
        params
      );

      expect(response.status).toBe(409);
    });

    it("rejects suspension without a valid reason", async () => {
      setPersonnel("ACTIVE");

      const response = await PATCH(
        makeRequest(url, "PATCH", {
          action: "SUSPEND",
          reason: "No",
        }),
        params
      );

      expect(response.status).toBe(400);
      expect(mocks.profileUpdate).not.toHaveBeenCalled();
    });

    it("rejects unauthenticated status changes", async () => {
      mocks.getServerSession.mockResolvedValue(null);

      const response = await PATCH(
        makeRequest(url, "PATCH", {
          action: "ACTIVATE",
        }),
        params
      );

      expect(response.status).toBe(401);
      expect(mocks.transaction).not.toHaveBeenCalled();
    });
  });
});