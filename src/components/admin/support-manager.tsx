"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Pagination, Tabs, formatDate } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type TicketRow = {
  id: string;
  ticketNumber: string;
  customerId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  subject: string;
  description: string;
  category: string;
  priority: string;
  status: string;
  assignedTo: string | null;
  resolvedAt: string | null;
  createdAt: string;
  noteCount: number;
};

type TicketDetail = {
  ticket: TicketRow & { customerEmail?: string | null; updatedAt: string };
  notes: Array<{ id: string; note: string; isInternal: boolean; createdBy: string | null; createdAt: string }>;
};

type FeedbackRow = {
  id: string;
  customerId: string | null;
  customerName: string | null;
  orderId: string | null;
  rating: number;
  comment: string | null;
  createdAt: string;
};

const STATUSES = ["open", "in_progress", "waiting_customer", "resolved", "closed"];
const PRIORITIES = ["low", "normal", "high", "urgent"];
const CATEGORIES = ["general", "quotation", "order", "payment", "project", "service", "complaint", "other"];
const PAGE_SIZE = 20;
const emptyTicket = { subject: "", description: "", category: "general", priority: "normal", assignedTo: "", customerId: "" };

const priorityTone: Record<string, string> = {
  urgent: "bg-red-lt", high: "bg-orange-lt", normal: "bg-blue-lt", low: "bg-secondary-lt",
};

