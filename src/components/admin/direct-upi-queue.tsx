"use client";

import { useCallback, useEffect, useState } from "react";
import { useLiveRefresh } from "./live-refresh";

type DirectUpiLogicalState =
  | "PENDING"
  | "PENDING_VERIFICATION"
  | "PAID"
  | "FAILED"
  | "CANCELLED"
  | "REFUND_PENDING"
  | "REFUNDED";

type DirectUpiCredit = {
  id: string;
  creditedAmountPaise: number;
  utr: string;
  bankTransactionReference: string;
  transactionDate: string;
  statementReference: string;
  evidenceType: string;
  notes: string | null;
  verifiedBy: string;
  verifiedAt: string;
};

type DirectUpiQueueItem = {
  paymentId: string;
  orderId: string;
  enquiryId: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  paymentReference: string | null;
  providerPaymentId: string | null;
  amountPaise: number;
  amount: number;
  currency: string;
  status: DirectUpiLogicalState;
  rawStatus: string;
  utr: string | null;
  upiUri: string | null;
  upiVpa: string | null;
  payeeName: string | null;
  gatewayStatus: string | null;
  failureReason: string | null;
  clarificationRequestedAt: string | null;
  clarificationNote: string | null;
  cancelledAt: string | null;
  createdAt: string;
  utrSubmittedAt: string | null;
  confirmedAt: string | null;
  confirmedBy: string | null;
  scheduleId: string | null;
  scheduleLabel: string | null;
  scheduleSequence: number | null;
  updatedAt: string;
  credit: DirectUpiCredit | null;
};

type AuditEntry = {
  id: string;
  actorEmail: string;
  action: string;
  details: Record<string, unknown>;
  createdAt: string;
};

type HistoryResponse = {
  payment: DirectUpiQueueItem;
  credit: DirectUpiCredit | null;
  audit: AuditEntry[];
};

const FILTERS = [
  { key: "awaiting_verification", label: "Awaiting verification" },
  { key: "pending", label: "Awaiting payment" },
  { key: "paid", label: "Verified / paid" },
  { key: "rejected", label: "Rejected" },
  { key: "cancelled", label: "Cancelled" },
  { key: "refunded", label: "Refunded" },
  { key: "all", label: "All direct UPI" },
] as const;

const LOGICAL_LABELS: Record<DirectUpiLogicalState, string> = {
  PENDING: "Pending payment",
  PENDING_VERIFICATION: "Pending verification",
  PAID: "Paid (bank verified)",
  FAILED: "Failed / rejected",
  CANCELLED: "Cancelled",
  REFUND_PENDING: "Refund pending",
  REFUNDED: "Refunded",
};

const LOGICAL_BADGES: Record<DirectUpiLogicalState, string> = {
  PENDING: "bg-yellow-lt",
  PENDING_VERIFICATION: "bg-orange-lt",
  PAID: "bg-green-lt",
  FAILED: "bg-red-lt",
  CANCELLED: "bg-secondary-lt",
  REFUND_PENDING: "bg-purple-lt",
  REFUNDED: "bg-secondary-lt",
};

