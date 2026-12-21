import { NextResponse } from "next/server";
import { startDirectUpiPayment, DirectUpiError, generateUpiQrDataUrl } from "@/lib/direct-upi";
import { isQuoteToken, isUuid, loadQuoteByToken, QuotePaymentError } from "@/lib/quote-payments";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Starts (or resumes) a direct SBI UPI Intent payment attempt for an approved
 * quotation milestone. The amount and unique transaction reference are derived
 * server-side from the persisted milestone; the request body may only select
 * which milestone is being paid.
 */
export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`quote-direct-upi:${ip}`, 10, 60_000)) {
    return NextResponse.json(
      { error: "Too many payment attempts. Please wait a minute." },
      { status: 429 },
    );
  }

  const { token } = await params;
  if (!isQuoteToken(token)) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }

  let body: { scheduleId?: unknown } = {};
  try {
    body = (await request.json()) as { scheduleId?: unknown };
  } catch {
    body = {};
  }
  if (body.scheduleId !== undefined && typeof body.scheduleId !== "string") {
    return NextResponse.json({ error: "Invalid payment milestone." }, { status: 400 });
  }
  if (typeof body.scheduleId === "string" && !isUuid(body.scheduleId)) {
    return NextResponse.json({ error: "Invalid payment milestone." }, { status: 400 });
  }

  const quote = await loadQuoteByToken(token);
  if (!quote) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }

  try {
    const attempt = await startDirectUpiPayment({
      quote,
      scheduleId: typeof body.scheduleId === "string" ? body.scheduleId : null,
    });
    let qrDataUrl: string | null = null;
    if (attempt.upiUri) {
      qrDataUrl = await generateUpiQrDataUrl(attempt.upiUri).catch((error) => {
        console.error("Direct UPI QR generation failed:", error);
        return null;
      });
    }
    return NextResponse.json(
      { success: true, directUpi: { ...attempt, qrDataUrl } },
      { status: 201 },
    );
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
    console.error("Direct UPI payment start failed:", error);
    return NextResponse.json(
      { error: "Could not start the UPI payment. Please try again." },
      { status: 500 },
    );
  }
}
