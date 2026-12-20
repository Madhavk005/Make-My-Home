"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Pagination, formatDate } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type Row = {
  id: string;
  actorEmail: string | null;
  action: string;
  entityType: string | null;
  entityId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
};

const PAGE_SIZE = 25;

export function AuditLogManager() {
  const [items, setItems] = useState<Row[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [action, setAction] = useState("");
  const [entityType, setEntityType] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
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
      if (action.trim()) params.set("action", action.trim());
      if (entityType.trim()) params.set("entityType", entityType.trim());
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      const response = await fetch(`/api/admin/audit-logs?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: Row[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load audit logs.");
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load audit logs.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, action, entityType, from, to]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  return (
    <>
      <ErrorAlert message={error} />
      <div className="admin-toolbar">
        <input className="form-control" placeholder="Search actor, action, entity id..." value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <input className="form-control" placeholder="Action (e.g. update_customer)" value={action}
          onChange={(e) => { setAction(e.target.value); setPage(1); }} />
        <input className="form-control" placeholder="Entity (customer, project...)" value={entityType}
          onChange={(e) => { setEntityType(e.target.value); setPage(1); }} />
        <input type="date" className="form-control" value={from} aria-label="From date"
          onChange={(e) => { setFrom(e.target.value); setPage(1); }} />
        <input type="date" className="form-control" value={to} aria-label="To date"
          onChange={(e) => { setTo(e.target.value); setPage(1); }} />
      </div>
      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Actor</th>
                <th>Action</th>
                <th>Entity</th>
                <th>Entity ID</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody>
              {loading ? <EmptyRow colSpan={6} label="Loading audit logs…" /> : items.length === 0 ? (
                <EmptyRow colSpan={6} label="No audit entries match your filters." />
              ) : items.map((row) => (
                <tr key={row.id}>
                  <td className="small text-secondary text-nowrap">{formatDate(row.createdAt, true)}</td>
                  <td className="small">{row.actorEmail ?? "system"}</td>
                  <td><span className="badge bg-blue-lt">{row.action.replace(/_/g, " ")}</span></td>
                  <td>{row.entityType ?? "—"}</td>
                  <td className="small font-monospace">{row.entityId ? `${row.entityId.slice(0, 8)}…` : "—"}</td>
                  <td className="small text-secondary" style={{ maxWidth: 320 }}>
                    <span className="d-inline-block text-truncate" style={{ maxWidth: "100%" }}>
                      {row.details && Object.keys(row.details).length > 0 ? JSON.stringify(row.details) : "—"}
                    </span>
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
