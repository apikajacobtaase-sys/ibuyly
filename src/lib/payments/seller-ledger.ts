
import { Prisma } from "@prisma/client";

export type SellerItem = {
  id: string;
  storeId: string | null;
  grossCents: number;
  discountCents: number;
  netCents: number;
  commissionCents: number;
};

export type SellerTotal = {
  commissionRate: number;
  items: SellerItem[];
  grossCents: number;
  discountCents: number;
  netCents: number;
};

export type SellerLedgerOrder = {
  id: string;
  totalAmount: Prisma.Decimal;
  deliveryFee: Prisma.Decimal;
  discountAmount: Prisma.Decimal;
  payment: {
    amount: Prisma.Decimal;
    currency: string;
  };
  discountCode: {
    sellerId: string | null;
  } | null;
  items: {
    id: string;
    sellerId: string | null;
    storeId: string | null;
    offerId: string | null;
    variantId: string;
    quantity: number;
    price: Prisma.Decimal;
    discountAmount: Prisma.Decimal;
    offer: {
      id: string;
      sellerId: string;
      variantId: string;
      store: {
        id: string;
        sellerId: string;
      };
      seller: {
        id: string;
        commissionRate: Prisma.Decimal;
      };
    } | null;
  }[];
};

export function toCents(value: Prisma.Decimal): number {
  const amount = value.toNumber();

  if (!Number.isFinite(amount)) {
    throw new Error("Invalid monetary value.");
  }

  const cents = Math.round(amount * 100);

  if (Math.abs(amount * 100 - cents) > 1e-7) {
    throw new Error("Monetary value exceeds two decimal places.");
  }

  return cents;
}

export function allocateCents(
  items: { id: string; amountCents: number }[],
  totalCents: number
): Map<string, number> {
  const allocations = new Map<string, number>();

  if (totalCents === 0 || items.length === 0) {
    return allocations;
  }

  const denominator = items.reduce(
    (sum, item) => sum + item.amountCents,
    0
  );

  if (
    !Number.isSafeInteger(denominator) ||
    denominator <= 0 ||
    totalCents < 0 ||
    totalCents > denominator
  ) {
    throw new Error("Invalid proportional allocation.");
  }

  const shares = items.map((item) => {
    const numerator =
      BigInt(totalCents) * BigInt(item.amountCents);

    return {
      id: item.id,
      amount: Number(numerator / BigInt(denominator)),
      remainder: numerator % BigInt(denominator),
    };
  });

  const allocated = shares.reduce(
    (sum, share) => sum + share.amount,
    0
  );

  const remaining = totalCents - allocated;

  shares.sort((a, b) => {
    if (a.remainder > b.remainder) return -1;
    if (a.remainder < b.remainder) return 1;
    return a.id.localeCompare(b.id);
  });

  shares.forEach((share, index) => {
    allocations.set(
      share.id,
      share.amount + (index < remaining ? 1 : 0)
    );
  });

  return allocations;
}

export function calculateSellerLedger(
  order: SellerLedgerOrder
): Map<string, SellerTotal> {
  if (!order.payment) {
    throw new Error(`Payment missing for order ${order.id}.`);
  }

  if (order.items.length === 0) {
    throw new Error(`Order ${order.id} has no items.`);
  }

  const sellerTotals = new Map<string, SellerTotal>();
  let totalDiscountCents = 0;

  for (const item of order.items) {
    if (
      !item.sellerId ||
      !item.offerId ||
      !item.offer ||
      item.offer.id !== item.offerId ||
      item.offer.sellerId !== item.sellerId ||
      item.offer.seller.id !== item.sellerId ||
      item.offer.variantId !== item.variantId ||
      !item.offer.store ||
      item.offer.store.sellerId !== item.sellerId ||
      (item.storeId !== null &&
        item.storeId !== item.offer.store.id)
    ) {
      throw new Error(
        `Seller or Store ownership validation failed for item ${item.id}.`
      );
    }

    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new Error(`Invalid quantity for item ${item.id}.`);
    }

    const unitPriceCents = toCents(item.price);
    const grossCents = unitPriceCents * item.quantity;
    const discountCents = toCents(item.discountAmount);

    if (
      !Number.isSafeInteger(grossCents) ||
      grossCents <= 0 ||
      discountCents < 0 ||
      discountCents > grossCents
    ) {
      throw new Error(
        `Invalid monetary allocation for item ${item.id}.`
      );
    }

    if (
      discountCents > 0 &&
      (!order.discountCode ||
        order.discountCode.sellerId !== item.sellerId)
    ) {
      throw new Error(
        `Discount ownership validation failed for item ${item.id}.`
      );
    }

    totalDiscountCents += discountCents;

    if (!Number.isSafeInteger(totalDiscountCents)) {
      throw new Error("Invalid aggregated discount amount.");
    }

    const netCents = grossCents - discountCents;
    const commissionRate =
      item.offer.seller.commissionRate.toNumber();

    if (
      !Number.isFinite(commissionRate) ||
      commissionRate < 0 ||
      commissionRate > 100
    ) {
      throw new Error(
        `Invalid commission rate for seller ${item.sellerId}.`
      );
    }

    let seller = sellerTotals.get(item.sellerId);

    if (!seller) {
      seller = {
        commissionRate,
        items: [],
        grossCents: 0,
        discountCents: 0,
        netCents: 0,
      };

      sellerTotals.set(item.sellerId, seller);
    } else if (seller.commissionRate !== commissionRate) {
      throw new Error(
        `Inconsistent commission rate for seller ${item.sellerId}.`
      );
    }

    seller.grossCents += grossCents;
    seller.discountCents += discountCents;
    seller.netCents += netCents;

    seller.items.push({
      id: item.id,
      storeId: item.storeId ?? null,
      grossCents,
      discountCents,
      netCents,
      commissionCents: 0,
    });
  }

  if (totalDiscountCents !== toCents(order.discountAmount)) {
    throw new Error(
      `Order ${order.id} discount allocation does not reconcile.`
    );
  }

  if (totalDiscountCents > 0 && !order.discountCode) {
    throw new Error(
      `Order ${order.id} has a discount without a discount code.`
    );
  }

  const merchandiseNetCents = [...sellerTotals.values()].reduce(
    (sum, seller) => sum + seller.netCents,
    0
  );

  const expectedTotalCents =
    merchandiseNetCents + toCents(order.deliveryFee);

  if (
    expectedTotalCents !== toCents(order.totalAmount) ||
    expectedTotalCents !== toCents(order.payment.amount)
  ) {
    throw new Error(
      `Order ${order.id} payment amount reconciliation failed.`
    );
  }

  for (const [sellerId, seller] of sellerTotals) {
    const commissionCents = Math.round(
      (seller.netCents * seller.commissionRate) / 100
    );

    if (
      !Number.isSafeInteger(commissionCents) ||
      commissionCents < 0 ||
      commissionCents > seller.netCents
    ) {
      throw new Error(
        `Invalid commission for seller ${sellerId}.`
      );
    }

    const allocations = allocateCents(
      seller.items.map((item) => ({
        id: item.id,
        amountCents: item.netCents,
      })),
      commissionCents
    );

    for (const item of seller.items) {
      item.commissionCents = allocations.get(item.id) ?? 0;
    }

    const allocatedCommission = seller.items.reduce(
      (sum, item) => sum + item.commissionCents,
      0
    );

    if (allocatedCommission !== commissionCents) {
      throw new Error(
        `Commission allocation failed for seller ${sellerId}.`
      );
    }
  }

  return sellerTotals;
}