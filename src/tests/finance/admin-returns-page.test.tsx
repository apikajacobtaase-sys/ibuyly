 import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

const mocks = vi.hoisted(() => ({
  useSession: vi.fn(),
  fetch: vi.fn(),
}));

vi.mock("next-auth/react", () => ({
  useSession: mocks.useSession,
}));

import AdminReturnsPage from "@/app/admin/returns/page";

const sampleReturn = {
  id: "return-1",
  orderId: "order-1",
  orderItemId: "item-1",
  reason: "DAMAGED_ITEM",
  quantity: 1,
  status: "REQUESTED",
  reviewNote: null,
  createdAt: "2026-12-10T10:00:00.000Z",
  order: {
    totalAmount: 500,
    user: {
      firstName: "John",
      lastName: "Doe",
      email: "john@example.com",
      phone: "0240000000",
    },
  },
  orderItem: {
    title: "Laptop",
    quantity: 2,
    price: 500,
    status: "DELIVERED",
  },
  refundOperation: null,
};

function response(data: unknown, ok = true) {
  return {
    ok,
    json: async () => data,
  };
}

describe("Admin returns management page", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mocks.useSession.mockReturnValue({
      data: {
        user: {
          id: "admin-1",
          role: "SUPER_ADMIN",
        },
      },
      status: "authenticated",
    });

    mocks.fetch.mockResolvedValue(
      response({ returns: [sampleReturn] }),
    );

    vi.stubGlobal("fetch", mocks.fetch);

    vi.spyOn(window, "alert").mockImplementation(() => {});
    vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.spyOn(window, "prompt").mockReturnValue("Reviewed");
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("displays loading while the session is loading", () => {
    mocks.useSession.mockReturnValue({
      data: null,
      status: "loading",
    });

    render(<AdminReturnsPage />);

    expect(screen.getByText("Loading...")).toBeTruthy();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("denies access to users who are not SUPER_ADMIN", () => {
    mocks.useSession.mockReturnValue({
      data: {
        user: {
          role: "ADMIN",
        },
      },
      status: "authenticated",
    });

    render(<AdminReturnsPage />);

    expect(
      screen.getByText("Access denied. Super Admin only."),
    ).toBeTruthy();

    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("loads and displays return requests", async () => {
    render(<AdminReturnsPage />);

    expect(await screen.findByText("Laptop")).toBeTruthy();
    expect(screen.getByText("John Doe")).toBeTruthy();
    expect(screen.getByText("DAMAGED ITEM")).toBeTruthy();

    expect(
      screen.getAllByText("REQUESTED").length,
    ).toBeGreaterThan(0);

    expect(mocks.fetch).toHaveBeenCalledWith(
      "/api/admin/returns",
      expect.objectContaining({
        cache: "no-store",
      }),
    );
  });

  it("displays an empty state when no returns exist", async () => {
    mocks.fetch.mockResolvedValue(
      response({ returns: [] }),
    );

    render(<AdminReturnsPage />);

    expect(
      await screen.findByText("No return requests found"),
    ).toBeTruthy();
  });

  it("filters returns by status", async () => {
    render(<AdminReturnsPage />);

    await screen.findByText("Laptop");

    fireEvent.click(
      screen.getByRole("button", { name: "RECEIVED", exact: true }),
    );

    await waitFor(() => {
      expect(mocks.fetch).toHaveBeenCalledWith(
        "/api/admin/returns?status=RECEIVED",
        expect.objectContaining({
          cache: "no-store",
        }),
      );
    });
  });

  it("sends an approval request with the review note", async () => {
    mocks.fetch.mockImplementation(async (_url, options) => {
      if (options?.method === "PATCH") {
        return response({ message: "Return approved." });
      }

      return response({ returns: [sampleReturn] });
    });

    render(<AdminReturnsPage />);

    await screen.findByText("Laptop");

    fireEvent.click(
      screen.getByRole("button", { name: "Approve", exact: true }),
    );

    await waitFor(() => {
      expect(mocks.fetch).toHaveBeenCalledWith(
        "/api/admin/returns/return-1",
        expect.objectContaining({
          method: "PATCH",
          body: JSON.stringify({
            action: "APPROVE",
            reviewNote: "Reviewed",
          }),
        }),
      );
    });

    expect(window.alert).toHaveBeenCalledWith("Return approved.");
  });

  it("does not perform an action when confirmation is cancelled", async () => {
    vi.mocked(window.confirm).mockReturnValue(false);

    render(<AdminReturnsPage />);

    await screen.findByText("Laptop");

    fireEvent.click(
      screen.getByRole("button", { name: "Approve", exact: true }),
    );

    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("initiates a refund for a received return", async () => {
    const receivedReturn = {
      ...sampleReturn,
      status: "RECEIVED",
    };

    mocks.fetch.mockImplementation(async (_url, options) => {
      if (options?.method === "POST") {
        return response({ message: "Refund initiated." });
      }

      return response({ returns: [receivedReturn] });
    });

    render(<AdminReturnsPage />);

    await screen.findByText("Laptop");

    fireEvent.click(
      screen.getByRole("button", { name: /initiate refund/i }),
    );

    await waitFor(() => {
      expect(mocks.fetch).toHaveBeenCalledWith(
        "/api/admin/returns/return-1/refund",
        expect.objectContaining({
          method: "POST",
        }),
      );
    });
  });

  it("displays refund operation details", async () => {
    const refundReturn = {
      ...sampleReturn,
      status: "RECEIVED",
      refundOperation: {
        id: "refund-1",
        status: "PROCESSING",
        amount: 500,
      },
    };

    mocks.fetch.mockResolvedValue(
      response({ returns: [refundReturn] }),
    );

    render(<AdminReturnsPage />);

    expect(await screen.findByText("PROCESSING")).toBeTruthy();
    expect(screen.getByText("Refund operation")).toBeTruthy();

    expect(
      screen.getAllByText("GH₵ 500.00").length,
    ).toBe(2);
  });

  it("reconciles a refund with Paystack", async () => {
    const refundReturn = {
      ...sampleReturn,
      status: "RECEIVED",
      refundOperation: {
        id: "refund-1",
        status: "REQUIRES_RECONCILIATION",
        amount: 500,
      },
    };

    mocks.fetch.mockImplementation(async (_url, options) => {
      if (options?.method === "POST") {
        return response({ message: "Refund reconciled." });
      }

      return response({ returns: [refundReturn] });
    });

    render(<AdminReturnsPage />);

    await screen.findByText("REQUIRES RECONCILIATION");

    fireEvent.click(
      screen.getByRole("button", { name: /reconcile refund/i }),
    );

    await waitFor(() => {
      expect(mocks.fetch).toHaveBeenCalledWith(
        "/api/admin/refunds/refund-1/reconcile",
        expect.objectContaining({
          method: "POST",
        }),
      );
    });
  });

  it("does not offer another refund for an existing failed refund", async () => {
    const refundReturn = {
      ...sampleReturn,
      status: "RECEIVED",
      refundOperation: {
        id: "refund-1",
        status: "FAILED",
        amount: 500,
      },
    };

    mocks.fetch.mockResolvedValue(
      response({ returns: [refundReturn] }),
    );

    render(<AdminReturnsPage />);

    expect(
      await screen.findByText(
        /Refund failed\. Manual review is required/,
      ),
    ).toBeTruthy();

    expect(
      screen.queryByRole("button", { name: /initiate refund/i }),
    ).toBeNull();

    expect(
      screen.queryByRole("button", { name: /reconcile refund/i }),
    ).toBeNull();
  });

  it("handles failed return retrieval", async () => {
    mocks.fetch.mockResolvedValue(
      response(
        { error: "Unable to retrieve returns." },
        false,
      ),
    );

    render(<AdminReturnsPage />);

    await waitFor(() => {
      expect(window.alert).toHaveBeenCalledWith(
        "Unable to retrieve returns.",
      );
    });
  });
});