export function SupportManager({ canWrite }: { canWrite: boolean }) {
  const [tab, setTab] = useState("tickets");
  const [items, setItems] = useState<TicketRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [createOpen, setCreateOpen] = useState(false);
  const [createForm, setCreateForm] = useState(emptyTicket);
  const [detail, setDetail] = useState<TicketDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");
  const [feedback, setFeedback] = useState<FeedbackRow[]>([]);
  const [feedbackTotal, setFeedbackTotal] = useState(0);
  const [feedbackPage, setFeedbackPage] = useState(1);

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      if (priority) params.set("priority", priority);
      const response = await fetch(`/api/admin/support/tickets?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: TicketRow[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load tickets.");
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load tickets.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, status, priority]);

  const loadFeedback = useCallback(async () => {
    try {
      const response = await fetch(`/api/admin/support/feedback?page=${feedbackPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: FeedbackRow[]; total?: number };
      if (response.ok) { setFeedback(data.items ?? []); setFeedbackTotal(data.total ?? 0); }
    } catch { /* ignore */ }
  }, [feedbackPage]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useEffect(() => {
    if (tab !== "feedback") return;
    const timer = window.setTimeout(loadFeedback, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadFeedback]);

  useLiveRefresh(() => {
    const jobs: Array<Promise<unknown>> = [load(true)];
    if (tab === "feedback") jobs.push(loadFeedback());
    return Promise.all(jobs).then(() => undefined);
  });

  async function openDetail(id: string) {
    setDetailLoading(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/support/tickets/${id}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as TicketDetail & { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load ticket.");
      setDetail(data);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load ticket.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function createTicket(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch("/api/admin/support/tickets", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...createForm, customerId: createForm.customerId.trim() || null }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string; ticketNumber?: string };
      if (!response.ok) throw new Error(payload.error || "Could not create ticket.");
      setCreateOpen(false);
      setCreateForm(emptyTicket);
      setNotice(`Ticket created${payload.ticketNumber ? ` · ${payload.ticketNumber}` : ""}.`);
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not create ticket.");
    } finally {
      setSaving(false);
    }
  }

  async function updateTicket(patch: Record<string, unknown>) {
    if (!detail) return;
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/support/tickets/${detail.ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not update ticket.");
      setNotice("Ticket updated.");
      await openDetail(detail.ticket.id);
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not update ticket.");
    } finally {
      setSaving(false);
    }
  }

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    if (!detail) return;
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/support/tickets/${detail.ticket.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_note", note }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not add note.");
      setNote("");
      await openDetail(detail.ticket.id);
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not add note.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "tickets", label: "Support tickets" },
          { key: "feedback", label: "Customer feedback" },
        ]}
      />

      {tab === "tickets" ? (
        <>
          <div className="admin-toolbar">
            <input className="form-control" placeholder="Search ticket, subject, customer..." value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            <select className="form-select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status">
              <option value="">All statuses</option>
              {STATUSES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
            </select>
            <select className="form-select" value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }} aria-label="Filter by priority">
              <option value="">All priorities</option>
              {PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
            {canWrite ? (
              <button type="button" className="btn btn-primary ms-auto" onClick={() => { setCreateForm(emptyTicket); setModalError(""); setCreateOpen(true); }}>
                New ticket
              </button>
            ) : null}
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Customer</th>
                    <th>Category</th>
                    <th>Priority</th>
                    <th>Status</th>
                    <th>Assignee</th>
                    <th>Created</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading ? <EmptyRow colSpan={8} label="Loading tickets…" /> : items.length === 0 ? (
                    <EmptyRow colSpan={8} label="No tickets match your filters." />
                  ) : items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="fw-semibold font-monospace small">{row.ticketNumber}</div>
                        <div className="small">{row.subject}</div>
                      </td>
                      <td>
                        <div>{row.customerName ?? "—"}</div>
                        <div className="small text-secondary">{row.customerPhone ?? "—"}</div>
                      </td>
                      <td>{row.category}</td>
                      <td><span className={`badge ${priorityTone[row.priority] ?? "bg-secondary-lt"}`}>{row.priority}</span></td>
                      <td><span className={`badge ${row.status === "open" ? "bg-blue-lt" : row.status === "resolved" || row.status === "closed" ? "bg-green-lt" : "bg-yellow-lt"}`}>{row.status.replace(/_/g, " ")}</span></td>
                      <td className="small">{row.assignedTo ?? "Unassigned"}</td>
                      <td className="small text-secondary">{formatDate(row.createdAt)}</td>
                      <td className="text-end">
                        <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openDetail(row.id)}>
                          {detailLoading ? "Loading…" : "Open"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
        </>
      ) : (
        <>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead><tr><th>Customer</th><th>Rating</th><th>Comment</th><th>Submitted</th></tr></thead>
                <tbody>
                  {feedback.length === 0 ? <EmptyRow colSpan={4} label="No feedback submitted yet." /> : feedback.map((row) => (
                    <tr key={row.id}>
                      <td>{row.customerName ?? "—"}</td>
                      <td><span className="badge bg-yellow-lt">{row.rating} / 5</span></td>
                      <td className="small">{row.comment ?? "—"}</td>
                      <td className="small text-secondary">{formatDate(row.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={feedbackPage} pageSize={PAGE_SIZE} total={feedbackTotal} onPage={setFeedbackPage} />
        </>
      )}

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New support ticket"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setCreateOpen(false)}>Cancel</button>
            <button type="submit" form="ticket-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Create ticket"}</button>
          </>
        }
      >
        <form id="ticket-form" onSubmit={createTicket} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12">
            <label className="form-label" htmlFor="t-subject">Subject</label>
            <input id="t-subject" className="form-control" required minLength={3} maxLength={200}
              value={createForm.subject} onChange={(e) => setCreateForm({ ...createForm, subject: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="t-desc">Description</label>
            <textarea id="t-desc" className="form-control" rows={4} required minLength={5} maxLength={8000}
              value={createForm.description} onChange={(e) => setCreateForm({ ...createForm, description: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="t-category">Category</label>
            <select id="t-category" className="form-select" value={createForm.category}
              onChange={(e) => setCreateForm({ ...createForm, category: e.target.value })}>
              {CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="t-priority">Priority</label>
            <select id="t-priority" className="form-select" value={createForm.priority}
              onChange={(e) => setCreateForm({ ...createForm, priority: e.target.value })}>
              {PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="t-assignee">Assignee (email)</label>
            <input id="t-assignee" className="form-control" value={createForm.assignedTo}
              onChange={(e) => setCreateForm({ ...createForm, assignedTo: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="t-customer">Customer ID (optional)</label>
            <input id="t-customer" className="form-control font-monospace" placeholder="UUID"
              value={createForm.customerId} onChange={(e) => setCreateForm({ ...createForm, customerId: e.target.value })} />
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(detail)}
        onClose={() => setDetail(null)}
        title={detail ? `${detail.ticket.ticketNumber} · ${detail.ticket.subject}` : "Ticket"}
        size="lg"
        footer={
          <button type="button" className="btn btn-outline-secondary" onClick={() => setDetail(null)}>Close</button>
        }
      >
        {detail ? (
          <div className="d-flex flex-column gap-3">
            <ErrorAlert message={modalError} />
            <div className="p-3 bg-light rounded-3">
              <div className="small text-secondary mb-1">
                {detail.ticket.customerName ?? "No customer"} · {detail.ticket.customerPhone ?? "—"} · {formatDate(detail.ticket.createdAt, true)}
              </div>
              <p className="mb-0" style={{ whiteSpace: "pre-wrap" }}>{detail.ticket.description}</p>
            </div>
            <div className="row g-2">
              <div className="col-md-4">
                <label className="form-label" htmlFor="d-status">Status</label>
                <select id="d-status" className="form-select" disabled={!canWrite} value={detail.ticket.status}
                  onChange={(e) => updateTicket({ status: e.target.value })}>
                  {STATUSES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label" htmlFor="d-priority">Priority</label>
                <select id="d-priority" className="form-select" disabled={!canWrite} value={detail.ticket.priority}
                  onChange={(e) => updateTicket({ priority: e.target.value })}>
                  {PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div className="col-md-4">
                <label className="form-label" htmlFor="d-category">Category</label>
                <select id="d-category" className="form-select" disabled={!canWrite} value={detail.ticket.category}
                  onChange={(e) => updateTicket({ category: e.target.value })}>
                  {CATEGORIES.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
            </div>
            <div>
              <div className="fw-semibold small mb-2">Activity notes</div>
              {detail.notes.length === 0 ? <div className="text-secondary small">No notes yet.</div> : (
                <div className="d-flex flex-column gap-2 mb-2">
                  {detail.notes.map((item) => (
                    <div key={item.id} className="p-2 border rounded-3 small">
                      <div className="text-secondary">{formatDate(item.createdAt, true)} · {item.createdBy ?? "system"}{item.isInternal ? " · internal" : ""}</div>
                      <div style={{ whiteSpace: "pre-wrap" }}>{item.note}</div>
                    </div>
                  ))}
                </div>
              )}
              {canWrite ? (
                <form onSubmit={addNote} className="d-flex gap-2">
                  <input className="form-control" placeholder="Add a note..." required value={note}
                    onChange={(e) => setNote(e.target.value)} />
                  <button type="submit" className="btn btn-primary" disabled={saving}>Add</button>
                </form>
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </>
  );
}