function formatINR(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

function formatDateTime(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function todayIso(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
}

function detailSummary(details: Record<string, unknown>): string {
  const keys = [
    "utr",
    "expectedAmountPaise",
    "creditedAmountPaise",
    "sbiTransactionReference",
    "transactionDate",
    "statementReference",
    "paymentReference",
    "reason",
    "note",
    "previousStatus",
  ];
  const parts: string[] = [];
  for (const key of keys) {
    const value = details[key];
    if (value === undefined || value === null || value === "") continue;
    if (key.endsWith("Paise") && typeof value === "number") {
      parts.push(`${key.replace("Paise", "")}: ${formatINR(value / 100)}`);
    } else {
      parts.push(`${key}: ${String(value)}`);
    }
  }
  return parts.join(" · ");
}

export function AdminDirectUpiQueue({ canVerify }: { canVerify: boolean }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>(
    "awaiting_verification",
  );
  const [payments, setPayments] = useState<DirectUpiQueueItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const [utr, setUtr] = useState("");
  const [creditedAmount, setCreditedAmount] = useState("");
  const [bankReference, setBankReference] = useState("");
  const [transactionDate, setTransactionDate] = useState(todayIso());
  const [statementReference, setStatementReference] = useState("");
  const [evidenceType, setEvidenceType] = useState("bank_statement");
  const [notes, setNotes] = useState("");
  const [reason, setReason] = useState("");
  const [clarificationNote, setClarificationNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const response = await fetch(
          `/api/admin/payments/direct-upi?status=${encodeURIComponent(filter)}`,
          { cache: "no-store" },
        );
        const data = (await response.json().catch(() => ({}))) as {
          payments?: DirectUpiQueueItem[];
          error?: string;
        };
        if (!response.ok) throw new Error(data.error || "Could not load the direct UPI queue.");
        setPayments(data.payments ?? []);
        if (!silent) setError("");
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not load the direct UPI queue.");
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [filter],
  );

  const loadHistory = useCallback(async (paymentId: string) => {
    setHistoryLoading(true);
    try {
      const response = await fetch(`/api/admin/payments/${paymentId}/history`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as Partial<HistoryResponse> & {
        error?: string;
      };
      if (!response.ok || !data.payment) {
        throw new Error(data.error || "Could not load the audit history.");
      }
      setHistory({
        payment: data.payment,
        credit: data.credit ?? null,
        audit: data.audit ?? [],
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the audit history.");
    } finally {
      setHistoryLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(id);
  }, [load]);

  useLiveRefresh(() => load(true));

  function openPayment(payment: DirectUpiQueueItem) {
    setSelectedId(payment.paymentId);
    setHistory(null);
    setError("");
    setNotice("");
    setUtr(payment.utr ?? "");
    setCreditedAmount((payment.amountPaise / 100).toFixed(2));
    setBankReference("");
    setTransactionDate(todayIso());
    setStatementReference("");
    setEvidenceType("bank_statement");
    setNotes("");
    setReason("");
    setClarificationNote(payment.clarificationNote ?? "");
    void loadHistory(payment.paymentId);
  }

  async function refreshAfterAction(paymentId: string) {
    await load(true);
    await loadHistory(paymentId);
  }

  async function verifyPayment() {
    if (!selectedId) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/payments/${selectedId}/direct-upi/verify`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          utr: utr.trim(),
          creditedAmountRupees: creditedAmount.trim(),
          bankTransactionReference: bankReference.trim(),
          transactionDate: transactionDate.trim(),
          statementReference: statementReference.trim(),
          evidenceType,
          notes: notes.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        idempotent?: boolean;
      };
      if (!response.ok) throw new Error(data.error || "Could not verify this payment.");
      setNotice(
        data.idempotent
          ? "This payment was already verified with the same bank-credit evidence."
          : "Bank credit recorded and payment verified. Receipt and project updates are committed.",
      );
      await refreshAfterAction(selectedId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not verify this payment.");
    } finally {
      setBusy(false);
    }
  }

  async function rejectPayment() {
    if (!selectedId) return;
    if (!reason.trim()) {
      setError("Enter a rejection reason before rejecting the payment.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/payments/${selectedId}/direct-upi/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not reject this payment.");
      setNotice("Payment rejected. The submitted UTR remains consumed and cannot be reused.");
      await refreshAfterAction(selectedId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reject this payment.");
    } finally {
      setBusy(false);
    }
  }

  async function requestClarification() {
    if (!selectedId) return;
    if (!clarificationNote.trim()) {
      setError("Enter a clarification note for the customer.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(
        `/api/admin/payments/${selectedId}/direct-upi/clarification`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ note: clarificationNote.trim() }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not request clarification.");
      setNotice("Clarification requested. The customer can resubmit a corrected UPI reference.");
      await refreshAfterAction(selectedId);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not request clarification.",
      );
    } finally {
      setBusy(false);
    }
  }

  const selectedPayment = history?.payment ?? payments.find((item) => item.paymentId === selectedId) ?? null;

  return (
    <section className="mb-4">
      <div className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title mb-0">Direct SBI UPI verification queue</h3>
            <p className="text-secondary mb-0 mt-1">
              Verify each submitted UTR against the actual SBI bank credit before marking a
              payment paid. Customer references and browser returns are never proof of payment.
            </p>
          </div>
        </div>
        <div className="card-body">
          <div className="d-flex flex-wrap gap-2 mb-3">
            <select
              value={filter}
              onChange={(event) =>
                setFilter(event.target.value as (typeof FILTERS)[number]["key"])
              }
              className="form-select"
              style={{ maxWidth: 240 }}
              aria-label="Filter direct UPI payments"
            >
              {FILTERS.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.label}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => void load()}
              disabled={loading}
            >
              Refresh
            </button>
          </div>

          {!canVerify ? (
            <p className="text-secondary">
              Read-only view. A finance manager or super administrator with the
              <span className="font-monospace"> payments:verify </span>
              permission is required to verify, reject or request clarification.
            </p>
          ) : null}

          {notice ? (
            <p role="status" className="text-success">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-danger">
              {error}
            </p>
          ) : null}

          {loading ? (
            <p className="text-secondary">Loading direct UPI payments…</p>
          ) : payments.length === 0 ? (
            <p className="text-secondary mb-0">No direct UPI payments match this view.</p>
          ) : (
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Order / payment</th>
                    <th>Customer</th>
                    <th className="text-end">Expected amount</th>
                    <th>Submitted UTR</th>
                    <th>Created / submitted</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {payments.map((payment) => (
                    <tr
                      key={payment.paymentId}
                      className={selectedId === payment.paymentId ? "table-active" : ""}
                    >
                      <td>
                        <div className="font-monospace">{payment.paymentId}</div>
                        <div className="small text-secondary">
                          Order: <span className="font-monospace">{payment.orderId}</span>
                        </div>
                        <div className="small text-secondary">
                          Ref: {payment.reference}
                          {payment.paymentReference ? (
                            <span className="font-monospace"> · {payment.paymentReference}</span>
                          ) : null}
                        </div>
                      </td>
                      <td>
                        {payment.customerName}
                        <div className="small text-secondary">{payment.customerPhone}</div>
                        <div className="small text-secondary">
                          {payment.scheduleLabel ?? "Milestone"}
                          {payment.scheduleSequence ? ` · #${payment.scheduleSequence}` : ""}
                        </div>
                      </td>
                      <td className="text-end tabular-nums">{formatINR(payment.amount)}</td>
                      <td className="font-monospace">{payment.utr || "—"}</td>
                      <td className="small">
                        <div>Created: {formatDateTime(payment.createdAt)}</div>
                        <div>Submitted: {formatDateTime(payment.utrSubmittedAt)}</div>
                      </td>
                      <td>
                        <span className={`badge ${LOGICAL_BADGES[payment.status] ?? "bg-secondary-lt"}`}>
                          {LOGICAL_LABELS[payment.status] ?? payment.status}
                        </span>
                        {payment.clarificationRequestedAt ? (
                          <div className="small text-warning mt-1">Clarification requested</div>
                        ) : null}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => openPayment(payment)}
                        >
                          {canVerify && payment.status === "PENDING_VERIFICATION"
                            ? "Review & verify"
                            : "View details"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {selectedId && selectedPayment ? (
        <div className="card mt-3 border-primary">
          <div className="card-body">
            <div className="d-flex flex-wrap justify-content-between gap-2">
              <div>
                <h3 className="card-title mb-1">
                  {selectedPayment.reference} · {selectedPayment.scheduleLabel ?? "Milestone"}
                </h3>
                <p className="text-secondary mb-0">
                  {selectedPayment.customerName} · {selectedPayment.customerPhone}
                </p>
                <p className="text-secondary mb-0 small font-monospace">
                  Payment ID: {selectedPayment.paymentId} · Order ID: {selectedPayment.orderId}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost-secondary"
                onClick={() => {
                  setSelectedId(null);
                  setHistory(null);
                }}
              >
                Close
              </button>
            </div>

            <dl className="row mt-3 mb-0">
              <div className="col-sm-3">
                <dt className="text-secondary">Expected amount</dt>
                <dd className="h3 tabular-nums">
                  {formatINR(selectedPayment.amount)}
                </dd>
              </div>
              <div className="col-sm-3">
                <dt className="text-secondary">Submitted UTR</dt>
                <dd className="font-monospace">{selectedPayment.utr || "—"}</dd>
              </div>
              <div className="col-sm-3">
                <dt className="text-secondary">Status</dt>
                <dd>
                  <span
                    className={`badge ${LOGICAL_BADGES[selectedPayment.status] ?? "bg-secondary-lt"}`}
                  >
                    {LOGICAL_LABELS[selectedPayment.status] ?? selectedPayment.status}
                  </span>
                </dd>
              </div>
              <div className="col-sm-3">
                <dt className="text-secondary">Payment reference</dt>
                <dd className="font-monospace small">
                  {selectedPayment.paymentReference || "—"}
                </dd>
              </div>
              <div className="col-sm-6">
                <dt className="text-secondary">Payment created</dt>
                <dd>{formatDateTime(selectedPayment.createdAt)}</dd>
              </div>
              <div className="col-sm-6">
                <dt className="text-secondary">UTR submitted</dt>
                <dd>{formatDateTime(selectedPayment.utrSubmittedAt)}</dd>
              </div>
            </dl>

            {selectedPayment.failureReason ? (
              <p className="mt-2 mb-0 text-danger small">
                Failure / rejection reason: {selectedPayment.failureReason}
              </p>
            ) : null}
            {selectedPayment.clarificationRequestedAt ? (
              <p className="mt-2 mb-0 text-warning small">
                Clarification requested {formatDateTime(selectedPayment.clarificationRequestedAt)}:{" "}
                {selectedPayment.clarificationNote}
              </p>
            ) : null}

            {selectedPayment.credit ? (
              <div className="alert alert-success mt-3 mb-0">
                <strong>Bank credit verified.</strong> UTR{" "}
                <span className="font-monospace">{selectedPayment.credit.utr}</span>, credited{" "}
                {formatINR(selectedPayment.credit.creditedAmountPaise / 100)}, SBI reference{" "}
                <span className="font-monospace">
                  {selectedPayment.credit.bankTransactionReference}
                </span>
                , transaction date {selectedPayment.credit.transactionDate}, statement{" "}
                {selectedPayment.credit.statementReference}. Verified by{" "}
                {selectedPayment.credit.verifiedBy} at{" "}
                {formatDateTime(selectedPayment.credit.verifiedAt)}.
              </div>
            ) : null}

            {canVerify ? (
              <>
                {selectedPayment.rawStatus === "review" ? (
                  <div className="mt-3">
                    <h4 className="card-title">Verify against SBI bank credit</h4>
                    <p className="text-secondary small">
                      Check the receiving SBI account statement / bank portal and enter exactly
                      what was credited. The amount must equal the expected amount exactly; partial
                      payments are not accepted. One bank credit can settle only one payment and
                      the UTR / bank reference cannot be reused.
                    </p>
                    <div className="row g-3">
                      <div className="col-sm-4">
                        <label htmlFor="dupi-utr" className="form-label">
                          Matched UTR
                        </label>
                        <input
                          id="dupi-utr"
                          className="form-control font-monospace"
                          value={utr}
                          onChange={(event) => setUtr(event.target.value.toUpperCase())}
                          placeholder="Customer-submitted UTR"
                        />
                      </div>
                      <div className="col-sm-4">
                        <label htmlFor="dupi-amount" className="form-label">
                          Actual credited amount (INR)
                        </label>
                        <input
                          id="dupi-amount"
                          className="form-control"
                          inputMode="decimal"
                          value={creditedAmount}
                          onChange={(event) => setCreditedAmount(event.target.value)}
                          placeholder={selectedPayment.amount.toFixed(2)}
                        />
                      </div>
                      <div className="col-sm-4">
                        <label htmlFor="dupi-date" className="form-label">
                          Transaction date
                        </label>
                        <input
                          id="dupi-date"
                          type="date"
                          className="form-control"
                          value={transactionDate}
                          onChange={(event) => setTransactionDate(event.target.value)}
                        />
                      </div>
                      <div className="col-sm-4">
                        <label htmlFor="dupi-bank-ref" className="form-label">
                          SBI bank transaction reference
                        </label>
                        <input
                          id="dupi-bank-ref"
                          className="form-control font-monospace"
                          value={bankReference}
                          onChange={(event) => setBankReference(event.target.value)}
                          placeholder="From SBI statement / bank portal"
                        />
                      </div>
                      <div className="col-sm-4">
                        <label htmlFor="dupi-statement" className="form-label">
                          Bank statement / evidence reference
                        </label>
                        <input
                          id="dupi-statement"
                          className="form-control"
                          value={statementReference}
                          onChange={(event) => setStatementReference(event.target.value)}
                          placeholder="Statement row / case / file reference"
                        />
                      </div>
                      <div className="col-sm-4">
                        <label htmlFor="dupi-evidence" className="form-label">
                          Evidence type
                        </label>
                        <select
                          id="dupi-evidence"
                          className="form-select"
                          value={evidenceType}
                          onChange={(event) => setEvidenceType(event.target.value)}
                        >
                          <option value="bank_statement">Bank statement</option>
                          <option value="bank_portal">Bank portal</option>
                          <option value="passbook">Passbook</option>
                          <option value="other">Other authorised bank data</option>
                        </select>
                      </div>
                      <div className="col-12">
                        <label htmlFor="dupi-notes" className="form-label">
                          Verification notes (optional)
                        </label>
                        <input
                          id="dupi-notes"
                          className="form-control"
                          value={notes}
                          onChange={(event) => setNotes(event.target.value)}
                          placeholder="Optional audit note"
                        />
                      </div>
                    </div>
                    <button
                      type="button"
                      className="btn btn-primary mt-3"
                      onClick={verifyPayment}
                      disabled={busy}
                    >
                      {busy ? "Saving…" : "Verify & mark paid"}
                    </button>
                  </div>
                ) : null}

                {selectedPayment.rawStatus === "review" || selectedPayment.rawStatus === "pending" ? (
                  <div className="row g-3 mt-3 border-top pt-3">
                    <div className="col-md-6">
                      <label htmlFor="dupi-clarification" className="form-label">
                        Request clarification (customer can resubmit UTR)
                      </label>
                      <div className="d-flex gap-2">
                        <input
                          id="dupi-clarification"
                          className="form-control"
                          value={clarificationNote}
                          onChange={(event) => setClarificationNote(event.target.value)}
                          placeholder="Explain what the customer should recheck"
                          disabled={selectedPayment.rawStatus !== "review"}
                        />
                        <button
                          type="button"
                          className="btn btn-secondary"
                          onClick={requestClarification}
                          disabled={busy || selectedPayment.rawStatus !== "review"}
                        >
                          Send
                        </button>
                      </div>
                    </div>
                    <div className="col-md-6">
                      <label htmlFor="dupi-reject" className="form-label">
                        Reject payment (reason required)
                      </label>
                      <div className="d-flex gap-2">
                        <input
                          id="dupi-reject"
                          className="form-control"
                          value={reason}
                          onChange={(event) => setReason(event.target.value)}
                          placeholder="No matching credit / wrong reference / amount mismatch"
                        />
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={rejectPayment}
                          disabled={busy}
                        >
                          Reject
                        </button>
                      </div>
                    </div>
                  </div>
                ) : null}
              </>
            ) : null}

            <div className="mt-4 border-top pt-3">
              <div className="d-flex align-items-center justify-content-between gap-2">
                <h4 className="card-title mb-0">Audit history</h4>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => void loadHistory(selectedId)}
                  disabled={historyLoading}
                >
                  {historyLoading ? "Loading…" : "Reload history"}
                </button>
              </div>
              {historyLoading && !history ? (
                <p className="text-secondary mt-2 mb-0">Loading audit history…</p>
              ) : history && history.audit.length > 0 ? (
                <ul className="list-unstyled mt-2 mb-0 small">
                  {history.audit.map((entry) => (
                    <li key={entry.id} className="border-bottom py-2">
                      <div className="d-flex flex-wrap justify-content-between gap-2">
                        <strong>{entry.action}</strong>
                        <span className="text-secondary">{formatDateTime(entry.createdAt)}</span>
                      </div>
                      <div className="text-secondary">
                        Actor: <span className="font-monospace">{entry.actorEmail}</span>
                      </div>
                      {detailSummary(entry.details) ? (
                        <div className="text-secondary">{detailSummary(entry.details)}</div>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-secondary mt-2 mb-0">No audit entries yet.</p>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
