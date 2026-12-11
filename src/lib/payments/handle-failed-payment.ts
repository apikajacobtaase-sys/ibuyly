import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

type HandleFailedPaymentInput = {
  orderId: string;
  paystackResponse: Prisma.InputJsonValue;
  failureReason: string;
  verifiedVia: "verify" | "webhook-and-api";
};

export async function handleFailedPayment({
  orderId,
  paystackResponse,
  failureReason,
  verifiedVia,
}: HandleFailedPaymentInput): Promise<{ processed: boolean }> {
  return db.$transaction(async (tx) => {
    const order = await tx.order.findUnique({
      where: { id: orderId },
      include: {
        items: {
          include: {
            offer: {
              include: {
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
                    sellerId: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!order) {
      throw new Error(`Order ${orderId} was not found.`);
    }

    if (order.status !== "PENDING") {
      return { processed: false };
    }

    if (order.items.length === 0) {
      throw new Error(`Order ${orderId} has no items.`);
    }

    const claim = await tx.payment.updateMany({
      where: {
        orderId,
        status: "PENDING",
      },
      data: {
        status: "FAILED",
        metadata: {
          paystackResponse,
          failedAt: new Date().toISOString(),
          failureReason,
          verifiedVia,
        },
      },
    });

    if (claim.count === 0) {
      return { processed: false };
    }

    const orderUpdate = await tx.order.updateMany({
      where: {
        id: orderId,
        status: "PENDING",
      },
      data: {
        status: "CANCELLED",
      },
    });

    if (orderUpdate.count !== 1) {
      throw new Error(
        `Order ${orderId} could not be cancelled after payment failure.`
      );
    }

    for (const item of order.items) {
      if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
        throw new Error(
          `Invalid quantity for order item ${item.id}.`
        );
      }

      // Current checkout: restore SellerOffer inventory.
      if (item.offerId !== null) {
        const offer = item.offer;

        if (
          !offer ||
          offer.id !== item.offerId ||
          !item.sellerId ||
          offer.sellerId !== item.sellerId ||
          !item.storeId ||
          offer.storeId !== item.storeId ||
          offer.store.id !== item.storeId ||
          offer.store.sellerId !== item.sellerId ||
          offer.variantId !== item.variantId
        ) {
          throw new Error(
            `Seller-offer ownership validation failed for order item ${item.id}.`
          );
        }

        const restored = await tx.sellerOffer.updateMany({
          where: {
            id: item.offerId,
            sellerId: item.sellerId,
            storeId: item.storeId,
            variantId: item.variantId,
          },
          data: {
            stockQuantity: {
              increment: item.quantity,
            },
          },
        });

        if (restored.count !== 1) {
          throw new Error(
            `Could not restore seller-offer inventory for order item ${item.id}.`
          );
        }
      } else {
        // Legacy checkout: restore ProductVariant inventory.
        if (
          item.storeId !== null ||
          !item.sellerId ||
          item.variant.product.sellerId !== item.sellerId
        ) {
          throw new Error(
            `Legacy product ownership validation failed for order item ${item.id}.`
          );
        }

        const restored = await tx.productVariant.updateMany({
          where: {
            id: item.variantId,
            product: {
              is: {
                sellerId: item.sellerId,
              },
            },
          },
          data: {
            stockQuantity: {
              increment: item.quantity,
            },
          },
        });

        if (restored.count !== 1) {
          throw new Error(
            `Could not restore legacy product inventory for order item ${item.id}.`
          );
        }
      }

      // Release flash-deal reservations when present.
      if (item.flashDealId) {
        const released = await tx.flashDeal.updateMany({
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
          },
        });

        if (released.count !== 1) {
          throw new Error(
            `Could not release flash-deal reservation for order item ${item.id}.`
          );
        }
      }
    }

    // Release discount usage reservation.
    if (order.discountCodeId) {
      const released = await tx.discountCode.updateMany({
        where: {
          id: order.discountCodeId,
          usedCount: {
            gt: 0,
          },
        },
        data: {
          usedCount: {
            decrement: 1,
          },
        },
      });

      if (released.count !== 1) {
        throw new Error(
          `Could not release discount usage reservation for order ${orderId}.`
        );
      }
    }

    return { processed: true };
  });
}