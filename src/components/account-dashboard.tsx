"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { AccountOverview } from "@/lib/account-types";

function formatINR(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function statusClass(status: string): string {
  if (["paid", "converted", "approved", "completed", "fulfilled", "confirmed"].includes(status)) {
    return "bg-emerald-50 text-emerald-800";
  }
  if (["review", "pending", "sent", "viewed", "planning", "in_progress", "processing"].includes(status)) {
    return "bg-amber-50 text-amber-900";
  }
  if (["failed", "rejected", "cancelled", "overdue", "refunded"].includes(status)) {
    return "bg-rose-50 text-rose-800";
  }
  return "bg-stone-100 text-stone-700";
}

export function AccountDashboard({ overview }: { overview: AccountOverview | null }) {
  const router = useRouter();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  if (!overview) {
    return (
      <section className="mt-6 rounded-xl border border-line bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-ink">Your projects & payments</h2>
        <p className="mt-2 text-sm text-ink-soft">
          Verify your email address to view your enquiries, quotations, payments, receipts and
          project timeline here.
        </p>
      </section>
    );
  }

  async function markRead(notificationId: string) {
    setBusyId(notificationId);
    setError("");
    try {
      const response = await fetch(`/api/account/notifications/${notificationId}/read`, {
        method: "POST",
      });
      if (!response.ok) throw new Error("Could not update the notification.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the notification.");
    } finally {
      setBusyId(null);
    }
  }

  async function markAllRead() {
    setBusyId("all");
    setError("");
    try {
      const response = await fetch("/api/account/notifications/read-all", {
        method: "POST",
      });
      if (!response.ok) throw new Error("Could not update notifications.");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update notifications.");
    } finally {
      setBusyId(null);
    }
  }

  const activeProjects = overview.projects.filter(
    (project) => project.status !== "cancelled",
  );

  return (
    <div className="mt-6 space-y-6">
      {error ? (
        <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">
          {error}
        </p>
      ) : null}

      {overview.notifications.length > 0 ? (
        <section className="rounded-xl border border-line bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold text-ink">
              Notifications{" "}
              {overview.unreadCount > 0 ? (
                <span className="ml-1 rounded-full bg-primary px-2 py-0.5 text-xs font-bold text-white">
                  {overview.unreadCount} new
                </span>
              ) : null}
            </h2>
            {overview.unreadCount > 0 ? (
              <button
                type="button"
                className="btn-secondary inline-flex min-h-9 items-center text-xs"
                onClick={markAllRead}
                disabled={busyId !== null}
              >
                {busyId === "all" ? "Saving…" : "Mark all read"}
              </button>
            ) : null}
          </div>
          <ul className="mt-4 space-y-2">
            {overview.notifications.map((notification) => (
              <li
                key={notification.id}
                className={`rounded-lg border p-3 ${
                  notification.readAt
                    ? "border-line bg-canvas"
                    : "border-primary/30 bg-sand/40"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-ink">{notification.title}</p>
                    <p className="mt-1 text-sm text-ink-soft">{notification.message}</p>
                    <p className="mt-1 text-xs text-ink-soft">
                      {formatDate(notification.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {notification.link ? (
                      <Link
                        href={notification.link}
                        className="text-xs font-bold text-link hover:underline"
                      >
                        Open
                      </Link>
                    ) : null}
                    {!notification.readAt ? (
                      <button
                        type="button"
                        onClick={() => markRead(notification.id)}
                        disabled={busyId !== null}
                        className="text-xs font-semibold text-ink-soft hover:text-ink disabled:opacity-50"
                      >
                        {busyId === notification.id ? "Saving…" : "Mark read"}
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="rounded-xl border border-line bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-ink">Your projects</h2>
        {activeProjects.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">
            No active projects yet. Projects start automatically once your quotation is approved
            and the first payment is verified.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            {activeProjects.map((project) => (
              <article key={project.id} className="rounded-xl border border-line bg-canvas p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wider text-ink-soft">
                      {project.projectCode}
                    </p>
                    <h3 className="mt-1 text-base font-bold text-ink">{project.title}</h3>
                    {project.orderReference || project.enquiryReference ? (
                      <p className="mt-0.5 text-xs text-ink-soft">
                        {project.orderReference ? `Order ${project.orderReference}` : ""}
                        {project.orderReference && project.enquiryReference ? " · " : ""}
                        {project.enquiryReference ? `Enquiry ${project.enquiryReference}` : ""}
                      </p>
                    ) : null}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusClass(project.status)}`}
                  >
                    {project.statusLabel}
                  </span>
                </div>

                <dl className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div>
                    <dt className="text-ink-soft">Start</dt>
                    <dd className="font-semibold text-ink">{project.startDate ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">Estimated end</dt>
                    <dd className="font-semibold text-ink">
                      {project.estimatedEndDate ?? "—"}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">Completed</dt>
                    <dd className="font-semibold text-ink">{project.actualEndDate ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">Site manager</dt>
                    <dd className="font-semibold text-ink">
                      {project.assignedManagerEmail ?? "To be assigned"}
                    </dd>
                  </div>
                </dl>

                {project.notes ? (
                  <p className="mt-3 rounded-lg border border-line bg-white p-2.5 text-xs text-ink-soft">
                    <strong className="text-ink">Latest note:</strong> {project.notes}
                  </p>
                ) : null}

                {project.history.length > 0 ? (
                  <ol className="mt-3 space-y-1.5 border-l-2 border-line pl-3">
                    {project.history.slice(0, 8).map((entry) => (
                      <li key={entry.id} className="text-xs text-ink-soft">
                        <span className="font-semibold text-ink">{entry.toLabel}</span> ·{" "}
                        {formatDate(entry.createdAt)}
                        {entry.note ? ` — ${entry.note}` : ""}
                      </li>
                    ))}
                  </ol>
                ) : null}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-xl border border-line bg-white p-6 shadow-sm">
        <h2 className="text-xl font-bold text-ink">Enquiries & quotations</h2>
        {overview.enquiries.length === 0 ? (
          <p className="mt-2 text-sm text-ink-soft">
            You have not submitted an enquiry yet.{" "}
            <Link href="/enquiry" className="font-semibold text-link hover:underline">
              Send an enquiry
            </Link>
            .
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {overview.enquiries.map((enquiry) => (
              <article key={enquiry.id} className="rounded-xl border border-line bg-canvas p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs text-ink-soft">{enquiry.reference}</p>
                    <h3 className="mt-1 text-base font-bold text-ink">
                      {enquiry.serviceName ?? (enquiry.enquiryType === "service" ? "Service enquiry" : "Material enquiry")}
                    </h3>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs text-ink-soft">
                      {enquiry.propertyType ? <span>{enquiry.propertyType}</span> : null}
                      {enquiry.projectArea ? <span>{enquiry.projectArea}</span> : null}
                      {enquiry.expectedBudget ? <span>Budget: {enquiry.expectedBudget}</span> : null}
                      {enquiry.expectedTimeline ? <span>Timeline: {enquiry.expectedTimeline}</span> : null}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${statusClass(enquiry.status)}`}
                  >
                    {enquiry.status.replace(/_/g, " ")}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3 text-sm">
                  <div className="flex flex-wrap gap-4">
                    <div>
                      <p className="text-xs text-ink-soft">Quotation</p>
                      <p className="font-semibold text-ink">
                        {enquiry.quotationNumber ?? "—"}
                        {enquiry.quoteAmount !== null ? ` · ${formatINR(Math.round(enquiry.quoteAmount * 100))}` : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-ink-soft">Paid / due</p>
                      <p className="font-semibold text-ink">
                        {formatINR(enquiry.paidPaise)} / {formatINR(enquiry.duePaise)}
                      </p>
                    </div>
                    {enquiry.validUntil ? (
                      <div>
                        <p className="text-xs text-ink-soft">Valid until</p>
                        <p className="font-semibold text-ink">{enquiry.validUntil}</p>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {enquiry.quoteToken ? (
                      <Link
                        href={`/quote/${enquiry.quoteToken}`}
                        className="btn-secondary inline-flex min-h-9 items-center text-xs"
                      >
                        {enquiry.customerDecision === "approved" ||
                        enquiry.quotationStatus === "approved"
                          ? "Pay / view quotation"
                          : "Review quotation"}
                      </Link>
                    ) : null}
                    {enquiry.latestInvoiceId ? (
                      <Link
                        href={`/invoices/${enquiry.latestInvoiceId}`}
                        className="btn-secondary inline-flex min-h-9 items-center text-xs"
                      >
                        Latest receipt
                      </Link>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-line bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-ink">Payments</h2>
          {overview.payments.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">No payments yet.</p>
          ) : (
            <ul className="mt-4 space-y-2">
              {overview.payments.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-line bg-canvas p-3"
                >
                  <div>
                    <p className="text-sm font-bold text-ink">
                      {formatINR(payment.amountPaise)}
                      <span className="ml-2 font-mono text-xs font-normal text-ink-soft">
                        {payment.enquiryReference}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-ink-soft">
                      {payment.method ?? "UPI"}
                      {payment.utr ? ` · UTR ${payment.utr}` : ""} ·{" "}
                      {formatDate(payment.createdAt)}
                    </p>
                    {payment.failureReason ? (
                      <p className="mt-1 text-xs text-rose-700">{payment.failureReason}</p>
                    ) : null}
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${statusClass(payment.status)}`}
                  >
                    {payment.status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-xl border border-line bg-white p-6 shadow-sm">
          <h2 className="text-xl font-bold text-ink">Receipts & invoices</h2>
          {overview.invoices.length === 0 ? (
            <p className="mt-2 text-sm text-ink-soft">
              Receipts appear here as soon as a payment is verified.
            </p>
          ) : (
            <ul className="mt-4 space-y-2">
              {overview.invoices.map((invoice) => (
                <li
                  key={invoice.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas p-3"
                >
                  <div>
                    <p className="font-mono text-sm font-bold text-ink">
                      {invoice.invoiceNumber}
                    </p>
                    <p className="mt-1 text-xs text-ink-soft">
                      {invoice.docType.replace("_", " ")} · {invoice.enquiryReference} ·{" "}
                      {formatINR(invoice.paidPaise)}
                    </p>
                  </div>
                  <Link
                    href={`/invoices/${invoice.id}`}
                    className="text-xs font-bold text-link hover:underline"
                  >
                    View / print
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
