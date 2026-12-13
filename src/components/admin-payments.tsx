"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "./admin/status-badge";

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
  const [deciding, setDeciding] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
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
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [load]);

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

  return (
    <div>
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
        <button type="button" className="btn btn-secondary" onClick={load} disabled={loading}>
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
                    <td className="text-end tabular-nums">{formatINR(payment.amount)}</td>
                    <td className="font-monospace">{payment.utr || "—"}</td>
                    <td><StatusBadge status={payment.status} /></td>
                    <td>{new Date(payment.createdAt).toLocaleDateString()}</td>
                    <td>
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
                      ) : (
                        <Link
                          href={`/admin/enquiries/${payment.enquiryId}`}
                          className="btn btn-sm btn-secondary"
                        >
                          Open
                        </Link>
                      )}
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
