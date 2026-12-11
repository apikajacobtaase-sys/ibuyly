 import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

type ConfirmPaymentInput = {
  reference: string;
  verifiedVia: "verify" | "webhook" | "cron";
  paystackResponse: Prisma.InputJsonValue;
};

type CurrentItem = {
  id: string;
  storeId: string;
  sellerId: string;
  grossCents: number;
  discountCents: number;
  netCents: number;
  commissionCents: number;
};

type StoreTotal = {
  storeId: string;
  sellerId: string;
  commissionRate: number;
  items: CurrentItem[];
  grossCents: number;
  discountCents: number;
  netCents: number;
  commissionCents: number;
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

function toMoney(cents: number): number {
  if (!Number.isSafeInteger(cents)) {
    throw new Error("Invalid monetary allocation.");
  }

  return cents / 100;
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
    totalCents > denominator ||
    items.some(
      (item) =>
        !Number.isSafeInteger(item.amountCents) || item.amountCents < 0
    )
  ) {
    throw new Error("Invalid proportional allocation.");
  }

  const shares = items.map((item) => {
    const numerator = BigInt(totalCents) * BigInt(item.amountCents);

    return {
      id: item.id,
      amount: Number(numerator / BigInt(denominator)),
      remainder: numerator % BigInt(denominator),
    };
  });

  const allocated = shares.reduce((sum, share) => sum + share.amount, 0);
  const remaining = totalCents - allocated;

  shares.sort((a, b) => {
    if (a.remainder > b.remainder) return -1;
    if (a.remainder < b.remainder) return 1;
    return a.id.localeCompare(b.id);
  });

  shares.forEach((share, index) => {
    allocations.set(share.id, share.amount + (index < remaining ? 1 : 0));
  });

  return allocations;
}

function validateCommissionRate(rate: number, label: string): void {
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    throw new Error(`Invalid commission rate for ${label}.`);
  }
}

