const BMS_API_URL = "https://api.mnotify.com/api/sms/quick";

interface BmsResponse {
  status?: string;
  code?: string;
  message?: string;
  summary?: {
    _id?: string;
    total_sent?: number;
    total_rejected?: number;
    international_dropped?: number;
    credit_used?: number;
    credit_left?: number;
  };
}

interface SendSmsResult {
  success: boolean;
  messageId?: string;
  error?: string;
}

export async function sendBmsOtpSms(
  phone: string,
  message: string,
): Promise<SendSmsResult> {
  const apiKey = process.env.BMS_API_KEY;
  const sender = process.env.BMS_SENDER_ID;

  if (!apiKey || !sender) {
    return {
      success: false,
      error: "BMS configuration is incomplete.",
    };
  }

  if (!phone.trim() || !message.trim()) {
    return {
      success: false,
      error: "Phone number and message are required.",
    };
  }

  if (!/^233[235]\d{8}$/.test(phone)) {
    return {
      success: false,
      error: "Invalid Ghanaian phone number.",
    };
  }

  try {
    const url = new URL(BMS_API_URL);
    url.searchParams.set("key", apiKey);

    const response = await fetch(url.toString(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        recipient: [phone],
        sender,
        message,
        is_schedule: false,
        schedule_date: "",
        sms_type: "otp",
      }),
      signal: AbortSignal.timeout(15000),
    });

    let result: BmsResponse;

    try {
      result = (await response.json()) as BmsResponse;
    } catch {
      console.error("BMS returned an invalid JSON response:", {
        httpStatus: response.status,
      });

      return {
        success: false,
        error: "BMS returned an invalid response.",
      };
    }

    const summary = result.summary;
    const totalSent = summary?.total_sent ?? 0;
    const totalRejected = summary?.total_rejected ?? 0;
    const messageId = summary?._id;

    if (
      !response.ok ||
      result.status !== "success" ||
      !messageId ||
      totalSent < 1 ||
      totalRejected > 0
    ) {
      console.error("BMS rejected or failed to submit SMS:", {
        httpStatus: response.status,
        providerCode: result.code,
        providerMessage: result.message,
        totalSent,
        totalRejected,
        internationalDropped: summary?.international_dropped,
      });

      return {
        success: false,
        error: result.message || "BMS failed to accept the SMS.",
      };
    }

    console.info("BMS OTP SMS accepted:", {
      messageId,
      totalSent,
      totalRejected,
    });

    return {
      success: true,
      messageId,
    };
  } catch (error) {
    console.error("BMS SMS communication error:", {
      error:
        error instanceof Error
          ? error.message
          : "Unknown communication error",
    });

    return {
      success: false,
      error: "Unable to communicate with BMS.",
    };
  }
}