 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

type ConfirmPaymentInput = {
  reference: string;
  verifiedVia: "verify" | "webhook" | "cron";
  paystackResponse: Prisma.InputJsonValue;
};

type SellerItem = {
  id: string;
  storeId: string | null;
  grossCents: number;
  discountCents: number;
  netCents: number;
  commissionCents: number;
};

type SellerTotal = {
  commissionRate: number;
  items: SellerItem[];
  grossCents: number;
  discountCents: number;
  netCents: number;
};

type LegacyReconciliationItem = {
  itemId: string;
  sellerId: string;
  grossCents: number;
  discountCents: number;
};

function toCents(value: Prisma.Decimal): number {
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

function allocateCents(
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

export async function confirmSuccessfulPayment({
  reference,
  verifiedVia,
  paystackResponse,
}: ConfirmPaymentInput): Promise<{ claimed: boolean; orderId: string }> {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: {
        paymentReference: reference,
      },
      include: {
        payment: true,
        discountCode: true,
        items: {
          include: {
            offer: {
              include: {
                seller: true,
                store: {
                  select: {
                    id: true,
                    sellerId: true,
                  },
                },
              },
            },
            variant: {
              include: {
                product: {
                  select: {
                    id: true,
                    sellerId: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!order || !order.payment) {
      throw new Error(`Order or payment not found for ${reference}.`);
    }

    if (order.payment.status === "SUCCESSFUL") {
      return {
        claimed: false,
        orderId: order.id,
      };
    }

    if (
      order.payment.status !== "PENDING" ||
      order.status !== "PENDING"
    ) {
      throw new Error(
        `Order ${order.id} or its payment is no longer pending.`
      );
    }

    if (order.payment.provider !== "PAYSTACK") {
      throw new Error("Payment provider is not Paystack.");
    }

    if (order.items.length === 0) {
      throw new Error(`Order ${order.id} has no items.`);
    }

    const sellerTotals = new Map<string, SellerTotal>();

    const legacyReconciliationItems: LegacyReconciliationItem[] = [];

    let totalDiscountCents = 0;
    let merchandiseNetCents = 0;

    for (const item of order.items) {
      const isLegacyItem =
        item.offerId === null &&
        item.storeId === null &&
        Boolean(item.sellerId) &&
        item.variant.product.sellerId === item.sellerId;

      const isCurrentItem =
        Boolean(item.sellerId) &&
        Boolean(item.offerId) &&
        Boolean(item.offer) &&
        item.offer?.id === item.offerId &&
        item.offer?.sellerId === item.sellerId &&
        item.offer?.seller.id === item.sellerId &&
        item.offer?.variantId === item.variantId &&
        Boolean(item.offer?.store) &&
        item.offer?.store.sellerId === item.sellerId &&
        (
         item.storeId === item.offer?.store.id
        );

      if (!isLegacyItem && !isCurrentItem) {
        throw new Error(
          `Seller ownership validation failed for item ${item.id}.`
        );
      }

      if (!item.sellerId) {
        throw new Error(
          `Seller ownership validation failed for item ${item.id}.`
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
        (
          !order.discountCode ||
          order.discountCode.sellerId !== item.sellerId
        )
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

      merchandiseNetCents += netCents;

      if (!Number.isSafeInteger(merchandiseNetCents)) {
        throw new Error("Invalid aggregated merchandise amount.");
      }

      // Legacy items are confirmed but excluded from commission
      // and seller financial records until historical reconciliation.
      if (isLegacyItem) {
        legacyReconciliationItems.push({
          itemId: item.id,
          sellerId: item.sellerId,
          grossCents,
          discountCents,
        });

        continue;
      }

      if (!item.offer) {
        throw new Error(
          `Seller offer missing for item ${item.id}.`
        );
      }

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

        // The exact Store comes from the validated SellerOffer.
        storeId: item.offer.store.id,

        grossCents,
        discountCents,
        netCents,
        commissionCents: 0,
      });
    }

    // Validate order discount allocation.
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

    // Reconcile all items, including legacy items.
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

    // Calculate commissions only for current Store-attributed items.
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

    // Build payment metadata, including legacy reconciliation details.
    const paymentMetadata: Prisma.InputJsonObject = {
      paystackResponse,
      verifiedAt: new Date().toISOString(),
      verifiedVia,

      ...(legacyReconciliationItems.length > 0
        ? {
            legacyReconciliation: {
              status: "PENDING_RECONCILIATION",
              reason: "HISTORICAL_COMMISSION_RATE_MISSING",
              itemCount: legacyReconciliationItems.length,
              totalGrossAmount:
                legacyReconciliationItems.reduce(
                  (sum, item) => sum + item.grossCents,
                  0
                ) / 100,
              totalDiscountAmount:
                legacyReconciliationItems.reduce(
                  (sum, item) => sum + item.discountCents,
                  0
                ) / 100,
              items: legacyReconciliationItems.map((item) => ({
                itemId: item.itemId,
                sellerId: item.sellerId,
                grossAmount: item.grossCents / 100,
                discountAmount: item.discountCents / 100,
              })),
            },
          }
        : {}),
    };

    // Atomically claim the payment.
    const claim = await tx.payment.updateMany({
      where: {
        orderId: order.id,
        status: "PENDING",
      },
      data: {
        status: "SUCCESSFUL",
        providerTransactionId: reference,
        metadata: paymentMetadata,
      },
    });

    if (claim.count !== 1) {
      return {
        claimed: false,
        orderId: order.id,
      };
    }

    // Confirm the order.
    const orderUpdate = await tx.order.updateMany({
      where: {
        id: order.id,
        status: "PENDING",
      },
      data: {
        status: "CONFIRMED",
      },
    });

    if (orderUpdate.count !== 1) {
      throw new Error(
        `Could not confirm order ${order.id}.`
      );
    }

    // Convert flash-deal reservations into completed sales.
    for (const item of order.items) {
      if (!item.flashDealId) continue;

      const dealUpdate = await tx.flashDeal.updateMany({
        where: {
          id: item.flashDealId,
          reservedQuantity: {
            gte: item.quantity,
          },
        },
        data: {
          reservedQuantity: {
            decrement: item.quantity,
          },
          soldQuantity: {
            increment: item.quantity,
          },
        },
      });

      if (dealUpdate.count !== 1) {
        throw new Error(
          `Flash-deal reservation conversion failed for order item ${item.id}.`
        );
      }
    }

    // Persist item-level commission amounts for current items only.
    for (const seller of sellerTotals.values()) {
      for (const item of seller.items) {
        await tx.orderItem.update({
          where: {
            id: item.id,
          },
          data: {
            commissionAmount: item.commissionCents / 100,
          },
        });
      }
    }

    // Create Store-attributed financial records for current items only.
    for (const [sellerId, seller] of sellerTotals) {
      const orderLabel = `Order #${order.id
        .slice(-8)
        .toUpperCase()}`;

      const storeGroups = new Map<string, SellerItem[]>();

      for (const item of seller.items) {
        const storeId = item.storeId;

        if (!storeId) {
          throw new Error(
            `Store attribution missing for current order item ${item.id}.`
          );
        }

        const group = storeGroups.get(storeId) ?? [];

        group.push(item);
        storeGroups.set(storeId, group);
      }

      for (const [storeId, items] of storeGroups) {
        const grossCents = items.reduce(
          (sum, item) => sum + item.grossCents,
          0
        );

        const discountCents = items.reduce(
          (sum, item) => sum + item.discountCents,
          0
        );

        const commissionCents = items.reduce(
          (sum, item) => sum + item.commissionCents,
          0
        );

        await tx.sellerFinancialRecord.create({
          data: {
            sellerId,
            storeId,
            orderId: order.id,
            type: "SALE",
            amount: grossCents / 100,
            currency: order.payment.currency,
            description: `${orderLabel} - Gross sale`,
          },
        });

        if (discountCents > 0) {
          await tx.sellerFinancialRecord.create({
            data: {
              sellerId,
              storeId,
              orderId: order.id,
              type: "DISCOUNT",
              amount: -discountCents / 100,
              currency: order.payment.currency,
              description: `${orderLabel} - Seller-funded discount`,
            },
          });
        }

        if (commissionCents > 0) {
          await tx.sellerFinancialRecord.create({
            data: {
              sellerId,
              storeId,
              orderId: order.id,
              type: "FEE",
              amount: -commissionCents / 100,
              currency: order.payment.currency,
              description: `Platform commission (${seller.commissionRate}%)`,
            },
          });
        }
      }
    }

    return {
      claimed: true,
      orderId: order.id,
    };
  });
}