export async function confirmSuccessfulPayment({
  reference,
  verifiedVia,
  paystackResponse,
}: ConfirmPaymentInput): Promise<{ claimed: boolean; orderId: string }> {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { paymentReference: reference },
      include: {
        payment: true,
        discountCode: true,
        items: {
          include: {
            offer: {
              include: {
                seller: true,
                store: {
                  include: {
                    settlementAccount: true,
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
                    status: true,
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
      return { claimed: false, orderId: order.id };
    }

    if (order.payment.status !== "PENDING" || order.status !== "PENDING") {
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

    const platformSettings = await tx.platformSettings.findUnique({
      where: { id: "platform" },
      select: { defaultCommissionRate: true },
    });

    if (!platformSettings) {
      throw new Error("Platform commission settings were not found.");
    }

    const defaultCommissionRate =
      platformSettings.defaultCommissionRate.toNumber();

    validateCommissionRate(defaultCommissionRate, "platform default");

    const storeTotals = new Map<string, StoreTotal>();
    const legacyReconciliationItems: LegacyReconciliationItem[] = [];

    let totalDiscountCents = 0;
    let merchandiseNetCents = 0;

    for (const item of order.items) {
      const isLegacyItem =
        item.offerId === null &&
        item.storeId === null &&
        Boolean(item.sellerId) &&
        item.variant.product.sellerId === item.sellerId;

      const offer = item.offer;
      const store = offer?.store;
      const seller = offer?.seller;

      const isCurrentItem =
        Boolean(item.sellerId) &&
        Boolean(item.offerId) &&
        Boolean(offer) &&
        offer?.id === item.offerId &&
        offer?.sellerId === item.sellerId &&
        seller?.id === item.sellerId &&
        offer?.variantId === item.variantId &&
        Boolean(store) &&
        store?.sellerId === item.sellerId &&
        item.storeId === store?.id &&
        // Product and variant eligibility
        item.variant.isActive &&
        item.variant.product.status === "ACTIVE" &&
        item.variant.product.sellerId === item.sellerId &&
        // Offer eligibility
        offer?.status === "ACTIVE" &&
        // Store eligibility
        store?.isActive === true &&
        store?.approvalStatus === "APPROVED" &&
        // Seller eligibility
        seller?.isActive === true &&
        seller?.verificationStatus === "VERIFIED";

      if (!isLegacyItem && !isCurrentItem) {
        throw new Error(
          `Product, variant, offer, store or seller eligibility validation failed for order item ${item.id}.`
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
      merchandiseNetCents += netCents;

      if (!Number.isSafeInteger(merchandiseNetCents)) {
        throw new Error("Invalid aggregated merchandise amount.");
      }

      if (isLegacyItem) {
        legacyReconciliationItems.push({
          itemId: item.id,
          sellerId: item.sellerId,
          grossCents,
          discountCents,
        });

        continue;
      }

      if (!store) {
        throw new Error(`Store attribution missing for item ${item.id}.`);
      }

      const commissionRate =
        store.commissionRateOverride?.toNumber() ??
        defaultCommissionRate;

      validateCommissionRate(commissionRate, `store ${store.id}`);

      let storeTotal = storeTotals.get(store.id);

      if (!storeTotal) {
        storeTotal = {
          storeId: store.id,
          sellerId: item.sellerId,
          commissionRate,
          items: [],
          grossCents: 0,
          discountCents: 0,
          netCents: 0,
          commissionCents: 0,
        };

        storeTotals.set(store.id, storeTotal);
      } else if (
        storeTotal.sellerId !== item.sellerId ||
        storeTotal.commissionRate !== commissionRate
      ) {
        throw new Error(
          `Inconsistent seller or commission configuration for store ${store.id}.`
        );
      }

      storeTotal.grossCents += grossCents;
      storeTotal.discountCents += discountCents;
      storeTotal.netCents += netCents;

      if (
        !Number.isSafeInteger(storeTotal.grossCents) ||
        !Number.isSafeInteger(storeTotal.discountCents) ||
        !Number.isSafeInteger(storeTotal.netCents)
      ) {
        throw new Error(`Invalid aggregated amounts for store ${store.id}.`);
      }

      storeTotal.items.push({
        id: item.id,
        storeId: store.id,
        sellerId: item.sellerId,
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

    for (const storeTotal of storeTotals.values()) {
      const commissionCents = Math.round(
        (storeTotal.netCents * storeTotal.commissionRate) / 100
      );

      if (
        !Number.isSafeInteger(commissionCents) ||
        commissionCents < 0 ||
        commissionCents > storeTotal.netCents
      ) {
        throw new Error(
          `Invalid commission for store ${storeTotal.storeId}.`
        );
      }

      storeTotal.commissionCents = commissionCents;

      const allocations = allocateCents(
        storeTotal.items.map((item) => ({
          id: item.id,
          amountCents: item.netCents,
        })),
        commissionCents
      );

      for (const item of storeTotal.items) {
        item.commissionCents = allocations.get(item.id) ?? 0;
      }

      const allocatedCommission = storeTotal.items.reduce(
        (sum, item) => sum + item.commissionCents,
        0
      );

      if (allocatedCommission !== commissionCents) {
        throw new Error(
          `Commission allocation failed for store ${storeTotal.storeId}.`
        );
      }
    }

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
      return { claimed: false, orderId: order.id };
    }

    const orderUpdate = await tx.order.updateMany({
      where: {
        id: order.id,
        status: "PENDING",
      },
      data: { status: "CONFIRMED" },
    });

    if (orderUpdate.count !== 1) {
      throw new Error(`Could not confirm order ${order.id}.`);
    }

    for (const item of order.items) {
      if (!item.flashDealId) continue;

      const dealUpdate = await tx.flashDeal.updateMany({
        where: {
          id: item.flashDealId,
          reservedQuantity: { gte: item.quantity },
        },
        data: {
          reservedQuantity: { decrement: item.quantity },
          soldQuantity: { increment: item.quantity },
        },
      });

      if (dealUpdate.count !== 1) {
        throw new Error(
          `Flash-deal reservation conversion failed for order item ${item.id}.`
        );
      }
    }

    const orderLabel = `Order #${order.id.slice(-8).toUpperCase()}`;

    for (const storeTotal of storeTotals.values()) {
      for (const item of storeTotal.items) {
        await tx.orderItem.update({
          where: { id: item.id },
          data: { commissionAmount: toMoney(item.commissionCents) },
        });
      }
    }

    for (const storeTotal of storeTotals.values()) {
      const account = order.items.find(
        (item) => item.offer?.store?.id === storeTotal.storeId
      )?.offer?.store?.settlementAccount;

      const accountIsTransferReady = Boolean(
        account &&
          account.status === "ACTIVE" &&
          account.verifiedAt &&
          account.paystackRecipientCode
      );

      const settlement = await tx.storeSettlement.create({
        data: {
          storeId: storeTotal.storeId,
          orderId: order.id,
          sellerId: storeTotal.sellerId,
          accountId: accountIsTransferReady ? account!.id : null,
          currency: order.payment.currency,
          grossAmount: toMoney(storeTotal.netCents),
          commissionRate: storeTotal.commissionRate,
          commissionAmount: toMoney(storeTotal.commissionCents),
          netAmount: toMoney(
            storeTotal.netCents - storeTotal.commissionCents
          ),
          status: "PENDING",
          provider: accountIsTransferReady ? account!.provider : null,
          recipientCode: accountIsTransferReady
            ? account!.paystackRecipientCode
            : null,
          recipientName: accountIsTransferReady
            ? account!.accountName
            : null,
          recipientAccountLast4: accountIsTransferReady
            ? account!.accountNumberLast4
            : null,
          idempotencyKey: randomUUID(),
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "CREATED",
          description:
            "Settlement obligation created after payment confirmation.",
          metadata: {
            orderId: order.id,
            storeId: storeTotal.storeId,
            grossAmount: toMoney(storeTotal.netCents),
            commissionRate: storeTotal.commissionRate,
            commissionAmount: toMoney(storeTotal.commissionCents),
            netAmount: toMoney(
              storeTotal.netCents - storeTotal.commissionCents
            ),
            walletReady: accountIsTransferReady,
          },
        },
      });

      await tx.sellerFinancialRecord.create({
        data: {
          sellerId: storeTotal.sellerId,
          storeId: storeTotal.storeId,
          orderId: order.id,
          type: "SALE",
          amount: toMoney(storeTotal.grossCents),
          currency: order.payment.currency,
          description: `${orderLabel} - Gross sale`,
        },
      });

      if (storeTotal.discountCents > 0) {
        await tx.sellerFinancialRecord.create({
          data: {
            sellerId: storeTotal.sellerId,
            storeId: storeTotal.storeId,
            orderId: order.id,
            type: "DISCOUNT",
            amount: -toMoney(storeTotal.discountCents),
            currency: order.payment.currency,
            description: `${orderLabel} - Seller-funded discount`,
          },
        });
      }

      if (storeTotal.commissionCents > 0) {
        await tx.sellerFinancialRecord.create({
          data: {
            sellerId: storeTotal.sellerId,
            storeId: storeTotal.storeId,
            orderId: order.id,
            type: "FEE",
            amount: -toMoney(storeTotal.commissionCents),
            currency: order.payment.currency,
            description: `Platform commission (${storeTotal.commissionRate}%)`,
          },
        });
      }
    }

    return { claimed: true, orderId: order.id };
  });
}