import "server-only";
import { shouldRequireEmailVerification } from "./auth-core";

const DEFAULT_FROM = "Make My Home <no-reply@makemyhome.shop>";

export function isEmailDeliveryConfigured(): boolean {
  const from = process.env.EMAIL_FROM?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : DEFAULT_FROM);
  return Boolean(process.env.RESEND_API_KEY?.trim() && from);
}

/**
 * Production always verifies account emails and `check-env` requires Resend.
 * Local development can create an account without Resend when delivery is not
 * configured, so self-service registration works offline.
 */
export function isEmailVerificationRequired(): boolean {
  return shouldRequireEmailVerification({
    isProduction: process.env.NODE_ENV === "production",
    emailDeliveryConfigured: isEmailDeliveryConfigured(),
  });
}

export async function sendTransactionalEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim() ||
    (process.env.NODE_ENV === "production" ? "" : DEFAULT_FROM);
  if (!apiKey || !from) {
    throw new Error("Transactional email is not configured.");
  }

  let response: Response;
  try {
    response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ from, to: [input.to], subject: input.subject, text: input.text }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
  } catch {
    throw new Error("Transactional email delivery failed.");
  }
  if (!response.ok) throw new Error("Transactional email delivery failed.");
}

export async function sendOptionalEmail(input: {
  to: string;
  subject: string;
  text: string;
}): Promise<"sent" | "failed" | "skipped"> {
  if (!isEmailDeliveryConfigured()) return "skipped";
  try {
    await sendTransactionalEmail(input);
    return "sent";
  } catch {
    return "failed";
  }
}