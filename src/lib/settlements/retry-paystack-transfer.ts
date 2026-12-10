 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

const PAYSTACK_API = "https://api.paystack.co";
const MAX_ATTEMPTS = 3;

interface PaystackResponse {
  status: boolean;
  message: string;
  data?: {
    reference: string;
    amount: number;
    currency: string;
    status: string;
    transfer_code?: string;
  };
}

type ProviderStatus =
  | "success"
  | "failed"
  | "pending"
  | "otp"
  | "received"
  | "reversed"
  | "blocked"
  | "abandoned"
  | "rejected";

function getPaystackKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;

  if (!key) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured.");
  }

  return key;
}

function toPesewas(amount: Prisma.Decimal): number {
  const value = Number(amount.toString());

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Invalid settlement amount.");
  }

  const pesewas = Math.round(value * 100);

  if (!Number.isSafeInteger(pesewas)) {
    throw new Error("Invalid settlement amount.");
  }

  return pesewas;
}

async function verifyOriginalTransfer(reference: string) {
  const response = await fetch(
    `${PAYSTACK_API}/transfer/verify/${encodeURIComponent(reference)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${getPaystackKey()}`,
        Accept: "application/json",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(20000),
    },
  );

  const result = (await response.json()) as PaystackResponse;

  if (!response.ok || !result.status || !result.data) {
    throw new Error(
      result.message || "Unable to verify original transfer.",
    );
  }

  return result.data;
}

async function requireReconciliation(
  settlementId: string,
  reference: string,
  description: string,
  metadata: Record<string, unknown> = {},
) {
  await db.$transaction(async (tx) => {
    const updated = await tx.storeSettlement.updateMany({
      where: {
        id: settlementId,
        status: "FAILED",
      },
      data: {
        status: "REQUIRES_RECONCILIATION",
        failureReason: description,
      },
    });

    if (updated.count === 1) {
      await tx.settlementEvent.create({
        data: {
          settlementId,
          eventType: "RECONCILIATION_REQUIRED",
          description,
          metadata: {
            reference,
            ...metadata,
          },
        },
      });
    }
  });
}

