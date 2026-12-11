 import { db } from "@/lib/db";
import { Prisma } from "@prisma/client";

const PAYSTACK_API = "https://api.paystack.co";

interface PaystackVerificationResponse {
  status: boolean;
  message: string;
  data?: {
    reference: string;
    amount: number;
    currency: string;
    status: string;
    transfer_code?: string;
    reason?: string | null;
  };
}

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

export async function verifyStoreSettlementTransfer(
  settlementId: string,
) {
  const settlement = await db.storeSettlement.findUnique({
    where: { id: settlementId },
  });

  if (!settlement) {
    throw new Error("Settlement not found.");
  }

  if (
    settlement.status !== "PROCESSING" &&
    settlement.status !== "REQUIRES_RECONCILIATION"
  ) {
    throw new Error(
      `Cannot verify settlement in status ${settlement.status}.`,
    );
  }

  const reference = settlement.transferReference;

  if (!reference) {
    throw new Error("Settlement has no transfer reference.");
  }

  const expectedAmount = toPesewas(settlement.netAmount);

  const response = await fetch(
    `${PAYSTACK_API}/transfer/verify/${encodeURIComponent(reference)}`,
    {
      method: "GET",
      headers: {
        Authorization: `Bearer ${getPaystackKey()}`,
        "Content-Type": "application/json",
      },
      signal: AbortSignal.timeout(20000),
    },
  );

  let result: PaystackVerificationResponse;

  try {
    result = (await response.json()) as PaystackVerificationResponse;
  } catch {
    throw new Error("Unable to interpret Paystack verification response.");
  }

  if (!response.ok || !result.status || !result.data) {
    throw new Error(
      result.message || "Paystack transfer verification failed.",
    );
  }

  const transfer = result.data;

  if (
    transfer.reference !== reference ||
    transfer.amount !== expectedAmount ||
    transfer.currency !== "GHS"
  ) {
    await db.$transaction(async (tx) => {
      await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: {
            in: ["PROCESSING", "REQUIRES_RECONCILIATION"],
          },
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason:
            "Verified Paystack transfer details do not match the settlement.",
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description:
            "Paystack verification returned mismatched transfer details.",
          metadata: {
            reference,
            returnedReference: transfer.reference,
            expectedAmount,
            returnedAmount: transfer.amount,
            returnedCurrency: transfer.currency,
          },
        },
      });
    });

    throw new Error(
      "Transfer details mismatch. Manual reconciliation is required.",
    );
  }

  const providerStatus = transfer.status.toLowerCase();

  // A pending transfer is not a completed transfer.
  if (
    providerStatus === "pending" ||
    providerStatus === "otp" ||
    providerStatus === "queued"
  ) {
    await db.settlementEvent.create({
      data: {
        settlementId: settlement.id,
        eventType: "RECONCILIATION_REQUIRED",
        description:
          "Paystack verification confirms the transfer is still pending.",
        metadata: {
          reference,
          providerStatus,
          transferCode: transfer.transfer_code ?? null,
        },
      },
    });

    return {
      success: true,
      settlementId,
      reference,
      status: "PROCESSING",
      providerStatus,
      message: "Transfer is still being processed by Paystack.",
    };
  }

  let newStatus:
    | "SUCCESSFUL"
    | "FAILED"
    | "REVERSED";

  let eventType:
    | "TRANSFER_SUCCESS"
    | "TRANSFER_FAILED"
    | "TRANSFER_REVERSED";

  if (providerStatus === "success") {
    newStatus = "SUCCESSFUL";
    eventType = "TRANSFER_SUCCESS";
  } else if (
    providerStatus === "failed" ||
    providerStatus === "rejected"
  ) {
    newStatus = "FAILED";
    eventType = "TRANSFER_FAILED";
  } else if (providerStatus === "reversed") {
    newStatus = "REVERSED";
    eventType = "TRANSFER_REVERSED";
  } else {
    await db.$transaction(async (tx) => {
      await tx.storeSettlement.updateMany({
        where: {
          id: settlement.id,
          status: {
            in: ["PROCESSING", "REQUIRES_RECONCILIATION"],
          },
        },
        data: {
          status: "REQUIRES_RECONCILIATION",
          failureReason:
            `Unrecognized Paystack transfer status: ${providerStatus}`,
        },
      });

      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description:
            "Paystack returned an unrecognized transfer status.",
          metadata: {
            reference,
            providerStatus,
          },
        },
      });
    });

    return {
      success: false,
      settlementId,
      reference,
      status: "REQUIRES_RECONCILIATION",
      providerStatus,
      message: "Manual reconciliation is required.",
    };
  }

  await db.$transaction(async (tx) => {
    const updated = await tx.storeSettlement.updateMany({
      where: {
        id: settlement.id,
        status: {
          in: ["PROCESSING", "REQUIRES_RECONCILIATION"],
        },
        transferReference: reference,
      },
      data: {
        status: newStatus,
        providerTransferCode:
          transfer.transfer_code ?? undefined,
        completedAt:
          newStatus === "SUCCESSFUL" ? new Date() : undefined,
        failureReason:
          newStatus === "SUCCESSFUL"
            ? null
            : transfer.reason ||
              `Paystack transfer status: ${providerStatus}`,
      },
    });

    if (updated.count !== 1) {
      throw new Error(
        "Settlement changed during verification. Refresh and reconcile its current status.",
      );
    }

    await tx.settlementEvent.create({
      data: {
        settlementId: settlement.id,
        eventType,
        description:
          `Transfer status verified directly with Paystack: ${providerStatus}.`,
        metadata: {
          reference,
          providerStatus,
          transferCode: transfer.transfer_code ?? null,
          amount: transfer.amount,
          currency: transfer.currency,
          reason: transfer.reason ?? null,
        },
      },
    });

    if (newStatus === "REVERSED") {
      await tx.settlementEvent.create({
        data: {
          settlementId: settlement.id,
          eventType: "RECONCILIATION_REQUIRED",
          description:
            "Transfer was reversed. Store balance recovery and reconciliation are required.",
          metadata: {
            reference,
          },
        },
      });
    }
  });

  return {
    success: true,
    settlementId,
    reference,
    status: newStatus,
    providerStatus,
    message: "Transfer status successfully verified.",
  };
}