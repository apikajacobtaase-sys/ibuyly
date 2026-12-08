  import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { authOptions } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  generateOtp,
  hashOtp,
  verifyOtpHash,
  OTP_EXPIRY_MINUTES,
  OTP_MAX_ATTEMPTS,
  OTP_MAX_RESENDS,
} from "@/lib/cod/otp";
import { sendArkeselSms } from "@/lib/arkesel";
import { calculateSellerLedger } from "@/lib/payments/seller-ledger";

type RouteContext = {
  params: Promise<{ id: string }>;
};

function errorResponse(message: string, status: number) {
  return NextResponse.json(
    { success: false, message },
    { status }
  );
}

const RECOVERABLE_INVALIDATION_REASONS = [
  "SMS_FAILED",
  "EXPIRED",
];

/**
 * POST
 * Resend the customer's COD delivery verification OTP.
 *
 * Allows recovery from SMS_FAILED and EXPIRED OTPs.
 * Verified and MAX_ATTEMPTS OTPs cannot be reused.
 */
export async function POST(
  _request: Request,
  { params }: RouteContext
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return errorResponse("Authentication required.", 401);
    }

    const { id: orderId } = await params;
    const userId = session.user.id;

    const otpCode = generateOtp();
    const codeHash = hashOtp(otpCode);

    const otp = await db.$transaction(
      async (tx) => {
        const order = await tx.order.findFirst({
          where: {
            id: orderId,
            userId,
          },
          include: {
            payment: true,
            shipment: true,
            codDeliveryOtp: true,
          },
        });

        if (!order) {
          throw new Error("ORDER_NOT_FOUND");
        }

        const deliveryPhone = order.deliveryPhone?.trim();

        if (!deliveryPhone) {
          throw new Error("DELIVERY_PHONE_MISSING");
        }

        if (
          order.payment?.provider !== "CASH_ON_DELIVERY" ||
          order.payment.status !== "PENDING"
        ) {
          throw new Error("COD_NOT_ELIGIBLE");
        }

        if (order.shipment?.status !== "OUT_FOR_DELIVERY") {
          throw new Error("NOT_OUT_FOR_DELIVERY");
        }

        const existingOtp = order.codDeliveryOtp;

        if (!existingOtp || existingOtp.verifiedAt) {
          throw new Error("OTP_NOT_AVAILABLE");
        }

        if (
          existingOtp.invalidatedAt &&
          !RECOVERABLE_INVALIDATION_REASONS.includes(
            existingOtp.invalidationReason ?? ""
          )
        ) {
          throw new Error("OTP_NOT_AVAILABLE");
        }

        if (existingOtp.resendCount >= OTP_MAX_RESENDS) {
          throw new Error("RESEND_LIMIT_REACHED");
        }

        const updated = await tx.codDeliveryOtp.updateMany({
          where: {
            id: existingOtp.id,
            verifiedAt: null,
            resendCount: {
              lt: OTP_MAX_RESENDS,
            },
            OR: [
              {
                invalidatedAt: null,
              },
              {
                invalidatedAt: {
                  not: null,
                },
                invalidationReason: {
                  in: RECOVERABLE_INVALIDATION_REASONS,
                },
              },
            ],
          },
          data: {
            codeHash,
            phone: deliveryPhone,
            expiresAt: new Date(
              Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
            ),
            attempts: 0,
            resendCount: {
              increment: 1,
            },
            providerMessageId: null,
            invalidatedAt: null,
            invalidationReason: null,
          },
        });

        if (updated.count !== 1) {
          throw new Error("OTP_UPDATE_CONFLICT");
        }

        return {
          id: existingOtp.id,
          phone: deliveryPhone,
        };
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    // Send the OTP outside the database transaction.
    let smsResult;

    try {
      smsResult = await sendArkeselSms(
        otp.phone,
        `Your iBUY delivery verification code is ${otpCode}. It expires in ${OTP_EXPIRY_MINUTES} minutes. Do not share this code with anyone.`
      );
    } catch (smsError) {
      console.error(
        "COD OTP SMS provider exception:",
        smsError
      );

      await db.codDeliveryOtp.updateMany({
        where: {
          id: otp.id,
          codeHash,
          verifiedAt: null,
          invalidatedAt: null,
        },
        data: {
          invalidatedAt: new Date(),
          invalidationReason: "SMS_FAILED",
        },
      });

      return errorResponse(
        "Unable to send the OTP. Please try again.",
        502
      );
    }

    if (!smsResult.success || !smsResult.messageId) {
      await db.codDeliveryOtp.updateMany({
        where: {
          id: otp.id,
          codeHash,
          verifiedAt: null,
          invalidatedAt: null,
        },
        data: {
          invalidatedAt: new Date(),
          invalidationReason: "SMS_FAILED",
        },
      });

      return errorResponse(
        "Unable to send the OTP. Please try again.",
        502
      );
    }

    // Save the provider ID only if this exact OTP is still active.
    const providerUpdate = await db.codDeliveryOtp.updateMany({
      where: {
        id: otp.id,
        codeHash,
        verifiedAt: null,
        invalidatedAt: null,
      },
      data: {
        providerMessageId: smsResult.messageId,
      },
    });

    if (providerUpdate.count !== 1) {
      return errorResponse(
        "The verification request is no longer active. Request another code.",
        409
      );
    }

    return NextResponse.json({
      success: true,
      message: "A new delivery verification code has been sent.",
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";

    const errors: Record<
      string,
      { message: string; status: number }
    > = {
      ORDER_NOT_FOUND: {
        message: "Order not found.",
        status: 404,
      },
      DELIVERY_PHONE_MISSING: {
        message: "A valid delivery phone number is required.",
        status: 400,
      },
      COD_NOT_ELIGIBLE: {
        message: "This order is not eligible for COD verification.",
        status: 409,
      },
      NOT_OUT_FOR_DELIVERY: {
        message: "This order is not out for delivery.",
        status: 409,
      },
      OTP_NOT_AVAILABLE: {
        message: "No active verification request is available.",
        status: 409,
      },
      RESEND_LIMIT_REACHED: {
        message: "You have reached the OTP resend limit.",
        status: 429,
      },
      OTP_UPDATE_CONFLICT: {
        message: "The OTP changed. Please try again.",
        status: 409,
      },
    };

    if (errors[code]) {
      return errorResponse(
        errors[code].message,
        errors[code].status
      );
    }

    console.error("COD OTP resend error:", error);

    return errorResponse(
      "Failed to resend the delivery OTP.",
      500
    );
  }
}

/**
 * PATCH
 * Verify the customer's COD OTP and confirm delivery.
 *
 * Payment confirmation, seller accounting, shipment updates,
 * order updates, and OTP verification happen atomically.
 */
export async function PATCH(
  request: Request,
  { params }: RouteContext
) {
  try {
    const session = await getServerSession(authOptions);

    if (!session?.user?.id) {
      return errorResponse("Authentication required.", 401);
    }

    const { id: orderId } = await params;
    const userId = session.user.id;

    let body: unknown;

    try {
      body = await request.json();
    } catch {
      return errorResponse("Invalid request body.", 400);
    }

    const otpCode =
      typeof body === "object" &&
      body !== null &&
      "code" in body &&
      typeof body.code === "string"
        ? body.code.trim()
        : "";

    if (!/^\d{6}$/.test(otpCode)) {
      return errorResponse(
        "Enter a valid six-digit verification code.",
        400
      );
    }

    const order = await db.order.findFirst({
      where: {
        id: orderId,
        userId,
      },
      include: {
        payment: true,
        shipment: true,
        codDeliveryOtp: true,
      },
    });

    if (!order) {
      return errorResponse("Order not found.", 404);
    }

    if (
      order.payment?.provider !== "CASH_ON_DELIVERY" ||
      order.payment.status !== "PENDING"
    ) {
      return errorResponse(
        "This order is not eligible for COD verification.",
        409
      );
    }

    if (order.shipment?.status !== "OUT_FOR_DELIVERY") {
      return errorResponse(
        "This order is not out for delivery.",
        409
      );
    }

    const existingOtp = order.codDeliveryOtp;

    if (
      !existingOtp ||
      existingOtp.verifiedAt ||
      existingOtp.invalidatedAt
    ) {
      return errorResponse(
        "No active delivery verification request exists.",
        409
      );
    }

    const now = new Date();

    // Expired OTPs are invalidated with a recoverable reason.
    if (existingOtp.expiresAt <= now) {
      await db.codDeliveryOtp.updateMany({
        where: {
          id: existingOtp.id,
          codeHash: existingOtp.codeHash,
          verifiedAt: null,
          invalidatedAt: null,
          expiresAt: {
            lte: now,
          },
        },
        data: {
          invalidatedAt: now,
          invalidationReason: "EXPIRED",
        },
      });

      return errorResponse(
        "The verification code has expired. Request a new code.",
        410
      );
    }

    // Enforce and record the maximum attempt limit.
    if (existingOtp.attempts >= existingOtp.maxAttempts) {
      await db.codDeliveryOtp.updateMany({
        where: {
          id: existingOtp.id,
          codeHash: existingOtp.codeHash,
          verifiedAt: null,
          invalidatedAt: null,
          attempts: {
            gte: existingOtp.maxAttempts,
          },
        },
        data: {
          invalidatedAt: now,
          invalidationReason: "MAX_ATTEMPTS",
        },
      });

      return errorResponse(
        "You have exceeded the verification attempt limit.",
        429
      );
    }

    // Incorrect OTP: increment attempts using an atomic conditional update.
    if (!verifyOtpHash(otpCode, existingOtp.codeHash)) {
      const attemptResult = await db.$transaction(
        async (tx) => {
          const updated = await tx.codDeliveryOtp.updateMany({
            where: {
              id: existingOtp.id,
              codeHash: existingOtp.codeHash,
              verifiedAt: null,
              invalidatedAt: null,
              expiresAt: {
                gt: now,
              },
              AND: [
                {
                  attempts: existingOtp.attempts,
                },
                {
                  attempts: {
                    lt: existingOtp.maxAttempts,
                  },
                },
              ],
            },
            data: {
              attempts: {
                increment: 1,
              },
            },
          });

          if (updated.count !== 1) {
            throw new Error("OTP_ATTEMPT_CONFLICT");
          }

          const newAttemptCount = existingOtp.attempts + 1;

          if (newAttemptCount >= existingOtp.maxAttempts) {
            const invalidated = await tx.codDeliveryOtp.updateMany({
              where: {
                id: existingOtp.id,
                codeHash: existingOtp.codeHash,
                verifiedAt: null,
                invalidatedAt: null,
                attempts: newAttemptCount,
              },
              data: {
                invalidatedAt: now,
                invalidationReason: "MAX_ATTEMPTS",
              },
            });

            if (invalidated.count !== 1) {
              throw new Error("OTP_ATTEMPT_CONFLICT");
            }
          }

          return newAttemptCount;
        },
        {
          isolationLevel:
            Prisma.TransactionIsolationLevel.Serializable,
        }
      );

      if (attemptResult >= existingOtp.maxAttempts) {
        return errorResponse(
          "Maximum verification attempts reached. Request a new code if permitted.",
          429
        );
      }

      return errorResponse(
        `Incorrect verification code. ${existingOtp.maxAttempts - attemptResult} attempts remaining.`,
        400
      );
    }

    // Correct OTP: confirm payment, account for sellers,
    // and complete delivery atomically.
    const result = await db.$transaction(
      async (tx) => {
        const currentOrder = await tx.order.findFirst({
          where: {
            id: orderId,
            userId,
          },
          include: {
            payment: true,
            shipment: true,
            codDeliveryOtp: true,
            discountCode: {
              select: {
                sellerId: true,
              },
            },
            items: {
              include: {
                offer: {
                  include: {
                    seller: {
                      select: {
                        id: true,
                        commissionRate: true,
                      },
                    },
                    store: {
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

        if (!currentOrder) {
          throw new Error("ORDER_NOT_FOUND");
        }

        const currentOtp = currentOrder.codDeliveryOtp;
        const verificationTime = new Date();

        if (
          !currentOtp ||
          currentOtp.id !== existingOtp.id ||
          currentOtp.verifiedAt ||
          currentOtp.invalidatedAt ||
          currentOtp.expiresAt <= verificationTime ||
          currentOtp.attempts >= currentOtp.maxAttempts ||
          currentOtp.codeHash !== existingOtp.codeHash
        ) {
          throw new Error("OTP_INVALID_OR_EXPIRED");
        }

        if (
          currentOrder.payment?.provider !== "CASH_ON_DELIVERY" ||
          currentOrder.payment.status !== "PENDING"
        ) {
          throw new Error("PAYMENT_ALREADY_PROCESSED");
        }

        if (currentOrder.shipment?.status !== "OUT_FOR_DELIVERY") {
          throw new Error("SHIPMENT_NOT_ELIGIBLE");
        }

        // Claim the OTP exactly once.
        const otpClaim = await tx.codDeliveryOtp.updateMany({
          where: {
            id: currentOtp.id,
            codeHash: currentOtp.codeHash,
            verifiedAt: null,
            invalidatedAt: null,
            expiresAt: {
              gt: verificationTime,
            },
            attempts: {
              lt: currentOtp.maxAttempts,
            },
          },
          data: {
            verifiedAt: verificationTime,
          },
        });

        if (otpClaim.count !== 1) {
          throw new Error("OTP_CLAIM_FAILED");
        }

        // Claim the pending COD payment exactly once.
        const paymentClaim = await tx.payment.updateMany({
          where: {
            id: currentOrder.payment.id,
            orderId,
            provider: "CASH_ON_DELIVERY",
            status: "PENDING",
          },
          data: {
            status: "SUCCESSFUL",
            providerTransactionId: null,
            metadata: {
              method: "COD_OTP",
              verifiedAt: verificationTime.toISOString(),
              verifiedByUserId: userId,
            },
          },
        });

        if (paymentClaim.count !== 1) {
          throw new Error("PAYMENT_CLAIM_FAILED");
        }

        const deliveredAt = verificationTime;

        // Calculate and validate seller accounting.
        const sellerTotals = calculateSellerLedger({
          id: currentOrder.id,
          totalAmount: currentOrder.totalAmount,
          deliveryFee: currentOrder.deliveryFee,
          discountAmount: currentOrder.discountAmount,
          payment: currentOrder.payment,
          discountCode: currentOrder.discountCode,
          items: currentOrder.items.map((item) => ({
            id: item.id,
            sellerId: item.sellerId,
            storeId: item.storeId ?? null,
            offerId: item.offerId,
            variantId: item.variantId,
            quantity: item.quantity,
            price: item.price,
            discountAmount: item.discountAmount,
            offer: item.offer
              ? {
                  id: item.offer.id,
                  sellerId: item.offer.sellerId,
                  variantId: item.offer.variantId,
                  store: {
                    id: item.offer.store.id,
                    sellerId: item.offer.store.sellerId,
                  },
                  seller: {
                    id: item.offer.seller.id,
                    commissionRate: item.offer.seller.commissionRate,
                  },
                }
              : null,
          })),
        });

        // Save item-level commission amount and rate snapshots.
        for (const seller of sellerTotals.values()) {
          for (const item of seller.items) {
            await tx.orderItem.update({
              where: {
                id: item.id,
              },
              data: {
                commissionAmount: item.commissionCents / 100,
                commissionRateSnapshot: seller.commissionRate,
              },
            });
          }
        }

        // Create Store-attributed financial records.
        // Each record retains sellerId so seller-wide reporting
        // continues to aggregate across all of the seller's Stores.
        for (const [sellerId, seller] of sellerTotals) {
          const orderLabel = `Order #${currentOrder.id
            .slice(-8)
            .toUpperCase()}`;

          const storeGroups = new Map<
            string | null,
            typeof seller.items
          >();

          for (const item of seller.items) {
            const storeId = item.storeId ?? null;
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
                orderId: currentOrder.id,
                type: "SALE",
                amount: grossCents / 100,
                currency: currentOrder.payment.currency,
                description: `${orderLabel} - Gross sale`,
              },
            });

            if (discountCents > 0) {
              await tx.sellerFinancialRecord.create({
                data: {
                  sellerId,
                  storeId,
                  orderId: currentOrder.id,
                  type: "DISCOUNT",
                  amount: -discountCents / 100,
                  currency: currentOrder.payment.currency,
                  description: `${orderLabel} - Seller-funded discount`,
                },
              });
            }

            if (commissionCents > 0) {
              await tx.sellerFinancialRecord.create({
                data: {
                  sellerId,
                  storeId,
                  orderId: currentOrder.id,
                  type: "FEE",
                  amount: -commissionCents / 100,
                  currency: currentOrder.payment.currency,
                  description: `Platform commission (${seller.commissionRate}%)`,
                },
              });
            }
          }
        }

        // Convert reserved flash-deal quantities into completed sales.
        for (const item of currentOrder.items) {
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
              `Flash-deal conversion failed for order item ${item.id}.`
            );
          }
        }

        // Complete shipment.
        const shipmentUpdate = await tx.shipment.updateMany({
          where: {
            orderId,
            status: "OUT_FOR_DELIVERY",
          },
          data: {
            status: "DELIVERED",
            actualDelivery: deliveredAt,
          },
        });

        if (shipmentUpdate.count !== 1) {
          throw new Error("SHIPMENT_UPDATE_FAILED");
        }

        // Complete the order.
        const orderUpdate = await tx.order.updateMany({
          where: {
            id: orderId,
            userId,
            status: {
              not: "DELIVERED",
            },
          },
          data: {
            status: "DELIVERED",
          },
        });

        if (orderUpdate.count !== 1) {
          throw new Error("ORDER_UPDATE_FAILED");
        }

        // Mark all order items delivered.
        await tx.orderItem.updateMany({
          where: {
            orderId,
          },
          data: {
            status: "DELIVERED",
            deliveredAt,
          },
        });

        // Complete active delivery assignments.
        await tx.deliveryAssignment.updateMany({
          where: {
            orderId,
            status: "ACTIVE",
          },
          data: {
            status: "COMPLETED",
            completedAt: deliveredAt,
            endedAt: deliveredAt,
          },
        });

        // Record the delivery confirmation.
        await tx.auditLog.create({
          data: {
            userId,
            action: "COD_DELIVERY_CONFIRMED",
            resourceType: "ORDER",
            resourceId: orderId,
            metadata: {
              paymentId: currentOrder.payment.id,
              shipmentId: currentOrder.shipment?.id ?? null,
              verificationMethod: "COD_OTP",
              verifiedAt: deliveredAt.toISOString(),
            },
          },
        });

        return {
          orderId,
          deliveredAt,
        };
      },
      {
        isolationLevel:
          Prisma.TransactionIsolationLevel.Serializable,
      }
    );

    return NextResponse.json({
      success: true,
      message: "Delivery successfully verified and confirmed.",
      data: {
        orderId: result.orderId,
        status: "DELIVERED",
        deliveredAt: result.deliveredAt,
      },
    });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";

    const errors: Record<
      string,
      { message: string; status: number }
    > = {
      ORDER_NOT_FOUND: {
        message: "Order not found.",
        status: 404,
      },
      OTP_INVALID_OR_EXPIRED: {
        message: "The verification code is invalid, expired, or already used.",
        status: 409,
      },
      PAYMENT_ALREADY_PROCESSED: {
        message: "This payment has already been processed.",
        status: 409,
      },
      SHIPMENT_NOT_ELIGIBLE: {
        message: "This shipment is not eligible for delivery confirmation.",
        status: 409,
      },
      OTP_CLAIM_FAILED: {
        message: "The verification code could not be confirmed. Try again.",
        status: 409,
      },
      PAYMENT_CLAIM_FAILED: {
        message: "The payment could not be confirmed. Try again.",
        status: 409,
      },
      SHIPMENT_UPDATE_FAILED: {
        message: "The shipment status could not be updated.",
        status: 409,
      },
      ORDER_UPDATE_FAILED: {
        message: "The order status could not be updated.",
        status: 409,
      },
      OTP_ATTEMPT_CONFLICT: {
        message: "The verification attempt could not be processed. Try again.",
        status: 409,
      },
    };

    if (errors[code]) {
      return errorResponse(
        errors[code].message,
        errors[code].status
      );
    }

    console.error("COD OTP verification error:", error);

    return errorResponse(
      "Failed to verify the delivery code. No delivery confirmation was completed.",
      500
    );
  }
}