async function synchronizeProviderStatus(
  settlementId: string,
  reference: string,
  providerStatus: string,
  transferCode?: string,
) {
  const status = providerStatus.toLowerCase() as ProviderStatus;

  const commonData = {
    providerTransferCode: transferCode,
  };

  switch (status) {
    case "success": {
      await db.$transaction(async (tx) => {
        const updated = await tx.storeSettlement.updateMany({
          where: {
            id: settlementId,
            status: {
              in: ["FAILED", "PROCESSING", "REQUIRES_RECONCILIATION"],
            },
          },
          data: {
            ...commonData,
            status: "SUCCESSFUL",
            completedAt: new Date(),
            failureReason: null,
            nextRetryAt: null,
          },
        });

        if (updated.count === 1) {
          await tx.settlementEvent.create({
            data: {
              settlementId,
              eventType: "TRANSFER_SUCCESS",
              description:
                "Paystack confirms the original transfer succeeded.",
              metadata: {
                reference,
                providerStatus: status,
              },
            },
          });
        }
      });

      return {
        success: true,
        retried: false,
        status: "SUCCESSFUL",
        providerStatus: status,
        message: "The original transfer was already successful.",
      };
    }

    case "pending":
    case "otp":
    case "received": {
      await db.$transaction(async (tx) => {
        const updated = await tx.storeSettlement.updateMany({
          where: {
            id: settlementId,
            status: {
              in: ["FAILED", "PROCESSING", "REQUIRES_RECONCILIATION"],
            },
          },
          data: {
            ...commonData,
            status: "PROCESSING",
            failureReason: null,
            nextRetryAt: null,
          },
        });

        if (updated.count === 1) {
          await tx.settlementEvent.create({
            data: {
              settlementId,
              eventType: "TRANSFER_INITIATED",
              description:
                "Paystack reports that the original transfer is still processing.",
              metadata: {
                reference,
                providerStatus: status,
              },
            },
          });
        }
      });

      return {
        success: true,
        retried: false,
        status: "PROCESSING",
        providerStatus: status,
        message: "The original transfer is still processing.",
      };
    }

    case "reversed": {
      await db.$transaction(async (tx) => {
        const updated = await tx.storeSettlement.updateMany({
          where: {
            id: settlementId,
            status: {
              in: ["FAILED", "PROCESSING", "REQUIRES_RECONCILIATION"],
            },
          },
          data: {
            ...commonData,
            status: "REVERSED",
            failureReason: "Original transfer was reversed.",
            nextRetryAt: null,
          },
        });

        if (updated.count === 1) {
          await tx.settlementEvent.create({
            data: {
              settlementId,
              eventType: "TRANSFER_REVERSED",
              description: "Paystack confirms the transfer was reversed.",
              metadata: {
                reference,
                providerStatus: status,
              },
            },
          });

          await tx.settlementEvent.create({
            data: {
              settlementId,
              eventType: "RECONCILIATION_REQUIRED",
              description:
                "Reversed transfer requires financial reconciliation before another payout.",
              metadata: {
                reference,
                providerStatus: status,
              },
            },
          });
        }
      });

      return {
        success: false,
        retried: false,
        status: "REVERSED",
        providerStatus: status,
        message: "Transfer reversed. Reconciliation is required.",
      };
    }

    case "blocked":
    case "abandoned":
    case "rejected": {
      await requireReconciliation(
        settlementId,
        reference,
        `Paystack reports transfer status: ${status}.`,
        { providerStatus: status },
      );

      return {
        success: false,
        retried: false,
        status: "REQUIRES_RECONCILIATION",
        providerStatus: status,
        message: `Transfer status ${status} requires manual investigation.`,
      };
    }

    case "failed":
      return null;

    default: {
      await requireReconciliation(
        settlementId,
        reference,
        "Paystack returned an unrecognized transfer status.",
        { providerStatus },
      );

      return {
        success: false,
        retried: false,
        status: "REQUIRES_RECONCILIATION",
        providerStatus,
        message: "Unknown provider status. Manual reconciliation required.",
      };
    }
  }
}

