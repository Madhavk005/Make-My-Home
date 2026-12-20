"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "./admin/status-badge";
import { useLiveRefresh } from "./admin/live-refresh";

type PaymentStatus = "pending" | "review" | "paid" | "failed" | "refunded";

type Payment = {
  id: string;
  reference: string;
  customerName: string;
  customerPhone: string;
  enquiryId: string;
  amount: number;
  amountPaise: number;
  status: PaymentStatus;
  method: string | null;
  utr: string | null;
  scheduleLabel: string | null;
  scheduleSequence: number | null;
  reconciliationStatus: string;
  bankReference: string | null;
  reconciliationNotes: string | null;
  invoiceId: string | null;
  refundedPaise: number;
  pendingRefund: {
    id: string;
    amountPaise: number;
    reason: string;
    requestedBy: string | null;
  } | null;
  createdAt: string;
  confirmedAt: string | null;
};

const STATUSES = ["all", "review", "pending", "paid", "failed", "refunded"];

const LABELS: Record<PaymentStatus, string> = {
  pending: "Checkout opened",
  review: "Awaiting bank check",
  paid: "Paid",
  failed: "Not completed",
  refunded: "Refunded",
};

function formatINR(value: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(value);
}

export function AdminPayments() {
  const [payments, setPayments] = useState<Payment[]>([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Payment | null>(null);
  const [rejectNote, setRejectNote] = useState("");
  const [reconcileTarget, setReconcileTarget] = useState<Payment | null>(null);
  const [reconcileStatus, setReconcileStatus] = useState<"unreconciled" | "matched" | "discrepancy">("matched");
  const [bankRef, setBankRef] = useState("");
  const [reconcileNotes, setReconcileNotes] = useState("");
  const [refundTarget, setRefundTarget] = useState<Payment | null>(null);
  const [refundAmount, setRefundAmount] = useState("");
  const [refundReason, setRefundReason] = useState("");
  const [refundBankRef, setRefundBankRef] = useState("");
  const [refundMode, setRefundMode] = useState<"request" | "process" | "reject">("request");
  const [notice, setNotice] = useState("");
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const response = await fetch(`/api/admin/payments?status=${encodeURIComponent(filter)}`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as { payments?: Payment[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load payments.");
      setPayments(data.payments ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load payments.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  useLiveRefresh(() => load(true));

  const filtered = useMemo(() => {
    if (!search.trim()) return payments;
    const needle = search.trim().toLowerCase();
    return payments.filter(
      (payment) =>
        payment.reference.toLowerCase().includes(needle) ||
        payment.customerName.toLowerCase().includes(needle) ||
        payment.customerPhone.includes(needle) ||
        (payment.utr ?? "").toLowerCase().includes(needle) ||
        (payment.scheduleLabel ?? "").toLowerCase().includes(needle),
    );
  }, [payments, search]);

  const totals = useMemo(() => {
    return filtered.reduce(
      (acc, payment) => {
        if (payment.status === "paid") acc.paid += payment.amount;
        if (payment.status === "review") acc.review += payment.amount;
        if (payment.status === "pending") acc.pending += payment.amount;
        return acc;
      },
      { paid: 0, review: 0, pending: 0 },
    );
  }, [filtered]);

  async function decide(decision: "verified" | "rejected") {
    if (!selected) return;
    if (decision === "rejected" && !rejectNote.trim()) {
      setError("Add a reason before rejecting a payment.");
      return;
    }

    setDeciding(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/payments/${selected.id}/confirm`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          notes: decision === "rejected" ? rejectNote.trim() : undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not record the decision.");

      setSelected(null);
      setRejectNote("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not record the decision.");
    } finally {
      setDeciding(false);
    }
  }

  async function saveReconciliation() {
    if (!reconcileTarget) return;
    setDeciding(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/payments/${reconcileTarget.id}/reconcile`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reconciliationStatus: reconcileStatus,
          bankReference: bankRef.trim() || undefined,
          notes: reconcileNotes.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not update reconciliation.");
      setReconcileTarget(null);
      setBankRef("");
      setReconcileNotes("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update reconciliation.");
    } finally {
      setDeciding(false);
    }
  }

  async function submitRefund() {
    if (!refundTarget) return;
    setDeciding(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/payments/${refundTarget.id}/refund`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          refundMode === "request"
            ? {
                action: "request",
                amountRupees: refundAmount,
                reason: refundReason.trim(),
              }
            : refundMode === "process"
              ? {
                  action: "process",
                  refundId: refundTarget.pendingRefund?.id,
                  bankReference: refundBankRef.trim(),
                }
              : {
                  action: "reject",
                  refundId: refundTarget.pendingRefund?.id,
                  reason: refundReason.trim(),
                },
        ),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not process refund.");
      setNotice(
        refundMode === "request"
          ? "Refund request submitted for review by another finance operator."
          : refundMode === "process"
            ? "Refund processed with recorded evidence."
            : "Refund request rejected.",
      );
      setRefundTarget(null);
      setRefundAmount("");
      setRefundReason("");
      setRefundBankRef("");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not process refund.");
    } finally {
      setDeciding(false);
    }
  }

  return (
    <div>
      {notice ? <p role="status" className="text-success">{notice}</p> : null}
      <div className="row row-cards mb-3">
        <div className="col-sm-4">
          <div className="card card-sm">
            <div className="card-body">
              <div className="text-secondary">Collected (shown rows)</div>
              <div className="h2 mt-1 mb-0 tabular-nums">{formatINR(totals.paid)}</div>
            </div>
          </div>
        </div>
        <div className="col-sm-4">
          <div className="card card-sm">
            <div className="card-body">
              <div className="text-secondary">Awaiting bank check</div>
              <div className="h2 mt-1 mb-0 tabular-nums">{formatINR(totals.review)}</div>
            </div>
          </div>
        </div>
        <div className="col-sm-4">
          <div className="card card-sm">
            <div className="card-body">
              <div className="text-secondary">Checkout opened</div>
              <div className="h2 mt-1 mb-0 tabular-nums">{formatINR(totals.pending)}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="d-flex flex-wrap gap-2 mb-3">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search reference, customer, UTR, milestone…"
          className="form-control"
          style={{ maxWidth: 360 }}
        />
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="form-select"
          style={{ maxWidth: 220 }}
        >
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {status === "all" ? "All statuses" : LABELS[status as PaymentStatus]}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={loading}>
          Refresh
        </button>
      </div>

      {selected ? (
        <div className="card mb-3 border-primary">
          <div className="card-body">
            <div className="d-flex flex-wrap justify-content-between gap-2">
              <div>
                <h3 className="card-title mb-1">
                  {selected.reference} · {selected.scheduleLabel ?? "Payment"}
                </h3>
                <p className="text-secondary mb-0">
                  {selected.customerName} · {selected.customerPhone}
                </p>
              </div>
              <button type="button" className="btn btn-ghost-secondary" onClick={() => setSelected(null)}>
                Close
              </button>
            </div>

            <dl className="row mt-3 mb-0">
              <div className="col-sm-4">
                <dt className="text-secondary">Amount</dt>
                <dd className="h3 tabular-nums">{formatINR(selected.amount)}</dd>
              </div>
              <div className="col-sm-4">
                <dt className="text-secondary">UPI reference</dt>
                <dd className="font-monospace">{selected.utr || "—"}</dd>
              </div>
              <div className="col-sm-4">
                <dt className="text-secondary">Status</dt>
                <dd><StatusBadge status={selected.status} /></dd>
              </div>
            </dl>

            <p className="text-secondary mt-3">
              Check the receiving bank account for this exact amount and UPI reference before
              confirming. Confirming marks this milestone paid; the quotation converts only when
              every milestone is settled.
            </p>

            <label htmlFor="admin-payment-reject" className="form-label">
              Rejection reason (only needed if rejecting)
            </label>
            <input
              id="admin-payment-reject"
              className="form-control mb-2"
              value={rejectNote}
              onChange={(event) => setRejectNote(event.target.value)}
              placeholder="Amount not received / wrong reference"
            />

            <div className="d-flex flex-wrap gap-2">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => decide("verified")}
                disabled={deciding}
              >
                {deciding ? "Saving…" : "Confirm money received"}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                onClick={() => decide("rejected")}
                disabled={deciding}
              >
                Reject
              </button>
              <Link href={`/admin/enquiries/${selected.enquiryId}`} className="btn btn-secondary">
                Open quotation
              </Link>
            </div>
          </div>
        </div>
      ) : null}

      {reconcileTarget ? (
        <div className="card mb-3 border-info">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h3 className="card-title mb-0">
                Reconcile Payment · {reconcileTarget.reference} ({formatINR(reconcileTarget.amount)})
              </h3>
              <button
                type="button"
                className="btn btn-ghost-secondary"
                onClick={() => setReconcileTarget(null)}
              >
                Close
              </button>
            </div>
            <div className="row g-3">
              <div className="col-sm-4">
                <label className="form-label">Reconciliation Status</label>
                <select
                  className="form-select"
                  value={reconcileStatus}
                  onChange={(e) =>
                    setReconcileStatus(
                      e.target.value as "unreconciled" | "matched" | "discrepancy",
                    )
                  }
                >
                  <option value="matched">Matched with bank statement</option>
                  <option value="discrepancy">Discrepancy flagged</option>
                  <option value="unreconciled">Unreconciled</option>
                </select>
              </div>
              <div className="col-sm-4">
                <label className="form-label">Bank Statement Reference</label>
                <input
                  className="form-control"
                  value={bankRef}
                  onChange={(e) => setBankRef(e.target.value)}
                  placeholder="NEFT / IMPS / Statement Ref"
                />
              </div>
              <div className="col-sm-4">
                <label className="form-label">Reconciliation Notes</label>
                <input
                  className="form-control"
                  value={reconcileNotes}
                  onChange={(e) => setReconcileNotes(e.target.value)}
                  placeholder="Optional audit note"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={saveReconciliation}
              disabled={deciding}
              className="btn btn-primary mt-3"
            >
              {deciding ? "Saving…" : "Save Reconciliation"}
            </button>
          </div>
        </div>
      ) : null}

      {refundTarget ? (
        <div className="card mb-3 border-danger">
          <div className="card-body">
            <div className="d-flex justify-content-between align-items-center mb-3">
              <h3 className="card-title mb-0">
                {refundMode === "request" ? "Request Refund" : refundMode === "process" ? "Process Refund" : "Reject Refund"} · {refundTarget.reference}
              </h3>
              <button
                type="button"
                className="btn btn-ghost-secondary"
                onClick={() => setRefundTarget(null)}
              >
                Close
              </button>
            </div>
            <div className="row g-3">
              {refundMode === "request" ? (
                <>
                  <div className="col-sm-4">
                    <label className="form-label">Refund Amount (₹)</label>
                    <input type="number" step="0.01" min="1" className="form-control" value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} />
                  </div>
                  <div className="col-sm-8">
                    <label className="form-label">Reason</label>
                    <input className="form-control" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Scope reduction / cancellation" />
                  </div>
                </>
              ) : refundMode === "process" ? (
                <>
                  <div className="col-sm-4">
                    <label className="form-label">Requested amount</label>
                    <p className="form-control-plaintext">{formatINR((refundTarget.pendingRefund?.amountPaise ?? 0) / 100)}</p>
                  </div>
                  <div className="col-sm-4">
                    <label className="form-label">Requested by</label>
                    <p className="form-control-plaintext">{refundTarget.pendingRefund?.requestedBy ?? "Unknown"}</p>
                  </div>
                  <div className="col-sm-4">
                    <label className="form-label">Bank / Gateway Refund Ref</label>
                    <input className="form-control" value={refundBankRef} onChange={(e) => setRefundBankRef(e.target.value)} placeholder="Required UTR / refund ID" />
                  </div>
                  <p className="col-12 text-secondary mb-0">{refundTarget.pendingRefund?.reason}</p>
                </>
              ) : (
                <div className="col-12">
                  <label className="form-label">Rejection reason</label>
                  <input className="form-control" value={refundReason} onChange={(e) => setRefundReason(e.target.value)} placeholder="Explain why this request is rejected" />
                  <p className="mt-2 mb-0 text-secondary">Requested by {refundTarget.pendingRefund?.requestedBy ?? "Unknown"}</p>
                </div>
              )}
            </div>
            <button
              type="button"
              onClick={submitRefund}
              disabled={deciding}
              className={`btn ${refundMode === "reject" ? "btn-secondary" : "btn-danger"} mt-3`}
            >
              {deciding ? "Saving…" : refundMode === "request" ? "Submit Refund Request" : refundMode === "process" ? "Confirm Refund with Evidence" : "Reject Request"}
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p role="alert" className="text-danger">{error}</p> : null}

      {loading ? (
        <p className="text-secondary">Loading payments…</p>
      ) : filtered.length === 0 ? (
        <div className="card">
          <div className="card-body text-secondary">No payments match this view.</div>
        </div>
      ) : (
        <div className="card">
          <div className="table-responsive">
            <table className="table table-vcenter card-table">
              <thead>
                <tr>
                  <th>Quotation</th>
                  <th>Customer</th>
                  <th>Milestone</th>
                  <th className="text-end">Amount</th>
                  <th>UPI reference</th>
                  <th>Status</th>
                  <th>Reconciliation</th>
                  <th>Started</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((payment) => (
                  <tr key={payment.id}>
                    <td className="font-monospace">{payment.reference}</td>
                    <td>
                      {payment.customerName}
                      <br />
                      <span className="text-secondary">{payment.customerPhone}</span>
                    </td>
                    <td>
                      {payment.scheduleLabel ?? "—"}
                      {payment.scheduleSequence ? (
                        <span className="text-secondary"> · #{payment.scheduleSequence}</span>
                      ) : null}
                    </td>
                    <td className="text-end tabular-nums">
                      {formatINR(payment.amount)}
                      {payment.refundedPaise > 0 ? (
                        <div className="text-danger small">
                          Refunded: {formatINR(payment.refundedPaise / 100)}
                        </div>
                      ) : null}
                    </td>
                    <td className="font-monospace">{payment.utr || "—"}</td>
                    <td><StatusBadge status={payment.status} /></td>
                    <td>
                      <span className="badge bg-secondary-lt">
                        {payment.reconciliationStatus}
                      </span>
                      {payment.bankReference ? (
                        <div className="small text-secondary font-monospace">
                          {payment.bankReference}
                        </div>
                      ) : null}
                    </td>
                    <td>{new Date(payment.createdAt).toLocaleDateString()}</td>
                    <td>
                      <div className="d-flex flex-wrap gap-1">
                        {payment.status === "review" || payment.status === "pending" ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              setSelected(payment);
                              setRejectNote("");
                              setError("");
                            }}
                          >
                            Review
                          </button>
                        ) : null}
                        {payment.pendingRefund ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger"
                              onClick={() => {
                                setRefundMode("process");
                                setRefundTarget(payment);
                                setRefundAmount((payment.pendingRefund!.amountPaise / 100).toFixed(2));
                                setRefundReason(payment.pendingRefund!.reason);
                                setRefundBankRef("");
                              }}
                            >
                              Process refund request
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-secondary"
                              onClick={() => {
                                setRefundMode("reject");
                                setRefundTarget(payment);
                                setRefundReason("");
                                setRefundBankRef("");
                              }}
                            >
                              Reject request
                            </button>
                          </>
                        ) : null}
                        {payment.status === "paid" && !payment.pendingRefund ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-info"
                              onClick={() => {
                                setReconcileTarget(payment);
                                setReconcileStatus(
                                  (payment.reconciliationStatus as
                                    | "unreconciled"
                                    | "matched"
                                    | "discrepancy") || "matched",
                                );
                                setBankRef(payment.bankReference ?? "");
                                setReconcileNotes(payment.reconciliationNotes ?? "");
                              }}
                            >
                              Reconcile
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm btn-outline-danger"
                              onClick={() => {
                                const remaining =
                                  (payment.amountPaise - payment.refundedPaise) / 100;
                                setRefundMode("request");
                                setRefundTarget(payment);
                                setRefundAmount(remaining.toFixed(2));
                                setRefundReason("");
                                setRefundBankRef("");
                              }}
                            >
                              Refund
                            </button>
                          </>
                        ) : null}
                        {payment.invoiceId ? (
                          <Link
                            href={`/invoices/${payment.invoiceId}`}
                            target="_blank"
                            className="btn btn-sm btn-outline-secondary"
                          >
                            Receipt
                          </Link>
                        ) : null}
                        <Link
                          href={`/admin/enquiries/${payment.enquiryId}`}
                          className="btn btn-sm btn-secondary"
                        >
                          Open
                        </Link>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
