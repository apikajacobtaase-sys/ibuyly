import { decryptSettlementAccount } from "@/lib/settlements/encryption";

const PAYSTACK_API = "https://api.paystack.co";

interface PaystackRecipientResponse {
  status: boolean;
  message: string;
  data?: {
    recipient_code: string;
    active: boolean;
    name: string;
    type: string;
    currency: string;
  };
}

export async function createSettlementRecipient(input: {
  provider: "MTN" | "TELECEL";
  accountName: string;
  encryptedAccountNumber: string;
}) {
  const secretKey = process.env.PAYSTACK_SECRET_KEY;

  if (!secretKey) {
    throw new Error("PAYSTACK_SECRET_KEY is not configured.");
  }

  const internationalNumber = decryptSettlementAccount(
    input.encryptedAccountNumber,
  );

  if (!/^233\d{9}$/.test(internationalNumber)) {
    throw new Error("Invalid encrypted Ghanaian wallet number.");
  }

  const accountNumber = `0${internationalNumber.slice(3)}`;

  const bankCode = input.provider === "MTN" ? "MTN" : "VOD";

  const response = await fetch(
    `${PAYSTACK_API}/transferrecipient`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secretKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        type: "mobile_money",
        name: input.accountName,
        account_number: accountNumber,
        bank_code: bankCode,
        currency: "GHS",
        description: "iBUY store settlement account",
      }),
      signal: AbortSignal.timeout(20000),
    },
  );

  const result =
    (await response.json()) as PaystackRecipientResponse;

  if (!response.ok || !result.status || !result.data?.recipient_code) {
    throw new Error(
      result.message || "Paystack recipient creation failed.",
    );
  }

  return {
    recipientCode: result.data.recipient_code,
    recipientName: result.data.name,
    active: result.data.active,
  };
}