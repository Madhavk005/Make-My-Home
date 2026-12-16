import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { PrintButton } from "@/components/print-button";
import { getAdminAuthContext, hasPermission } from "@/lib/admin-auth";
import { auth } from "@/lib/auth";
import { isVerifiedEnquiryOwner } from "@/lib/enquiry-attachment-access-core";
import { getSiteSettings } from "@/lib/catalogue";
import { pool } from "@/lib/db";
import { loadInvoiceById } from "@/lib/finance";
import { formatINR } from "@/lib/format";
import { isQuoteToken } from "@/lib/quote-payments";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Invoice & Payment Receipt",
  robots: { index: false, follow: false },
};

export default async function InvoicePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ token?: string }>;
}) {
  const [{ id }, { token }, settings] = await Promise.all([
    params,
    searchParams,
    getSiteSettings().catch(() => null),
  ]);

  const invoice = await loadInvoiceById(id).catch(() => null);
  if (!invoice) notFound();

  const [adminCtx, userSession] = await Promise.all([
    getAdminAuthContext(),
    auth.api.getSession({ headers: await headers() }).catch(() => null),
  ]);

  const isAdmin = Boolean(
    adminCtx.context && hasPermission(adminCtx.context, "payments:read"),
  );

  let isAuthorized = isAdmin;

  if (!isAuthorized && token && isQuoteToken(token)) {
    const tokenMatch = await pool
      .query(
        `SELECT 1 FROM enquiries WHERE id = $1 AND quote_token = $2 LIMIT 1`,
        [invoice.enquiryId, token],
      )
      .then((r) => Boolean(r.rowCount))
      .catch(() => false);
    if (tokenMatch) isAuthorized = true;
  }

  if (!isAuthorized && userSession?.user) {
    const ownerMatch = await pool
      .query<{ user_id: string | null; customer_email: string | null }>(
        `SELECT user_id, customer_email FROM enquiries WHERE id = $1 LIMIT 1`,
        [invoice.enquiryId],
      )
      .then((r) => Boolean(
        r.rowCount && isVerifiedEnquiryOwner(
          { userId: r.rows[0].user_id, customerEmail: r.rows[0].customer_email },
          {
            id: userSession.user.id,
            email: userSession.user.email,
            emailVerified: userSession.user.emailVerified,
          },
        ),
      ))
      .catch(() => false);
    if (ownerMatch) isAuthorized = true;
  }

  if (!isAuthorized) {
    notFound();
  }

  const businessName = settings?.businessName?.trim() || "Make My Home";

  return (
    <main className="container section-sm">
      <div className="mx-auto max-w-2xl rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-10">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line pb-6">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-primary-deep">
              {invoice.docType === "tax_invoice" ? "Tax Invoice" : "Payment Receipt"}
            </p>
            <h1 className="mt-1 text-2xl font-bold text-ink">{invoice.invoiceNumber}</h1>
            <p className="mt-1 text-xs text-ink-soft">
              Issued{" "}
              {new Date(invoice.issuedAt).toLocaleString("en-IN", {
                dateStyle: "medium",
                timeStyle: "short",
              })}
            </p>
          </div>
          <div className="text-right">
            <p className="text-lg font-bold text-ink">{businessName}</p>
            {settings?.phone ? (
              <p className="text-xs text-ink-soft">{settings.phone}</p>
            ) : null}
            {settings?.email ? (
              <p className="text-xs text-ink-soft">{settings.email}</p>
            ) : null}
            {settings?.addressEn || settings?.address ? (
              <p className="mt-1 max-w-xs text-xs text-ink-soft">
                {settings.addressEn || settings.address}
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-6 grid gap-6 sm:grid-cols-2">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-ink-soft">
              Billed To
            </p>
            <p className="mt-1 font-bold text-ink">{invoice.customerName}</p>
            {invoice.customerPhone ? (
              <p className="text-sm text-ink-soft">{invoice.customerPhone}</p>
            ) : null}
            {invoice.customerEmail ? (
              <p className="text-sm text-ink-soft">{invoice.customerEmail}</p>
            ) : null}
            {invoice.customerLocation ? (
              <p className="text-sm text-ink-soft">{invoice.customerLocation}</p>
            ) : null}
          </div>
          <div className="sm:text-right">
            <p className="text-xs font-bold uppercase tracking-wider text-ink-soft">
              References
            </p>
            <p className="mt-1 text-sm text-ink">
              Order: <span className="font-mono font-semibold">{invoice.orderReference}</span>
            </p>
            <p className="text-sm text-ink">
              Enquiry: <span className="font-mono">{invoice.enquiryReference}</span>
            </p>
            {invoice.quotationNumber ? (
              <p className="text-sm text-ink">
                Quotation: <span className="font-mono">{invoice.quotationNumber}</span>
              </p>
            ) : null}
            {invoice.utr ? (
              <p className="text-sm text-ink">
                UTR: <span className="font-mono">{invoice.utr}</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="mt-8 rounded-xl border border-line bg-canvas p-5">
          <dl className="space-y-2.5 text-sm">
            <div className="flex justify-between">
              <dt className="text-ink-soft">Contract Subtotal</dt>
              <dd className="font-semibold tabular-nums text-ink">
                {formatINR(invoice.subtotalPaise / 100)}
              </dd>
            </div>
            {invoice.taxPaise > 0 ? (
              <div className="flex justify-between">
                <dt className="text-ink-soft">GST</dt>
                <dd className="font-semibold tabular-nums text-ink">
                  {formatINR(invoice.taxPaise / 100)}
                </dd>
              </div>
            ) : null}
            {invoice.discountPaise > 0 ? (
              <div className="flex justify-between">
                <dt className="text-ink-soft">Discount</dt>
                <dd className="font-semibold tabular-nums text-emerald-800">
                  −{formatINR(invoice.discountPaise / 100)}
                </dd>
              </div>
            ) : null}
            <div className="flex justify-between border-t border-line pt-2.5">
              <dt className="font-semibold text-ink">Total Quotation Value</dt>
              <dd className="font-bold tabular-nums text-ink">
                {formatINR(invoice.totalPaise / 100)}
              </dd>
            </div>
            <div className="flex justify-between border-t border-line pt-2.5 text-base">
              <dt className="font-bold text-emerald-900">Amount Paid (This Receipt)</dt>
              <dd className="font-extrabold tabular-nums text-emerald-800">
                {formatINR(invoice.paidPaise / 100)}
              </dd>
            </div>
          </dl>
        </div>

        <div className="no-print mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-5">
          <Link href="/account" className="btn btn-secondary">
            Back to Account
          </Link>
          <PrintButton />
        </div>
      </div>
    </main>
  );
}
