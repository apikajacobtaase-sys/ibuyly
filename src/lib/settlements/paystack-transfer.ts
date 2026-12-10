 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

const PAYSTACK_API = "https://api.paystack.co";
const MAX_TRANSFER_ATTEMPTS = 3;
const RETRY_DELAY_MINUTES = 15;

interface PaystackTransferResponse {
  status: boolean;
  message: string;
  data?: {
    amount: number;
    currency: string;
    reference: string;
    transfer_code?: string;
    status: string;
    recipient: string;
  };
}

interface RecipientSnapshot {
  provider: "MTN" | "TELECEL";
  recipientCode: string;
  recipientName: string;
  recipientAccountLast4: string;
  accountId: string | null;
}

function toPesewas(amount: Prisma.Decimal): number {
  const value = Number(amount.toString());

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error("Invalid settlement amount.");
  }

  const pesewas = Math.round(value * 100);

  if (!Number.isSafeInteger(pesewas) || pesewas <= 0) {
    throw new Error("Settlement amount exceeds supported limits.");
  }

  return pesewas;
}

function getPaystackKey(): string {
  const key = process.env.PAYSTACK_SECRET_KEY;

  if (!key) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured.");
  }

  return key;
}

function isValidProvider(
  provider: string | null,
): provider is "MTN" | "TELECEL" {
  return provider === "MTN" || provider === "TELECEL";
}

function isInsufficientBalance(message: string): boolean {
  return /insufficient balance|balance is not enough|not enough.*balance|insufficient.*funds/i.test(
    message,
  );
}

function getRecipientSnapshot(settlement: {
  provider: string | null;
  recipientCode: string | null;
  recipientName: string | null;
  recipientAccountLast4: string | null;
  accountId: string | null;
  attemptCount: number;
  store: {
    settlementAccount: {
      id: string;
      provider: string;
      status: string;
      verifiedAt: Date | null;
      paystackRecipientCode: string | null;
      accountName: string;
      accountNumberLast4: string;
    } | null;
  };
}): RecipientSnapshot {
  const hasAnySnapshot =
    settlement.recipientCode !== null ||
    settlement.recipientName !== null ||
    settlement.recipientAccountLast4 !== null ||
    settlement.provider !== null;

  if (
    settlement.recipientCode &&
    settlement.recipientName &&
    settlement.recipientAccountLast4 &&
    isValidProvider(settlement.provider)
  ) {
    return {
      provider: settlement.provider,
      recipientCode: settlement.recipientCode,
      recipientName: settlement.recipientName,
      recipientAccountLast4: settlement.recipientAccountLast4,
      accountId: settlement.accountId,
    };
  }

  if (hasAnySnapshot || settlement.attemptCount > 0) {
    throw new Error(
      "Settlement recipient snapshot is incomplete. Reconciliation required.",
    );
  }

  const account = settlement.store.settlementAccount;

  if (
    !account ||
    account.status !== "ACTIVE" ||
    !account.verifiedAt ||
    !account.paystackRecipientCode
  ) {
    throw new Error("Store settlement account is not active.");
  }

  if (!isValidProvider(account.provider)) {
    throw new Error("Unsupported settlement provider.");
  }

  return {
    provider: account.provider,
    recipientCode: account.paystackRecipientCode,
    recipientName: account.accountName,
    recipientAccountLast4: account.accountNumberLast4,
    accountId: account.id,
  };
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
        status: "PROCESSING",
      },
      data: {
        status: "REQUIRES_RECONCILIATION",
        failureReason: description,
      },
    });

    if (updated.count !== 1) {
      return;
    }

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
  });
}

