 const ARKESEL_API_URL = "https://sms.arkesel.com/api/v2/sms/send";

interface ArkeselMessage {
  id?: string;
  recipient?: string;
}

interface ArkeselResponse {
  status: string;
  message?: string;
  data?: ArkeselMessage | ArkeselMessage[];
}

interface SendSmsResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendArkeselSms(
  phone: string,
  message: string
): Promise<SendSmsResult> {
  const apiKey = process.env.ARKESEL_API_KEY;
  const sender = process.env.ARKESEL_SENDER_ID;

  if (!apiKey || !sender) {
    return { success: false, error: "Arkesel configuration is incomplete." };
  }

  if (!phone.trim() || !message.trim()) {
    return { success: false, error: "Phone number and message are required." };
  }

  try {
    const response = await fetch(ARKESEL_API_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        sender,
        message,
        recipients: [phone],
        sandbox: process.env.ARKESEL_SANDBOX === "true",
      }),
      signal: AbortSignal.timeout(15000),
    });

    const result = (await response.json()) as ArkeselResponse;

    if (!response.ok || result.status !== "success") {
      return {
        success: false,
        error: result.message || "Arkesel failed to send the SMS.",
      };
    }

  const sentMessages = Array.isArray(result.data)
  ? result.data
  : result.data
    ? [result.data]
    : [];

const sentMessage = sentMessages.find((item) => item.id);

    if (!sentMessage?.id) {
      return {
        success: false,
        error: "Arkesel did not confirm acceptance of the recipient.",
      };
    }

    return {
      success: true,
      messageId: sentMessage.id,
    };
  } catch (error) {
    console.error("Arkesel SMS error:", error);

    return {
      success: false,
      error: "Unable to communicate with Arkesel.",
    };
  }
}