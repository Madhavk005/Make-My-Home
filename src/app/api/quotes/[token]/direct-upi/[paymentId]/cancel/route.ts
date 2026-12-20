import { NextResponse } from "next/server";
import { DirectUpiError, cancelDirectUpiPayment } from "@/lib/direct-upi";
import { isQuoteToken, isUuid, QuotePaymentError } from "@/lib/quote-payments";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Cancels a pending direct-UPI attempt before a UTR has been submitted. */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ token: string; paymentId: string }> },
) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`quote-direct-upi-cancel:${ip}`, 20, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Please wait a minute." }, { status: 429 });
  }

  const { token, paymentId } = await params;
  if (!isQuoteToken(token) || !isUuid(paymentId)) {
    return NextResponse.json({ error: "Payment not found." }, { status: 404 });
  }

  try {
    const attempt = await cancelDirectUpiPayment({ token, paymentId });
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
    console.error("Direct UPI cancellation failed:", error);
    return NextResponse.json({ error: "Could not cancel this payment attempt." }, { status: 500 });
  }
}
