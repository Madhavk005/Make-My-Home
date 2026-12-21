"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Pagination, formatDate, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type Row = {
  id: string;
  quotationNumber: string;
  enquiryId: string;
  enquiryReference: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  serviceName: string | null;
  status: string;
  customerDecision: string | null;
  validUntil: string | null;
  versionNumber: number;
  totalPaise: number;
  createdAt: string;
  updatedAt: string;
};

const STATUSES = ["draft", "sent", "viewed", "approved", "rejected", "expired", "superseded"];
const PAGE_SIZE = 20;

function statusTone(status: string): string {
  if (status === "approved") return "bg-green-lt";
  if (status === "rejected" || status === "expired") return "bg-red-lt";
  if (status === "sent" || status === "viewed") return "bg-blue-lt";
  return "bg-secondary-lt";
}

export function QuotationsManager() {
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      const response = await fetch(`/api/admin/quotations?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: Row[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load quotations.");
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load quotations.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, status]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  return (
    <>
      <ErrorAlert message={error} />
      <div className="admin-toolbar">
        <input className="form-control" placeholder="Search quotation, customer, phone..." value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <select className="form-select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status">
          <option value="">All statuses</option>
          {STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
      </div>
      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Quotation</th>
                <th>Enquiry</th>
                <th>Customer</th>
                <th>Service</th>
                <th>Version</th>
                <th>Total</th>
                <th>Status</th>
                <th>Valid until</th>
                <th>Updated</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? <EmptyRow colSpan={10} label="Loading quotations…" /> : items.length === 0 ? (
                <EmptyRow colSpan={10} label="No quotations match your filters." />
              ) : items.map((row) => (
                <tr key={row.id}>
                  <td className="font-monospace fw-semibold">{row.quotationNumber}</td>
                  <td className="font-monospace">
                    <Link href={`/admin/enquiries/${row.enquiryId}`}>{row.enquiryReference}</Link>
                  </td>
                  <td>
                    <div className="fw-semibold">{row.customerName}</div>
                    <div className="small text-secondary">{row.customerPhone}</div>
                  </td>
                  <td>{row.serviceName ?? "—"}</td>
                  <td>v{row.versionNumber}</td>
                  <td className="fw-semibold">{formatMoney(row.totalPaise)}</td>
                  <td><span className={`badge ${statusTone(row.status)}`}>{row.status}</span></td>
                  <td className="small">{row.validUntil ?? "—"}</td>
                  <td className="small text-secondary">{formatDate(row.updatedAt, true)}</td>
                  <td className="text-end">
                    <Link href={`/admin/enquiries/${row.enquiryId}`} className="btn btn-sm btn-outline-secondary">Open enquiry</Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
    </>
  );
}