export async function retryStoreSettlementTransfer(
  settlementId: string,
  adminId: string,
) {
  const settlement = await db.storeSettlement.findUnique({
    where: { id: settlementId },
  });

  if (!settlement) {
    throw new Error("Settlement not found.");
  }

  if (settlement.status !== "FAILED") {
    throw new Error(
      `Only FAILED settlements can be retried. Current status: ${settlement.status}.`,
    );
  }

  if (settlement.attemptCount >= MAX_ATTEMPTS) {
    throw new Error("Maximum transfer attempts reached.");
  }

  if (
    settlement.nextRetryAt &&
    settlement.nextRetryAt.getTime() > Date.now()
  ) {
    throw new Error(
      `Retry is not available until ${settlement.nextRetryAt.toISOString()}.`,
    );
  }

  const reference = settlement.transferReference;

  if (!reference || reference !== settlement.idempotencyKey) {
    throw new Error("Original transfer reference is missing or inconsistent.");
  }

  const recipientCode = settlement.recipientCode;

  if (!recipientCode) {
    throw new Error("Original recipient snapshot is missing.");
  }

  const amount = toPesewas(settlement.netAmount);

  // Verify the original transfer before retrying.
  let previousTransfer;

  try {
    previousTransfer = await verifyOriginalTransfer(reference);
  } catch (error) {
    await requireReconciliation(
      settlement.id,
      reference,
      "Unable to establish the original transfer outcome.",
      {
        error:
          error instanceof Error
            ? error.message
            : "Unknown verification error",
      },
    );

    throw new Error(
      "Original transfer outcome is uncertain. Reconciliation required.",
    );
  }

  if (
    previousTransfer.reference !== reference ||
    previousTransfer.amount !== amount ||
    previousTransfer.currency !== "GHS"
  ) {
    await requireReconciliation(
      settlement.id,
      reference,
      "Original transfer details do not match the settlement.",
      {
        returnedReference: previousTransfer.reference,
        returnedAmount: previousTransfer.amount,
        returnedCurrency: previousTransfer.currency,
      },
    );

    throw new Error("Transfer mismatch. Reconciliation required.");
  }

  const synchronized = await synchronizeProviderStatus(
    settlement.id,
    reference,
    previousTransfer.status,
    previousTransfer.transfer_code,
  );

  if (synchronized) {
    return {
      ...synchronized,
      settlementId: settlement.id,
      reference,
      attemptCount: settlement.attemptCount,
    };
  }

  // Only a confirmed provider failure reaches this point.
 const claimed = await db.$transaction(async (tx) => {
  const updated = await tx.storeSettlement.updateMany({
    where: {
      id: settlement.id,
      status: "FAILED",
      attemptCount: settlement.attemptCount,
      transferReference: reference,
    },
    data: {
      status: "PROCESSING",
      attemptCount: {
        increment: 1,
      },
      lastAttemptAt: new Date(),
      nextRetryAt: null,
      failureReason: null,
    },
  });

  if (updated.count !== 1) {
    throw new Error(
      "Settlement changed or another retry is already in progress.",
    );
  }

  await tx.settlementEvent.create({
    data: {
      settlementId: settlement.id,
      eventType: "TRANSFER_INITIATED",
      description: "Admin-authorized retry of a verified failed transfer.",
      metadata: {
        reference,
        previousProviderStatus: "failed",
        attemptNumber: settlement.attemptCount + 1,
        adminId,
        amountPesewas: amount,
      },
    },
  });

  return updated;
});
  if (claimed.count !== 1) {
    throw new Error(
      "Settlement changed or another retry is already in progress.",
    );
  }

  await db.settlementEvent.create({
    data: {
      settlementId: settlement.id,
      eventType: "TRANSFER_INITIATED",
      description: "Admin-authorized retry of a verified failed transfer.",
      metadata: {
        reference,
        previousProviderStatus: "failed",
        attemptNumber: settlement.attemptCount + 1,
        adminId,
        amountPesewas: amount,
      },
    },
  });

  let response: Response;

  try {
    response = await fetch(`${PAYSTACK_API}/transfer`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${getPaystackKey()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source: "balance",
        amount,
        currency: "GHS",
        recipient: recipientCode,
        reference,
        reason: `iBUY settlement retry ${settlement.id}`,
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    await db.$transaction(async (tx) => {
      await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: "PROCESSING",
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason:
            "Retry request outcome uncertain. Verify with Paystack.",
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description: "Retry request outcome is uncertain.",
          metadata: {
            reference,
            error:
              error instanceof Error
                ? error.message
                : "Network error",
          },
        },
      });
    });

    throw new Error("Retry outcome uncertain. Reconciliation required.");
  }

  let result: PaystackResponse;

  try {
    result = (await response.json()) as PaystackResponse;
  } catch {
    await db.$transaction(async (tx) => {
      await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: "PROCESSING",
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason: "Unreadable Paystack retry response.",
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description: "Paystack retry response could not be interpreted.",
          metadata: {
            reference,
            httpStatus: response.status,
          },
        },
      });
    });

    throw new Error("Retry response requires reconciliation.");
  }

  // Never assume an HTTP/API error means no transfer was created.
  if (!response.ok || !result.status || !result.data) {
    await db.$transaction(async (tx) => {
      await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: "PROCESSING",
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason:
            result.message || "Paystack retry outcome is uncertain.",
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description: "Paystack did not confirm the retry request.",
          metadata: {
            reference,
            message: result.message,
            httpStatus: response.status,
          },
        },
      });
    });

    throw new Error(
      result.message || "Paystack retry requires reconciliation.",
    );
  }

  if (
    result.data.reference !== reference ||
    result.data.amount !== amount ||
    result.data.currency !== "GHS"
  ) {
    await db.$transaction(async (tx) => {
      await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: "PROCESSING",
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason: "Paystack retry response mismatch.",
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description: "Paystack retry response details mismatch.",
          metadata: {
            reference,
            returnedReference: result.data?.reference ?? null,
            returnedAmount: result.data?.amount ?? null,
            returnedCurrency: result.data?.currency ?? null,
          },
        },
      });
    });

    throw new Error("Retry response mismatch. Reconciliation required.");
  }

  const providerStatus = result.data.status.toLowerCase();

  // Synchronize the database with the actual provider response.
  const retryStatus = await synchronizeRetryResponse(
    settlement.id,
    reference,
    providerStatus,
    result.data.transfer_code,
  );

  await db.auditLog.create({
    data: {
      userId: adminId,
      action: "STORE_SETTLEMENT_RETRIED",
      resourceType: "StoreSettlement",
      resourceId: settlement.id,
      metadata: {
        reference,
        attemptNumber: settlement.attemptCount + 1,
        providerStatus,
        resultingStatus: retryStatus.status,
      },
    },
  });

  return {
    success: retryStatus.success,
    retried: true,
    settlementId: settlement.id,
    reference,
    attemptCount: settlement.attemptCount + 1,
    providerStatus,
    status: retryStatus.status,
    message: retryStatus.message,
  };
}

