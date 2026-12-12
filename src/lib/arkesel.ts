 const ARKESEL_API_URL = "https://sms.arkesel.com/api/v2/sms/send";

interface ArkeselMessage {
  id?: string;
  recipient?: string;
}

interface ArkeselResponse {
  status?: string;
  message?: string;
  data?: ArkeselMessage | ArkeselMessage[];
}

interface SendSmsResult {
  success: boolean;
  messageId?: string;
  error?: string;
  callbackConfigured?: boolean;
}

export async function sendArkeselSms(
  phone: string,
  message: string
): Promise<SendSmsResult> {
  const apiKey = process.env.ARKESEL_API_KEY;
  const sender = process.env.ARKESEL_SENDER_ID;
  const sandbox = process.env.ARKESEL_SANDBOX === "true";
  const callbackUrl = process.env.ARKESEL_SMS_CALLBACK_URL;

  if (!apiKey || !sender) {
    return {
      success: false,
      error: "Arkesel configuration is incomplete.",
    };
  }

  if (!phone.trim() || !message.trim()) {
    return {
      success: false,
      error: "Phone number and message are required.",
    };
  }

  if (process.env.NODE_ENV === "production" && sandbox) {
    return {
      success: false,
      error: "Arkesel sandbox mode cannot be used in production.",
    };
  }

  if (callbackUrl) {
    try {
      const parsedUrl = new URL(callbackUrl);

      if (parsedUrl.protocol !== "https:") {
        throw new Error("HTTPS required");
      }
    } catch {
      return {
        success: false,
        error: "Arkesel callback URL must be a valid HTTPS URL.",
      };
    }
  }

  try {
    const payload: Record<string, unknown> = {
      sender,
      message,
      recipients: [phone],
      sandbox,
    };

    if (callbackUrl) {
      payload.callback_url = callbackUrl;
    }

    const response = await fetch(ARKESEL_API_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15000),
    });

    const result = (await response.json()) as ArkeselResponse;

    if (!response.ok || result.status !== "success") {
      console.error("Arkesel rejected SMS request:", {
        httpStatus: response.status,
        providerMessage: result.message,
      });

      return {
        success: false,
        error: result.message || "Arkesel failed to accept the SMS.",
      };
    }

    const messages = Array.isArray(result.data)
      ? result.data
      : result.data
        ? [result.data]
        : [];

    const sentMessage = messages.find((item) => item.id);

    if (!sentMessage?.id) {
      return {
        success: false,
        error: "Arkesel did not return a message ID.",
      };
    }

    return {
      success: true,
      messageId: sentMessage.id,
      callbackConfigured: Boolean(callbackUrl),
    };
  } catch (error) {
    console.error("Arkesel SMS communication error:", {
      error:
        error instanceof Error ? error.message : "Unknown communication error",
    });

    return {
      success: false,
      error: "Unable to communicate with Arkesel.",
    };
  }
}