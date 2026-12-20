import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { FileText, MessageCircle, Phone, ShieldCheck } from "lucide-react";
import { QuotePayment } from "@/components/quote-payment";
import { QuoteReviewActions } from "@/components/quote-review-actions";
import { getSiteSettings } from "@/lib/catalogue";
import { pool } from "@/lib/db";
import { formatINR } from "@/lib/format";
import { getLocale } from "@/lib/locale";
import { isPaymentCheckoutAvailable } from "@/lib/payments/provider";
import {
  generateUpiQrDataUrl,
  getPublicDirectUpiConfig,
  isDirectUpiAvailable,
} from "@/lib/direct-upi";
import { isQuoteToken, loadQuoteByToken, syncOpenPayment } from "@/lib/quote-payments";
import { markQuotationViewed } from "@/lib/quotations";
import { getSettingWhatsAppNumber } from "@/lib/settings";
import { buildWhatsAppUrl } from "@/lib/whatsapp";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Quotation review & checkout",
  robots: { index: false, follow: false },
};

export default async function ApprovedQuotePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;

  if (!isQuoteToken(token)) notFound();

  const [quote, locale, settings] = await Promise.all([
    loadQuoteByToken(token),
    getLocale(),
    getSiteSettings().catch(() => null),
  ]);

  if (!quote) notFound();

  if (quote.quotation && quote.quotation.status === "sent") {
    await markQuotationViewed(quote.id);
  }

  const payment =
    quote.payment && quote.payment.status !== "paid"
      ? await syncOpenPayment(quote).catch(() => quote.payment)
      : quote.payment;

  const invoices = await pool
    .query<{ id: string; invoice_number: string; doc_type: string; paid_paise: string | number }>(
      `SELECT id, invoice_number, doc_type, paid_paise
         FROM invoices
        WHERE enquiry_id = $1
        ORDER BY issued_at DESC`,
      [quote.id],
    )
    .then((r) => r.rows)
    .catch(() => []);

  const directUpiAvailable = isDirectUpiAvailable();
  const publicUpiConfig = getPublicDirectUpiConfig();
  const initialQrDataUrl =
    payment?.directUpi?.upiUri && payment.status === "pending"
      ? await generateUpiQrDataUrl(payment.directUpi.upiUri).catch(() => null)
      : null;

  const hi = locale === "hi";
  const businessName = settings?.businessName?.trim() || "Make My Home";
  const phone = settings?.phone?.trim() || null;
  const phoneHref = phone ? `tel:${phone.replace(/[^\d+]/g, "")}` : null;
  const whatsappNumber = getSettingWhatsAppNumber(settings);
  const whatsappUrl = whatsappNumber
    ? buildWhatsAppUrl(
        whatsappNumber,
        hi
          ? `नमस्ते ${businessName}, मेरे कोटेशन ${quote.reference} के बारे में बात करनी है।`
          : `Hello ${businessName}, I would like to talk about quotation ${quote.reference}.`,
      )
    : null;

  const amount = quote.quoteAmount ?? 0;
  const structured = quote.quotation;
  const ver = structured?.currentVersion ?? null;
  const needsApproval =
    Boolean(structured) &&
    !quote.checkoutEligible &&
    structured?.status !== "rejected" &&
    !structured?.expired;

  return (
    <main className="container section-sm">
      <div className="mx-auto max-w-3xl">
        <p className="type-eyebrow">
          {structured ? `${structured.quotationNumber} · v${ver?.versionNumber ?? 1}` : hi ? "स्वीकृत कोटेशन" : "Quotation"} · {quote.reference}
        </p>
        <h1 className="mt-2 text-2xl font-bold tracking-tight text-ink sm:text-3xl">
          {quote.checkoutEligible
            ? hi
              ? "दुकान ने आपका कोटेशन स्वीकृत किया"
              : "Your quotation is approved"
            : structured?.status === "rejected"
              ? hi
                ? "कोटेशन अस्वीकृत — संशोधन का अनुरोध"
                : "Quotation declined — revision requested"
              : structured?.expired
                ? hi
                  ? "कोटेशन की अवधि समाप्त"
                  : "Quotation expired"
                : hi
                  ? "अपना प्रोजेक्ट कोटेशन देखें"
                  : "Review your project quotation"}
        </h1>

        {quote.quoteReply ? (
          <section className="mt-5 surface p-5">
            <h2 className="text-sm font-bold text-ink">
              {hi ? "दुकान का जवाब" : "Message from Make My Home"}
            </h2>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">
              {quote.quoteReply}
            </p>
          </section>
        ) : null}

        {/* Itemized quotation breakdown (Phase 3) */}
        {ver && ver.items.length > 0 ? (
          <section className="mt-5 surface p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold uppercase tracking-wider text-ink">
                {hi ? "आइटम-वार कोटेशन विवरण" : "Itemized Quotation Breakdown"}
              </h2>
              {structured?.validUntil ? (
                <span className="text-xs font-semibold text-ink-soft">
                  {hi ? "मान्य तक:" : "Valid until:"}{" "}
                  {new Date(structured.validUntil).toLocaleDateString("en-IN", {
                    day: "numeric",
                    month: "short",
                    year: "numeric",
                  })}
                </span>
              ) : null}
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line text-xs uppercase text-ink-soft">
                  <tr>
                    <th className="py-2 pr-3">{hi ? "वस्तु" : "Item"}</th>
                    <th className="py-2 px-2 text-right">{hi ? "मात्रा" : "Qty"}</th>
                    <th className="py-2 px-2 text-right">{hi ? "दर" : "Rate"}</th>
                    <th className="py-2 px-2 text-right">GST</th>
                    <th className="py-2 pl-2 text-right">{hi ? "कुल" : "Total"}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line/60">
                  {ver.items.map((item) => (
                    <tr key={item.id}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold text-ink">{item.description}</p>
                        <p className="text-[11px] uppercase text-ink-soft">{item.itemType}</p>
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-ink-soft">
                        {item.quantity} {item.unit}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-ink-soft">
                        {formatINR(item.unitPricePaise / 100)}
                      </td>
                      <td className="py-2.5 px-2 text-right tabular-nums text-ink-soft">
                        {(item.taxRateBps / 100).toFixed(1).replace(/\.0$/, "")}%
                      </td>
                      <td className="py-2.5 pl-2 text-right font-semibold tabular-nums text-ink">
                        {formatINR(item.lineTotalPaise / 100)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <dl className="mt-4 space-y-1.5 border-t border-line pt-4 text-sm">
              <div className="flex justify-between">
                <dt className="text-ink-soft">{hi ? "उप-योग" : "Subtotal"}</dt>
                <dd className="tabular-nums text-ink">{formatINR(ver.subtotalPaise / 100)}</dd>
              </div>
              {ver.taxPaise > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-ink-soft">GST</dt>
                  <dd className="tabular-nums text-ink">{formatINR(ver.taxPaise / 100)}</dd>
                </div>
              ) : null}
              {ver.additionalChargesPaise > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-ink-soft">{hi ? "अतिरिक्त शुल्क" : "Additional Charges"}</dt>
                  <dd className="tabular-nums text-ink">
                    {formatINR(ver.additionalChargesPaise / 100)}
                  </dd>
                </div>
              ) : null}
              {ver.discountPaise > 0 ? (
                <div className="flex justify-between">
                  <dt className="text-ink-soft">{hi ? "छूट" : "Discount"}</dt>
                  <dd className="tabular-nums text-whatsapp-dark">
                    −{formatINR(ver.discountPaise / 100)}
                  </dd>
                </div>
              ) : null}
              <div className="flex justify-between border-t border-line pt-2 text-base font-bold text-ink">
                <dt>{hi ? "कुल देय" : "Total Payable"}</dt>
                <dd className="tabular-nums">{formatINR(ver.totalPaise / 100)}</dd>
              </div>
            </dl>

            {(ver.paymentTerms || ver.termsAndConditions) ? (
              <div className="mt-4 space-y-2 border-t border-line pt-3 text-xs text-ink-soft">
                {ver.paymentTerms ? (
                  <p>
                    <strong className="text-ink">
                      {hi ? "भुगतान अनुसूची व शर्तें:" : "Payment schedule & terms:"}
                    </strong>{" "}
                    {ver.paymentTerms}
                  </p>
                ) : null}
                {ver.termsAndConditions ? (
                  <p className="whitespace-pre-wrap">
                    <strong className="text-ink">
                      {hi ? "नियम व शर्तें:" : "Terms & conditions:"}
                    </strong>{" "}
                    {ver.termsAndConditions}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>
        ) : null}

        <section className="mt-5 rounded-lg border border-primary/20 bg-sand/40 p-5">
          <p className="text-sm font-semibold text-ink-soft">
            {hi ? "कुल राशि" : "Quotation total"}
          </p>
          <p className="mt-1 text-3xl font-bold tabular-nums text-ink">{formatINR(amount)}</p>
          {quote.quoteApprovedAt ? (
            <p className="mt-1 text-xs text-ink-soft">
              {hi ? "स्वीकृत" : "Approved"}{" "}
              {new Date(quote.quoteApprovedAt).toLocaleDateString(hi ? "hi-IN" : "en-IN", {
                day: "numeric",
                month: "short",
                year: "numeric",
              })}
            </p>
          ) : null}
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-line pt-3 text-sm">
            <div>
              <dt className="text-ink-soft">{hi ? "अब तक जमा" : "Paid so far"}</dt>
              <dd className="font-bold tabular-nums text-whatsapp-dark">
                {formatINR(quote.paidPaise / 100)}
              </dd>
            </div>
            <div>
              <dt className="text-ink-soft">{hi ? "बाकी राशि" : "Remaining"}</dt>
              <dd className="font-bold tabular-nums text-ink">
                {formatINR(quote.outstandingPaise / 100)}
              </dd>
            </div>
          </dl>
        </section>

        <p className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-ink-soft">
          <ShieldCheck className="h-3.5 w-3.5 text-whatsapp-dark" aria-hidden="true" />
          {hi
            ? "सुरक्षित भुगतान: UPI · कार्ड · नेटबैंकिंग"
            : "Secure payments: UPI · Cards · Netbanking"}
        </p>

        {/* Customer approval / rejection before checkout */}
        {needsApproval && structured && ver ? (
          <div className="mt-5">
            <QuoteReviewActions
              token={token}
              quotationNumber={structured.quotationNumber}
              versionNumber={ver.versionNumber}
            />
          </div>
        ) : null}

        {!quote.checkoutEligible && !needsApproval ? (
          <section className="mt-5 rounded-lg border border-danger/25 bg-danger-soft p-5 text-sm text-danger">
            <p className="font-bold">{hi ? "चेकआउट उपलब्ध नहीं" : "Checkout unavailable"}</p>
            <p className="mt-1">
              {quote.checkoutBlockReason ||
                "This quotation is not currently eligible for checkout."}
            </p>
            {structured?.customerDecisionNote ? (
              <p className="mt-2 text-xs">Note: {structured.customerDecisionNote}</p>
            ) : null}
          </section>
        ) : null}

        {quote.checkoutEligible ? (
          <div className="mt-5">
            <QuotePayment
              token={token}
              amount={amount}
              paidAmount={quote.paidPaise / 100}
              outstandingAmount={quote.outstandingPaise / 100}
              schedules={quote.schedules.map((schedule) => ({
                id: schedule.id,
                sequence: schedule.sequence,
                label: schedule.label,
                amount: schedule.amount,
                amountPaise: schedule.amountPaise,
                status: schedule.status,
                dueDate: schedule.dueDate,
                enabledAt: schedule.enabledAt,
              }))}
              initialPayment={payment}
              initialQrDataUrl={initialQrDataUrl}
              initialScheduleId={payment?.scheduleId ?? quote.nextSchedule?.id ?? null}
              checkoutAvailable={isPaymentCheckoutAvailable()}
              directUpiAvailable={directUpiAvailable}
              publicUpiVpa={publicUpiConfig?.vpa ?? null}
              publicUpiPayeeName={publicUpiConfig?.payeeName ?? null}
              locale={locale}
              phoneHref={phoneHref}
            />
          </div>
        ) : null}

        {invoices.length > 0 ? (
          <section className="mt-5 surface p-5">
            <h2 className="text-sm font-bold text-ink">
              {hi ? "रसीदें और बिल" : "Receipts & Invoices"}
            </h2>
            <ul className="mt-3 space-y-2 text-sm">
              {invoices.map((inv) => (
                <li
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas px-3 py-2"
                >
                  <div>
                    <span className="font-mono font-semibold text-ink">
                      {inv.invoice_number}
                    </span>
                    <span className="ml-2 text-xs text-ink-soft">
                      {formatINR(Number(inv.paid_paise) / 100)}
                    </span>
                  </div>
                  <Link
                    href={`/invoices/${inv.id}?token=${encodeURIComponent(token)}`}
                    className="inline-flex items-center gap-1.5 text-xs font-bold text-link hover:underline"
                  >
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                    {hi ? "देखें / प्रिंट करें" : "View / Print Receipt"}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className="mt-6 surface p-5">
          <h2 className="text-sm font-bold text-ink">
            {hi ? "भुगतान के बारे में मदद चाहिए?" : "Need help with the payment?"}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            {hi
              ? "भुगतान की पुष्टि दुकान बैंक खाते में पैसे देखकर करती है। कोई भी सवाल हो तो सीधे दुकान से बात करें।"
              : "The shop confirms every payment by checking the bank account. Talk to the shop directly if you have any question."}
          </p>
          <div className="mt-4 flex flex-wrap gap-3">
            {phoneHref ? (
              <a href={phoneHref} className="btn btn-secondary">
                <Phone aria-hidden className="h-4 w-4" />
                {hi ? "कॉल करें" : "Call"}
              </a>
            ) : null}
            {whatsappUrl ? (
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn-secondary"
              >
                <MessageCircle aria-hidden className="h-4 w-4" />
                {hi ? "WhatsApp पर पूछें" : "Ask on WhatsApp"}
              </a>
            ) : null}
          </div>
        </section>
      </div>
    </main>
  );
}
