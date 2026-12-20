import { NextResponse } from "next/server";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  isQuoteToken,
  loadQuoteByToken,
  syncOpenPayment,
} from "@/lib/quote-payments";
import { isPaymentCheckoutAvailable } from "@/lib/payments/provider";
import { getPublicDirectUpiConfig, isDirectUpiAvailable } from "@/lib/direct-upi";
import { markQuotationViewed } from "@/lib/quotations";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`quote:${ip}`, 60, 60_000)) {
    return NextResponse.json({ error: "Too many requests." }, { status: 429 });
  }

  const { token } = await params;
  if (!isQuoteToken(token)) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }

  const quote = await loadQuoteByToken(token);
  if (!quote) {
    return NextResponse.json({ error: "Quote not found." }, { status: 404 });
  }

  if (quote.quotation && quote.quotation.status === "sent") {
    await markQuotationViewed(quote.id);
  }

  const payment =
    quote.payment && quote.payment.status !== "paid"
      ? await syncOpenPayment(quote).catch(() => quote.payment)
      : quote.payment;

  const publicUpiConfig = getPublicDirectUpiConfig();
  const paymentSummary = payment
    ? {
        id: payment.id,
        provider: payment.provider,
        providerPaymentId: payment.providerPaymentId,
        amount: payment.amount,
        amountPaise: payment.amountPaise,
        status: payment.status,
        logicalState: payment.logicalState,
        method: payment.method,
        utr: payment.utr,
        checkoutUrl: payment.checkoutUrl,
        scheduleId: payment.scheduleId,
        scheduleLabel: payment.scheduleLabel,
        paymentReference: payment.paymentReference,
        gatewayStatus: payment.gatewayStatus,
        failureReason: payment.failureReason,
        cancelledAt: payment.cancelledAt,
        clarificationRequestedAt: payment.clarificationRequestedAt,
        clarificationNote: payment.clarificationNote,
        utrSubmittedAt: payment.utrSubmittedAt,
        createdAt: payment.createdAt,
        confirmedAt: payment.confirmedAt,
        directUpi: payment.directUpi,
      }
    : null;

  return NextResponse.json({
    reference: quote.reference,
    quoteAmount: quote.quoteAmount,
    quoteReply: quote.quoteReply,
    quoteApprovedAt: quote.quoteApprovedAt,
    status: quote.status,
    checkoutEligible: quote.checkoutEligible,
    checkoutBlockReason: quote.checkoutBlockReason,
    quotation: quote.quotation,
    checkoutAvailable: isPaymentCheckoutAvailable(),
    directUpiAvailable: isDirectUpiAvailable(),
    publicUpiConfig: publicUpiConfig
      ? { vpa: publicUpiConfig.vpa, payeeName: publicUpiConfig.payeeName }
      : null,
    paidAmount: quote.paidPaise / 100,
    outstandingAmount: quote.outstandingPaise / 100,
    nextScheduleId: quote.nextSchedule?.id ?? null,
    schedules: quote.schedules.map((schedule) => ({
      id: schedule.id,
      sequence: schedule.sequence,
      label: schedule.label,
      amount: schedule.amount,
      amountPaise: schedule.amountPaise,
      status: schedule.status,
      dueDate: schedule.dueDate,
      enabledAt: schedule.enabledAt,
    })),
    payment: paymentSummary,
  });
}
