"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import {
  ArrowRight,
  Bell,
  CalendarDays,
  ClipboardList,
  FileText,
  FolderKanban,
  IndianRupee,
  ReceiptText,
  Wallet,
} from "lucide-react";
import type { AccountOverview } from "@/lib/account-types";
import { useLocale } from "./locale-provider";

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
    return "bg-moss-soft text-whatsapp-dark";
  }
  if (["review", "pending", "sent", "viewed", "planning", "in_progress", "processing"].includes(status)) {
    return "bg-accent-soft text-accent-dark";
  }
  if (["failed", "rejected", "cancelled", "overdue", "refunded"].includes(status)) {
    return "bg-danger-soft text-danger";
  }
  return "bg-canvas text-ink-soft";
}

function Panel({
  icon: Icon,
  title,
  action,
  children,
  className = "",
}: {
  icon: typeof Bell;
  title: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`surface p-5 sm:p-6 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <h2 className="type-h3 inline-flex items-center gap-2.5 text-ink">
          <span className="grid h-8 w-8 place-items-center rounded-md bg-sand text-primary-deep">
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Bell;
  label: string;
  value: string;
}) {
  return (
    <div className="surface flex items-center gap-3 p-4">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md bg-primary-soft text-primary-deep">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </span>
      <div className="min-w-0">
        <p className="font-display text-lg leading-tight text-ink">{value}</p>
        <p className="truncate text-[11px] font-bold uppercase tracking-[0.08em] text-ink-soft">
          {label}
        </p>
      </div>
    </div>
  );
}

export function AccountDashboard({ overview }: { overview: AccountOverview | null }) {
  const router = useRouter();
  const { locale } = useLocale();
  const hi = locale === "hi";
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

  if (!overview) {
    return (
      <Panel
        icon={FolderKanban}
        title={hi ? "आपके प्रोजेक्ट और भुगतान" : "Your projects & payments"}
        className="mt-6"
      >
        <p className="text-sm leading-relaxed text-ink-soft">
          {hi
            ? "अपनी पूछताछ, कोटेशन, भुगतान, रसीदें और प्रोजेक्ट टाइमलाइन देखने के लिए अपना ईमेल सत्यापित करें।"
            : "Verify your email address to view your enquiries, quotations, payments, receipts and project timeline here."}
        </p>
        <Link href="/contact" className="btn btn-secondary btn-sm mt-4">
          {hi ? "मदद लें" : "Get help"}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </Panel>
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

  const activeProjects = overview.projects.filter((project) => project.status !== "cancelled");
  const totalDue = overview.enquiries.reduce((sum, enquiry) => sum + enquiry.duePaise, 0);

  return (
    <div className="mt-6 space-y-6">
      {error ? (
        <p role="alert" className="rounded-md border border-danger/20 bg-danger-soft p-3 text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        <Stat
          icon={FolderKanban}
          label={hi ? "सक्रिय प्रोजेक्ट" : "Active projects"}
          value={String(activeProjects.length)}
        />
        <Stat
          icon={ClipboardList}
          label={hi ? "पूछताछ" : "Enquiries"}
          value={String(overview.enquiries.length)}
        />
        <Stat
          icon={IndianRupee}
          label={hi ? "बाकी राशि" : "Amount due"}
          value={formatINR(totalDue)}
        />
      </div>

      {overview.notifications.length > 0 ? (
        <Panel
          icon={Bell}
          title={
            <>
              {hi ? "सूचनाएँ" : "Notifications"}
              {overview.unreadCount > 0 ? (
                <span className="rounded-full bg-primary px-2 py-0.5 text-[11px] font-bold text-white">
                  {overview.unreadCount}
                </span>
              ) : null}
            </>
          }
          action={
            overview.unreadCount > 0 ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={markAllRead}
                disabled={busyId !== null}
              >
                {busyId === "all" ? (hi ? "सहेजा जा रहा है…" : "Saving…") : hi ? "सभी पढ़ीं" : "Mark all read"}
              </button>
            ) : null
          }
        >
          <ul className="space-y-2">
            {overview.notifications.map((notification) => (
              <li
                key={notification.id}
                className={`rounded-md border p-3 ${
                  notification.readAt
                    ? "border-line bg-canvas"
                    : "border-primary/30 bg-sand/50"
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-ink">{notification.title}</p>
                    <p className="mt-1 text-sm text-ink-soft">{notification.message}</p>
                    <p className="mt-1 text-xs text-ink-faint">
                      {formatDate(notification.createdAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {notification.link ? (
                      <Link
                        href={notification.link}
                        className="text-xs font-bold text-link hover:underline"
                      >
                        {hi ? "खोलें" : "Open"}
                      </Link>
                    ) : null}
                    {!notification.readAt ? (
                      <button
                        type="button"
                        onClick={() => markRead(notification.id)}
                        disabled={busyId !== null}
                        className="text-xs font-semibold text-ink-soft hover:text-ink disabled:opacity-50"
                      >
                        {busyId === notification.id
                          ? hi
                            ? "सहेजा जा रहा है…"
                            : "Saving…"
                          : hi
                            ? "पढ़ी हुई"
                            : "Mark read"}
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel icon={FolderKanban} title={hi ? "आपके प्रोजेक्ट" : "Your projects"}>
        {activeProjects.length === 0 ? (
          <p className="text-sm leading-relaxed text-ink-soft">
            {hi
              ? "अभी कोई सक्रिय प्रोजेक्ट नहीं है। कोटेशन स्वीकृत होने और पहला भुगतान सत्यापित होने पर प्रोजेक्ट अपने आप शुरू हो जाता है।"
              : "No active projects yet. Projects start automatically once your quotation is approved and the first payment is verified."}
          </p>
        ) : (
          <div className="space-y-4">
            {activeProjects.map((project) => (
              <article key={project.id} className="rounded-md border border-line bg-canvas p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-[11px] font-bold uppercase tracking-[0.1em] text-ink-soft">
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
                    <dt className="text-ink-soft">{hi ? "शुरुआत" : "Start"}</dt>
                    <dd className="font-semibold text-ink">{project.startDate ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">{hi ? "अनुमानित अंत" : "Estimated end"}</dt>
                    <dd className="font-semibold text-ink">{project.estimatedEndDate ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">{hi ? "पूरा हुआ" : "Completed"}</dt>
                    <dd className="font-semibold text-ink">{project.actualEndDate ?? "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-ink-soft">{hi ? "साइट मैनेजर" : "Site manager"}</dt>
                    <dd className="truncate font-semibold text-ink">
                      {project.assignedManagerEmail ?? (hi ? "नियुक्त होगा" : "To be assigned")}
                    </dd>
                  </div>
                </dl>

                {project.notes ? (
                  <p className="mt-3 rounded-md border border-line bg-surface p-2.5 text-xs text-ink-soft">
                    <strong className="text-ink">{hi ? "नवीनतम नोट:" : "Latest note:"}</strong>{" "}
                    {project.notes}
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
      </Panel>

      <Panel icon={ClipboardList} title={hi ? "पूछताछ और कोटेशन" : "Enquiries & quotations"}>
        {overview.enquiries.length === 0 ? (
          <p className="text-sm leading-relaxed text-ink-soft">
            {hi ? "आपने अभी कोई पूछताछ नहीं भेजी है। " : "You have not submitted an enquiry yet. "}
            <Link href="/enquiry" className="font-semibold text-link hover:underline">
              {hi ? "पूछताछ भेजें" : "Send an enquiry"}
            </Link>
            .
          </p>
        ) : (
          <div className="space-y-3">
            {overview.enquiries.map((enquiry) => (
              <article key={enquiry.id} className="rounded-md border border-line bg-canvas p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-mono text-xs text-ink-soft">{enquiry.reference}</p>
                    <h3 className="mt-1 text-base font-bold text-ink">
                      {enquiry.serviceName ??
                        (enquiry.enquiryType === "service"
                          ? hi
                            ? "सेवा पूछताछ"
                            : "Service enquiry"
                          : hi
                            ? "सामान पूछताछ"
                            : "Material enquiry")}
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
                      <p className="text-xs text-ink-soft">{hi ? "कोटेशन" : "Quotation"}</p>
                      <p className="font-semibold text-ink">
                        {enquiry.quotationNumber ?? "—"}
                        {enquiry.quoteAmount !== null
                          ? ` · ${formatINR(Math.round(enquiry.quoteAmount * 100))}`
                          : ""}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-ink-soft">{hi ? "भुगतान / बाकी" : "Paid / due"}</p>
                      <p className="font-semibold text-ink">
                        {formatINR(enquiry.paidPaise)} / {formatINR(enquiry.duePaise)}
                      </p>
                    </div>
                    {enquiry.validUntil ? (
                      <div>
                        <p className="text-xs text-ink-soft">{hi ? "मान्य तक" : "Valid until"}</p>
                        <p className="font-semibold text-ink">{enquiry.validUntil}</p>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {enquiry.quoteToken ? (
                      <Link
                        href={`/quote/${enquiry.quoteToken}`}
                        className="btn btn-secondary btn-sm"
                      >
                        {enquiry.customerDecision === "approved" ||
                        enquiry.quotationStatus === "approved"
                          ? hi
                            ? "भुगतान / कोटेशन देखें"
                            : "Pay / view quotation"
                          : hi
                            ? "कोटेशन देखें"
                            : "Review quotation"}
                      </Link>
                    ) : null}
                    {enquiry.latestInvoiceId ? (
                      <Link
                        href={`/invoices/${enquiry.latestInvoiceId}`}
                        className="btn btn-secondary btn-sm"
                      >
                        <ReceiptText className="h-4 w-4" aria-hidden="true" />
                        {hi ? "नवीनतम रसीद" : "Latest receipt"}
                      </Link>
                    ) : null}
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </Panel>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel icon={Wallet} title={hi ? "भुगतान" : "Payments"}>
          {overview.payments.length === 0 ? (
            <p className="text-sm text-ink-soft">{hi ? "अभी कोई भुगतान नहीं।" : "No payments yet."}</p>
          ) : (
            <ul className="space-y-2">
              {overview.payments.map((payment) => (
                <li
                  key={payment.id}
                  className="flex flex-wrap items-start justify-between gap-2 rounded-md border border-line bg-canvas p-3"
                >
                  <div className="min-w-0">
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
                      <p className="mt-1 text-xs text-danger">{payment.failureReason}</p>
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
        </Panel>

        <Panel icon={FileText} title={hi ? "रसीदें और बिल" : "Receipts & invoices"}>
          {overview.invoices.length === 0 ? (
            <p className="text-sm text-ink-soft">
              {hi
                ? "भुगतान सत्यापित होते ही रसीदें यहाँ दिखेंगी।"
                : "Receipts appear here as soon as a payment is verified."}
            </p>
          ) : (
            <ul className="space-y-2">
              {overview.invoices.map((invoice) => (
                <li
                  key={invoice.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-line bg-canvas p-3"
                >
                  <div className="min-w-0">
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
                    className="inline-flex min-h-9 items-center gap-1 text-xs font-bold text-link hover:underline"
                  >
                    {hi ? "देखें / प्रिंट" : "View / print"}
                    <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
