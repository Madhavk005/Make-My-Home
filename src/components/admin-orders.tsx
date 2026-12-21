"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { StatusBadge } from "./admin/status-badge";
import {
  canAdminTransitionOrder,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
} from "@/lib/order-core";
import { useLiveRefresh } from "./admin/live-refresh";

type OrderSummary = {
  id: string;
  reference: string;
  status: string;
  amount: number;
  paidPaise: number;
  refundedPaise: number;
  createdAt: string;
  updatedAt: string;
  enquiryId: string | null;
  enquiryReference: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  serviceName: string | null;
  projectId: string | null;
  projectCode: string | null;
  projectStatus: string | null;
};

type OrderDetail = OrderSummary & {
  gatewayOrderId: string | null;
  payments: Array<{
    id: string;
    status: string;
    gatewayStatus: string | null;
    amountPaise: number;
    utr: string | null;
    method: string | null;
    createdAt: string;
    confirmedAt: string | null;
    confirmedBy: string | null;
    reconciliationStatus: string;
  }>;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    docType: string;
    totalPaise: number;
    paidPaise: number;
    issuedAt: string;
  }>;
  refunds: Array<{
    id: string;
    paymentId: string;
    amountPaise: number;
    status: string;
    reason: string;
    createdAt: string;
    processedAt: string | null;
  }>;
  schedules: Array<{
    id: string;
    sequence: number;
    label: string;
    amountPaise: number;
    status: string;
    dueDate: string | null;
    enabledAt: string | null;
  }>;
};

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

const MUTABLE_STATUSES = ["processing", "fulfilled", "cancelled"] as const;

