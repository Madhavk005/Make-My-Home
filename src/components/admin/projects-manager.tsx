"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Pagination, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type Row = {
  id: string;
  projectCode: string;
  title: string;
  status: string;
  orderReference: string | null;
  customerName: string | null;
  customerPhone: string | null;
  startDate: string | null;
  estimatedEndDate: string | null;
  assignedManagerEmail: string | null;
  budgetPaise: number;
  spentPaise: number;
  progressPercent: number;
  milestoneCount: number;
  completedMilestones: number;
  openTasks: number;
  delayed: boolean;
  updatedAt: string;
};

const STATUSES = ["order_confirmed", "planning", "in_progress", "on_hold", "completed", "cancelled"];
const PAGE_SIZE = 20;

export function ProjectsManager() {
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(""); }
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      const response = await fetch(`/api/admin/projects/list?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: Row[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load projects.");
      setItems(data.items ?? []); setTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load projects.");
    } finally { if (!silent) setLoading(false); }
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
        <input className="form-control" placeholder="Search project code, title, customer..." value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <select className="form-select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status">
          <option value="">All statuses</option>
          {STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
        </select>
      </div>
      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Project</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Progress</th>
                <th>Milestones</th>
                <th>Budget / Spent</th>
                <th>Timeline</th>
                <th>Manager</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? <EmptyRow colSpan={9} label="Loading projects…" /> : items.length === 0 ? (
                <EmptyRow colSpan={9} label="No projects match your filters." />
              ) : items.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link href={`/admin/projects/${row.id}`} className="fw-semibold text-decoration-none">{row.title}</Link>
                    <div className="small text-secondary font-monospace">{row.projectCode}{row.orderReference ? ` · ${row.orderReference}` : ""}</div>
                  </td>
                  <td>
                    <div>{row.customerName ?? "—"}</div>
                    <div className="small text-secondary">{row.customerPhone ?? "—"}</div>
                  </td>
                  <td>
                    <span className={`badge ${row.status === "completed" ? "bg-green-lt" : row.status === "cancelled" ? "bg-red-lt" : "bg-blue-lt"}`}>{row.status.replace(/_/g, " ")}</span>
                    {row.delayed ? <span className="badge bg-red-lt ms-1">Delayed</span> : null}
                  </td>
                  <td style={{ minWidth: 120 }}>
                    <div className="d-flex justify-content-between small mb-1"><span>{row.progressPercent}%</span></div>
                    <div className="admin-progress"><span style={{ width: `${row.progressPercent}%` }} /></div>
                  </td>
                  <td className="small">
                    {row.completedMilestones} / {row.milestoneCount}
                    <div className="text-secondary">{row.openTasks} open tasks</div>
                  </td>
                  <td className="small">
                    <div>{formatMoney(row.budgetPaise)}</div>
                    <div className="text-secondary">{formatMoney(row.spentPaise)} spent</div>
                  </td>
                  <td className="small">
                    <div>{row.startDate ?? "—"}</div>
                    <div className="text-secondary">→ {row.estimatedEndDate ?? "—"}</div>
                  </td>
                  <td className="small">{row.assignedManagerEmail ?? "—"}</td>
                  <td className="text-end">
                    <Link href={`/admin/projects/${row.id}`} className="btn btn-sm btn-outline-secondary">Workspace</Link>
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
