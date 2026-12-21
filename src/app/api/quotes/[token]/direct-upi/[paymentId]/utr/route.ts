import { NextResponse } from "next/server";
import { DirectUpiError, submitDirectUpiReference } from "@/lib/direct-upi";
import { isQuoteToken, isUuid, QuotePaymentError } from "@/lib/quote-payments";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Records the customer's UPI reference (UTR/RRN) after returning from their
 * UPI app. This only moves the attempt to pending verification; it never marks
 * the payment paid and no browser-return/callback can confirm money.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string; paymentId: string }> },
) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`quote-direct-upi-utr:${ip}`, 30, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Please wait a minute." }, { status: 429 });
  }

  const { token, paymentId } = await params;
  if (!isQuoteToken(token) || !isUuid(paymentId)) {
    return NextResponse.json({ error: "Payment not found." }, { status: 404 });
  }

  let body: { utr?: unknown };
  try {
    body = (await request.json()) as { utr?: unknown };
  } catch {
    return NextResponse.json({ error: "Invalid JSON payload." }, { status: 400 });
  }
  if (typeof body.utr !== "string" || !body.utr.trim()) {
    return NextResponse.json({ error: "Enter the UPI reference (UTR) from your UPI app." }, { status: 400 });
  }

  try {
    const attempt = await submitDirectUpiReference({ token, paymentId, utr: body.utr });
    return NextResponse.json({ success: true, directUpi: attempt });
  } catch (error) {
    if (error instanceof DirectUpiError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    if (error instanceof QuotePaymentError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    console.error("Direct UPI UTR submission failed:", error);
    return NextResponse.json({ error: "Could not save the UPI reference. Please try again." }, { status: 500 });
  }
}