export async function initiateStoreSettlement(
  settlementId: string,
) {
  const settlement = await db.storeSettlement.findUnique({
    where: { id: settlementId },
    include: {
      order: {
        select: {
          status: true,
        },
      },
      store: {
        include: {
          settlementAccount: true,
        },
      },
    },
  });

  if (!settlement) {
    throw new Error("Settlement not found.");
  }

  if (settlement.status !== "PENDING") {
    throw new Error(
      `Settlement cannot be initiated from status ${settlement.status}.`,
    );
  }

  if (settlement.order.status !== "CONFIRMED") {
    throw new Error("The order has not been confirmed.");
  }

  // Enforce the maximum number of transfer attempts.
  if (settlement.attemptCount >= MAX_TRANSFER_ATTEMPTS) {
    throw new Error(
      "Maximum settlement transfer attempts reached.",
    );
  }

  // Initial transfers are allowed immediately.
  // Subsequent attempts require an explicitly scheduled retry.
  if (settlement.attemptCount > 0) {
    if (
      !settlement.nextRetryAt ||
      settlement.nextRetryAt.getTime() > Date.now()
    ) {
      throw new Error("Settlement retry is not yet eligible.");
    }
  }

  // Validate configuration before claiming the settlement.
  // Missing credentials must never turn into an uncertain transfer.
  const paystackKey = getPaystackKey();

  const recipient = getRecipientSnapshot(settlement);
  const amount = toPesewas(settlement.netAmount);
  const reference = settlement.idempotencyKey;

  if (!/^[a-z0-9_-]{16,50}$/.test(reference)) {
    throw new Error("Invalid Paystack transfer reference.");
  }

  // Atomically claim the settlement and create its event.
  const claimed = await db.$transaction(
    async (tx) => {
      const result = await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: "PENDING",
          attemptCount: settlement.attemptCount,
          order: {
            status: "CONFIRMED",
          },
        },
        data: {
          status: "PROCESSING",
          provider: recipient.provider,
          accountId: recipient.accountId,
          recipientCode: recipient.recipientCode,
          recipientName: recipient.recipientName,
          recipientAccountLast4:
            recipient.recipientAccountLast4,
          transferReference: reference,
          attemptCount: {
            increment: 1,
          },
          lastAttemptAt: new Date(),
          nextRetryAt: null,
          failureReason: null,
          initiatedAt: new Date(),
        },
      });

      if (result.count !== 1) {
        return false;
      }

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "TRANSFER_INITIATED",
          description: "Paystack transfer initiation requested.",
          metadata: {
            reference,
            amountPesewas: amount,
            currency: "GHS",
            recipientCode: recipient.recipientCode,
            recipientName: recipient.recipientName,
            provider: recipient.provider,
          },
        },
      });

      return true;
    },
    {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    },
  );

  if (!claimed) {
    throw new Error(
      "Settlement was already claimed or is no longer eligible.",
    );
  }

  let response: Response;

  try {
    response = await fetch(`${PAYSTACK_API}/transfer`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${paystackKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        source: "balance",
        amount,
        currency: "GHS",
        recipient: recipient.recipientCode,
        reference,
        reason: `iBUY store settlement ${settlement.id}`,
      }),
      signal: AbortSignal.timeout(20000),
    });
  } catch (error) {
    await requireReconciliation(
      settlement.id,
      reference,
      "Transfer request outcome uncertain. Reconciliation required.",
      {
        error:
          error instanceof Error
            ? error.message
            : "Network error",
      },
    );

    throw new Error(
      "Transfer outcome is uncertain. Reconciliation is required before retrying.",
    );
  }

  let result: PaystackTransferResponse;

  try {
    result = (await response.json()) as PaystackTransferResponse;
  } catch {
    await requireReconciliation(
      settlement.id,
      reference,
      "Paystack returned an unreadable response. Reconciliation required.",
      {
        httpStatus: response.status,
      },
    );

    throw new Error(
      "Paystack response could not be interpreted. Reconciliation required.",
    );
  }

  if (!response.ok) {
    const message = result.message || "Paystack request failed.";

    if (isInsufficientBalance(message)) {
      const retryAt = new Date(
        Date.now() + RETRY_DELAY_MINUTES * 60 * 1000,
      );

      // Do not schedule an automatic fourth attempt.
      if (settlement.attemptCount + 1 >= MAX_TRANSFER_ATTEMPTS) {
        await db.$transaction(async (tx) => {
          const updated = await tx.storeSettlement.updateMany({
            where: {
              id: settlement.id,
              status: "PROCESSING",
            },
            data: {
              status: "REQUIRES_RECONCILIATION",
              nextRetryAt: null,
              failureReason:
                "Maximum transfer attempts reached after insufficient Paystack balance.",
            },
          });

          if (updated.count !== 1) {
            return;
          }

          await tx.settlementEvent.create({
            data: {
              settlementId: settlement.id,
              eventType: "RECONCILIATION_REQUIRED",
              description:
                "Maximum transfer attempts reached. Manual review required.",
              metadata: {
                reference,
                message,
                attempts: settlement.attemptCount + 1,
                automaticRetryStopped: true,
              },
            },
          });
        });

        throw new Error(
          "Maximum transfer attempts reached. Manual review required.",
        );
      }

      const scheduled = await db.$transaction(async (tx) => {
        const updated = await tx.storeSettlement.updateMany({
          where: {
            id: settlement.id,
            status: "PROCESSING",
          },
          data: {
            status: "PENDING",
            failureReason: message,
            nextRetryAt: retryAt,
          },
        });

        if (updated.count !== 1) {
          return false;
        }

        await tx.settlementEvent.create({
          data: {
            settlementId: settlement.id,
            eventType: "RETRY_SCHEDULED",
            description:
              "Insufficient Paystack balance. Settlement retry scheduled.",
            metadata: {
              reference,
              retryAt: retryAt.toISOString(),
              message,
            },
          },
        });

        return true;
      });

      if (!scheduled) {
        throw new Error(
          "Settlement state changed before retry could be scheduled.",
        );
      }

      throw new Error(
        "Insufficient Paystack balance. Settlement retry scheduled.",
      );
    }

    await requireReconciliation(
      settlement.id,
      reference,
      "Paystack returned an unsuccessful HTTP response. Reconciliation required.",
      {
        httpStatus: response.status,
        message,
      },
    );

    throw new Error(
      "Paystack transfer outcome requires reconciliation.",
    );
  }

  // A successful HTTP response alone does not prove that Paystack
  // accepted the transfer. An ambiguous API response needs review.
  if (!result.status || !result.data) {
    await requireReconciliation(
      settlement.id,
      reference,
      "Paystack returned an ambiguous transfer response. Reconciliation required.",
      {
        httpStatus: response.status,
        message: result.message,
      },
    );

    throw new Error(
      "Paystack transfer response is ambiguous. Reconciliation required.",
    );
  }

  // Validate the exact transfer acknowledged by Paystack.
  if (
    result.data.reference !== reference ||
    result.data.amount !== amount ||
    result.data.currency !== "GHS" ||
    result.data.recipient !== recipient.recipientCode
  ) {
    await requireReconciliation(
      settlement.id,
      reference,
      "Paystack response does not match the submitted transfer.",
      {
        returnedReference: result.data.reference ?? null,
        returnedAmount: result.data.amount ?? null,
        returnedCurrency: result.data.currency ?? null,
        returnedRecipient: result.data.recipient ?? null,
      },
    );

    throw new Error(
      "Paystack response mismatch. Reconciliation required.",
    );
  }

  // The webhook or verification service determines the final status.
  await db.$transaction(async (tx) => {
    const updated = await tx.storeSettlement.updateMany({
      where: {
        id: settlement.id,
        status: "PROCESSING",
      },
      data: {
        providerTransferCode:
          result.data!.transfer_code ?? null,
      },
    });

    await tx.settlementEvent.create({
      data: {
        settlementId: settlement.id,
        eventType: "TRANSFER_INITIATED",
        description:
          updated.count === 1
            ? "Paystack acknowledged the transfer request."
            : "Paystack acknowledgement received after settlement state changed.",
        metadata: {
          reference,
          transferCode: result.data!.transfer_code ?? null,
          providerStatus: result.data!.status,
          settlementStateUpdated: updated.count === 1,
        },
      },
    });
  });

  return {
    success: true,
    settlementId: settlement.id,
    reference,
    transferCode: result.data.transfer_code ?? null,
    providerStatus: result.data.status,
    message: result.message,
  };
}