export function AdminOrders() {
  const [orders, setOrders] = useState<OrderSummary[]>([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<OrderDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const response = await fetch(
        `/api/admin/orders?status=${encodeURIComponent(filter)}`,
        { cache: "no-store" },
      );
      const data = (await response.json().catch(() => ({}))) as {
        orders?: OrderSummary[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load orders.");
      setOrders(data.orders ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load orders.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  useLiveRefresh(() => load(true));

  async function openOrder(orderId: string) {
    setDetailLoading(true);
    setError("");
    setNotice("");
    setNote("");
    try {
      const response = await fetch(`/api/admin/orders/${orderId}`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as {
        order?: OrderDetail;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load the order.");
      setDetail(data.order ?? null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the order.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function updateStatus(toStatus: string) {
    if (!detail) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/orders/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toStatus, note: note.trim() || undefined }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        order?: OrderDetail;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not update the order.");
      if (data.order) setDetail(data.order);
      setNote("");
      setNotice(`Order marked ${ORDER_STATUS_LABELS[toStatus as keyof typeof ORDER_STATUS_LABELS]}.`);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the order.");
    } finally {
      setSaving(false);
    }
  }

  const filtered = useMemo(() => {
    if (!search.trim()) return orders;
    const needle = search.trim().toLowerCase();
    return orders.filter(
      (order) =>
        order.reference.toLowerCase().includes(needle) ||
        (order.enquiryReference ?? "").toLowerCase().includes(needle) ||
        (order.customerName ?? "").toLowerCase().includes(needle) ||
        (order.customerPhone ?? "").includes(needle) ||
        (order.serviceName ?? "").toLowerCase().includes(needle) ||
        (order.projectCode ?? "").toLowerCase().includes(needle),
    );
  }, [orders, search]);

  return (
    <div>
      {notice ? <p role="status" className="text-success">{notice}</p> : null}

      <div className="d-flex flex-wrap gap-2 mb-3">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search order, enquiry, customer, project…"
          className="form-control"
          style={{ maxWidth: 380 }}
        />
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="form-select"
          style={{ maxWidth: 220 }}
        >
          <option value="all">All statuses</option>
          {ORDER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {ORDER_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={loading}>
          Refresh
        </button>
      </div>

      {error ? <p role="alert" className="text-danger">{error}</p> : null}

      {detailLoading ? <p className="text-secondary">Loading order details…</p> : null}

      {detail ? (
        <div className="card mb-3 border-primary">
          <div className="card-body">
            <div className="d-flex flex-wrap justify-content-between gap-2">
              <div>
                <h3 className="card-title mb-1">
                  Order {detail.reference} · {detail.serviceName ?? "Home project"}
                </h3>
                <p className="text-secondary mb-0">
                  {detail.customerName ?? "Customer"} · {detail.customerPhone ?? "—"}
                  {detail.enquiryReference ? ` · Enquiry ${detail.enquiryReference}` : ""}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost-secondary"
                onClick={() => setDetail(null)}
              >
                Close
              </button>
            </div>

            <dl className="row mt-3 mb-0">
              <div className="col-sm-3">
                <dt className="text-secondary">Status</dt>
                <dd>
                  <StatusBadge status={detail.status} />
                </dd>
              </div>
              <div className="col-sm-3">
                <dt className="text-secondary">Order value</dt>
                <dd className="h3 tabular-nums">{formatINR(Math.round(detail.amount * 100))}</dd>
              </div>
              <div className="col-sm-3">
                <dt className="text-secondary">Verified paid</dt>
                <dd className="h3 tabular-nums text-success">{formatINR(detail.paidPaise)}</dd>
              </div>
              <div className="col-sm-3">
                <dt className="text-secondary">Refunded</dt>
                <dd className="h3 tabular-nums">{formatINR(detail.refundedPaise)}</dd>
              </div>
            </dl>

            {detail.projectId ? (
              <p className="mt-3 mb-0">
                Project:{" "}
                <Link href="/admin/projects" className="font-monospace">
                  {detail.projectCode}
                </Link>{" "}
                <span className="badge bg-blue-lt">{detail.projectStatus}</span>
              </p>
            ) : null}

            <div className="row g-3 mt-3">
              <div className="col-lg-6">
                <h4 className="mb-2">Payment milestones</h4>
                <div className="table-responsive">
                  <table className="table table-sm card-table">
                    <thead>
                      <tr>
                        <th>#</th>
                        <th>Label</th>
                        <th className="text-end">Amount</th>
                        <th>Status</th>
                        <th>Enabled</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.schedules.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="text-secondary">No milestones.</td>
                        </tr>
                      ) : (
                        detail.schedules.map((schedule) => (
                          <tr key={schedule.id}>
                            <td>{schedule.sequence}</td>
                            <td>{schedule.label}</td>
                            <td className="text-end tabular-nums">
                              {formatINR(schedule.amountPaise)}
                            </td>
                            <td><StatusBadge status={schedule.status} /></td>
                            <td>{schedule.enabledAt ? formatDate(schedule.enabledAt) : "Not yet"}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="col-lg-6">
                <h4 className="mb-2">Payment attempts</h4>
                <div className="table-responsive">
                  <table className="table table-sm card-table">
                    <thead>
                      <tr>
                        <th>Status</th>
                        <th className="text-end">Amount</th>
                        <th>UTR</th>
                        <th>Confirmed</th>
                      </tr>
                    </thead>
                    <tbody>
                      {detail.payments.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="text-secondary">No payment attempts.</td>
                        </tr>
                      ) : (
                        detail.payments.map((payment) => (
                          <tr key={payment.id}>
                            <td><StatusBadge status={payment.status} /></td>
                            <td className="text-end tabular-nums">
                              {formatINR(payment.amountPaise)}
                            </td>
                            <td className="font-monospace">{payment.utr ?? "—"}</td>
                            <td>{formatDate(payment.confirmedAt)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            <div className="row g-3 mt-2">
              <div className="col-lg-6">
                <h4 className="mb-2">Invoices & receipts</h4>
                {detail.invoices.length === 0 ? (
                  <p className="text-secondary">No receipts issued yet.</p>
                ) : (
                  <ul className="list-unstyled space-y-1">
                    {detail.invoices.map((invoice) => (
                      <li key={invoice.id} className="d-flex justify-content-between border-bottom py-1">
                        <Link
                          href={`/invoices/${invoice.id}`}
                          target="_blank"
                          className="font-monospace"
                        >
                          {invoice.invoiceNumber}
                        </Link>
                        <span className="text-secondary">
                          {invoice.docType} · {formatINR(invoice.paidPaise)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <div className="col-lg-6">
                <h4 className="mb-2">Refunds</h4>
                {detail.refunds.length === 0 ? (
                  <p className="text-secondary">No refunds recorded.</p>
                ) : (
                  <ul className="list-unstyled space-y-1">
                    {detail.refunds.map((refund) => (
                      <li key={refund.id} className="d-flex justify-content-between border-bottom py-1">
                        <span>
                          {formatINR(refund.amountPaise)} · {refund.reason}
                        </span>
                        <span className="badge bg-secondary-lt">{refund.status}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <div className="mt-4 border-top pt-3">
              <label htmlFor="order-status-note" className="form-label">
                Status note (optional, recorded in project/order audit history)
              </label>
              <input
                id="order-status-note"
                className="form-control mb-2"
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Example: structure completed, moved to finishing stage"
              />
              <div className="d-flex flex-wrap gap-2">
                {MUTABLE_STATUSES.map((toStatus) => {
                  const decision = canAdminTransitionOrder({
                    from: detail.status,
                    to: toStatus,
                    paidPaise: detail.paidPaise,
                  });
                  if (!decision.allowed) return null;
                  return (
                    <button
                      key={toStatus}
                      type="button"
                      className={`btn ${
                        toStatus === "cancelled" ? "btn-outline-danger" : "btn-primary"
                      }`}
                      disabled={saving}
                      onClick={() => updateStatus(toStatus)}
                    >
                      {saving ? "Saving…" : `Mark ${ORDER_STATUS_LABELS[toStatus]}`}
                    </button>
                  );
                })}
                {detail.enquiryId ? (
                  <Link
                    href={`/admin/enquiries/${detail.enquiryId}`}
                    className="btn btn-secondary"
                  >
                    Open enquiry
                  </Link>
                ) : null}
              </div>
              <p className="text-secondary small mt-2 mb-0">
                Payment status changes are handled from the Payments screen. Cancelling is
                blocked once verified money exists — use a refund instead.
              </p>
            </div>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="text-secondary">Loading orders…</p>
      ) : filtered.length === 0 ? (
        <div className="card">
          <div className="card-body text-secondary">No orders match this view.</div>
        </div>
      ) : (
        <div className="card">
          <div className="table-responsive">
            <table className="table table-vcenter card-table">
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Customer</th>
                  <th>Service</th>
                  <th>Project</th>
                  <th className="text-end">Order value</th>
                  <th className="text-end">Paid</th>
                  <th>Status</th>
                  <th>Created</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((order) => (
                  <tr key={order.id}>
                    <td className="font-monospace">
                      {order.reference}
                      {order.enquiryReference ? (
                        <div className="small text-secondary">{order.enquiryReference}</div>
                      ) : null}
                    </td>
                    <td>
                      {order.customerName ?? "—"}
                      <div className="small text-secondary">{order.customerPhone ?? ""}</div>
                    </td>
                    <td>{order.serviceName ?? "—"}</td>
                    <td className="font-monospace">
                      {order.projectCode ?? "—"}
                      {order.projectStatus ? (
                        <div className="small text-secondary">{order.projectStatus}</div>
                      ) : null}
                    </td>
                    <td className="text-end tabular-nums">
                      {new Intl.NumberFormat("en-IN", {
                        style: "currency",
                        currency: "INR",
                        maximumFractionDigits: 2,
                      }).format(order.amount)}
                    </td>
                    <td className="text-end tabular-nums">{formatINR(order.paidPaise)}</td>
                    <td><StatusBadge status={order.status} /></td>
                    <td>{new Date(order.createdAt).toLocaleDateString()}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => openOrder(order.id)}
                      >
                        Open
                      </button>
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
