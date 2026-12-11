import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import {
  toCents,
  allocateCents,
  calculateSellerLedger,
  type SellerLedgerOrder,
} from "@/lib/payments/seller-ledger";

const money = (value: number | string) => new Prisma.Decimal(value);

function createOrder(): SellerLedgerOrder {
  return {
    id: "order-123",
    totalAmount: money(190),
    deliveryFee: money(10),
    discountAmount: money(20),
    payment: {
      amount: money(190),
      currency: "GHS",
    },
    discountCode: {
      sellerId: "seller-1",
    },
    items: [
      {
        id: "item-1",
        sellerId: "seller-1",
        storeId: "store-1",
        offerId: "offer-1",
        variantId: "variant-1",
        quantity: 2,
        price: money(100),
        discountAmount: money(20),
        offer: {
          id: "offer-1",
          sellerId: "seller-1",
          variantId: "variant-1",
          store: {
            id: "store-1",
            sellerId: "seller-1",
          },
          seller: {
            id: "seller-1",
            commissionRate: money(10),
          },
        },
      },
    ],
  };
}

describe("Seller ledger calculations", () => {
  it("converts monetary values to cents", () => {
    expect(toCents(money(12.5))).toBe(1250);
  });

  it("rejects monetary values exceeding two decimal places", () => {
    expect(() => toCents(money("12.345"))).toThrow();
  });

  it("allocates commission proportionally without losing cents", () => {
    const allocations = allocateCents(
      [
        { id: "item-1", amountCents: 1000 },
        { id: "item-2", amountCents: 2000 },
      ],
      300,
    );

    expect(allocations.get("item-1")).toBe(100);
    expect(allocations.get("item-2")).toBe(200);
    expect(
      [...allocations.values()].reduce((sum, value) => sum + value, 0),
    ).toBe(300);
  });

  it("calculates seller gross sales, discounts and commission", () => {
    const ledger = calculateSellerLedger(createOrder());
    const seller = ledger.get("seller-1")!;

    expect(seller.grossCents).toBe(20000);
    expect(seller.discountCents).toBe(2000);
    expect(seller.netCents).toBe(18000);
    expect(seller.items[0].commissionCents).toBe(1800);
    expect(seller.items[0].storeId).toBe("store-1");
  });

  it("rejects mismatched discount allocation", () => {
    const order = createOrder();
    order.discountAmount = money(10);

    expect(() => calculateSellerLedger(order)).toThrow(
      /discount allocation does not reconcile/,
    );
  });

  it("rejects mismatched payment totals", () => {
    const order = createOrder();
    order.payment.amount = money(250);

    expect(() => calculateSellerLedger(order)).toThrow(
      /payment amount reconciliation failed/,
    );
  });

  it("rejects invalid seller ownership", () => {
    const order = createOrder();
    order.items[0].offer!.sellerId = "seller-2";

    expect(() => calculateSellerLedger(order)).toThrow(
      /Seller or Store ownership validation failed/,
    );
  });

  it("rejects invalid commission rates", () => {
    const order = createOrder();
    order.items[0].offer!.seller.commissionRate = money(150);

    expect(() => calculateSellerLedger(order)).toThrow(
      /Invalid commission rate/,
    );
  });
});