async function synchronizeRetryResponse(
  settlementId: string,
  reference: string,
  providerStatus: string,
  transferCode?: string,
) {
  const status = providerStatus.toLowerCase();

  const common = {
    providerTransferCode: transferCode,
  };

  let nextStatus:
    | "PROCESSING"
    | "SUCCESSFUL"
    | "FAILED"
    | "REVERSED"
    | "REQUIRES_RECONCILIATION";

  let eventType:
    | "TRANSFER_INITIATED"
    | "TRANSFER_SUCCESS"
    | "TRANSFER_FAILED"
    | "TRANSFER_REVERSED"
    | "RECONCILIATION_REQUIRED";

  let description: string;
  let completedAt: Date | null = null;
  let failureReason: string | null = null;

  switch (status) {
    case "success":
      nextStatus = "SUCCESSFUL";
      eventType = "TRANSFER_SUCCESS";
      description = "Paystack confirms the retry succeeded.";
      completedAt = new Date();
      break;

    case "failed":
      nextStatus = "FAILED";
      eventType = "TRANSFER_FAILED";
      description = "Paystack confirms the retry failed.";
      failureReason = "Paystack confirmed transfer failure.";
      break;

    case "pending":
    case "otp":
    case "received":
      nextStatus = "PROCESSING";
      eventType = "TRANSFER_INITIATED";
      description = "Paystack is processing the retry.";
      break;

    case "reversed":
      nextStatus = "REVERSED";
      eventType = "TRANSFER_REVERSED";
      description = "Paystack reversed the retry.";
      failureReason = "Transfer reversed; reconciliation required.";
      break;

    case "blocked":
    case "abandoned":
    case "rejected":
    default:
      nextStatus = "REQUIRES_RECONCILIATION";
      eventType = "RECONCILIATION_REQUIRED";
      description = `Retry returned provider status: ${status}.`;
      failureReason = description;
      break;
  }

  await db.$transaction(async (tx) => {
    const updated = await tx.storeSettlement.updateMany({
      where: {
        id: settlementId,
        status: "PROCESSING",
      },
      data: {
        ...common,
        status: nextStatus,
        completedAt,
        failureReason,
        nextRetryAt: null,
      },
    });

    if (updated.count !== 1) {
      throw new Error(
        "Settlement status changed during retry. Verify the provider state.",
      );
    }

    await tx.settlementEvent.create({
      data: {
        settlementId,
        eventType,
        description,
        metadata: {
          reference,
          providerStatus: status,
          transferCode: transferCode ?? null,
        },
      },
    });

    if (nextStatus === "REVERSED") {
      await tx.settlementEvent.create({
        data: {
          settlementId,
          eventType: "RECONCILIATION_REQUIRED",
          description:
            "Reversed retry requires financial reconciliation.",
          metadata: { reference, providerStatus: status },
        },
      });
    }
  });

  return {
    success: nextStatus === "SUCCESSFUL" || nextStatus === "PROCESSING",
    status: nextStatus,
    message: description,
  };
}