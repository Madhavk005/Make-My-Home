"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Pagination, formatDate, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type EnquiryRow = {
  id: string;
  reference: string;
  customerId: string | null;
  customerName: string;
  customerPhone: string;
  customerEmail: string | null;
  status: string;
  source: string;
  enquiryType: string;
  serviceName: string | null;
  assignedTo: string | null;
  priority: string;
  quotationNumber: string | null;
  quotationStatus: string | null;
  quotationTotalPaise: number | null;
  pendingFollowups: number;
  createdAt: string;
};

const STATUS_OPTIONS = [
  "new", "contacted", "quoted", "converted", "cancelled",
  "submitted", "under_review", "info_required", "quotation_in_preparation", "quotation_sent", "rejected", "closed",
];
const SOURCES = ["whatsapp_click", "website", "phone", "walk_in", "referral", "campaign", "social", "google", "other"];
const PRIORITIES = ["low", "normal", "high", "urgent"];
const PAGE_SIZE = 20;

const emptyForm = {
  customerName: "",
  customerPhone: "",
  customerEmail: "",
  customerLocation: "",
  customerNote: "",
  serviceName: "",
  enquiryType: "material",
  source: "phone",
  priority: "normal",
  expectedBudget: "",
  expectedTimeline: "",
  adminNotes: "",
};

const priorityTone: Record<string, string> = {
  urgent: "bg-red-lt",
  high: "bg-orange-lt",
  normal: "bg-secondary-lt",
  low: "bg-azure-lt",
};

export function EnquiryCrm({ canWrite }: { canWrite: boolean }) {
  const [items, setItems] = useState<EnquiryRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [source, setSource] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState("");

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
      if (source) params.set("source", source);
      const response = await fetch(`/api/admin/crm/enquiries?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: EnquiryRow[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load enquiries.");
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load enquiries.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, status, priority, source]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  async function createEnquiry(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const response = await fetch("/api/admin/crm/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; reference?: string };
      if (!response.ok) throw new Error(data.error || "Could not create enquiry.");
      setModalOpen(false);
      setForm(emptyForm);
      setNotice(`Enquiry created${data.reference ? ` · ${data.reference}` : ""}.`);
      setPage(1);
      await load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not create enquiry.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <div className="admin-toolbar">
        <input
          className="form-control"
          placeholder="Search reference, customer, phone, service..."
          value={search}
          onChange={(event) => { setSearch(event.target.value); setPage(1); }}
        />
        <select className="form-select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status">
          <option value="">All statuses</option>
          {STATUS_OPTIONS.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
        </select>
        <select className="form-select" value={priority} onChange={(e) => { setPriority(e.target.value); setPage(1); }} aria-label="Filter by priority">
          <option value="">All priorities</option>
          {PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
        </select>
        <select className="form-select" value={source} onChange={(e) => { setSource(e.target.value); setPage(1); }} aria-label="Filter by source">
          <option value="">All sources</option>
          {SOURCES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
        </select>
        {canWrite ? (
          <button type="button" className="btn btn-primary ms-auto" onClick={() => { setFormError(""); setModalOpen(true); }}>
            New enquiry
          </button>
        ) : null}
      </div>

      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Enquiry</th>
                <th>Customer</th>
                <th>Service</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Quotation</th>
                <th>Owner / follow-ups</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <EmptyRow colSpan={9} label="Loading enquiries…" />
              ) : items.length === 0 ? (
                <EmptyRow colSpan={9} label="No enquiries match your filters." />
              ) : (
                items.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <Link href={`/admin/enquiries/${row.id}`} className="fw-semibold text-decoration-none font-monospace">
                        {row.reference}
                      </Link>
                      <div className="text-secondary small">{row.source.replace(/_/g, " ")} · {row.enquiryType}</div>
                    </td>
                    <td>
                      {row.customerId ? (
                        <Link href={`/admin/customers/${row.customerId}`} className="fw-semibold">{row.customerName}</Link>
                      ) : (
                        <span className="fw-semibold">{row.customerName}</span>
                      )}
                      <div className="text-secondary small">{row.customerPhone}</div>
                    </td>
                    <td>{row.serviceName ?? "—"}</td>
                    <td><span className="badge bg-blue-lt">{row.status.replace(/_/g, " ")}</span></td>
                    <td><span className={`badge ${priorityTone[row.priority] ?? "bg-secondary-lt"}`}>{row.priority}</span></td>
                    <td>
                      {row.quotationNumber ? (
                        <div>
                          <div className="font-monospace small">{row.quotationNumber}</div>
                          <div className="text-secondary small">
                            {row.quotationStatus ?? "—"} · {formatMoney(row.quotationTotalPaise ?? 0)}
                          </div>
                        </div>
                      ) : "—"}
                    </td>
                    <td className="small">
                      <div>{row.assignedTo ?? "Unassigned"}</div>
                      {row.pendingFollowups > 0 ? (
                        <span className="badge bg-yellow-lt">{row.pendingFollowups} pending follow-up</span>
                      ) : null}
                    </td>
                    <td className="text-secondary small">{formatDate(row.createdAt)}</td>
                    <td className="text-end">
                      <Link href={`/admin/enquiries/${row.id}`} className="btn btn-sm btn-outline-secondary">Open</Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="New enquiry"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalOpen(false)}>Cancel</button>
            <button type="submit" form="enquiry-form" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Create enquiry"}
            </button>
          </>
        }
      >
        <form id="enquiry-form" onSubmit={createEnquiry} className="row g-3">
          <ErrorAlert message={formError} />
          <div className="col-md-6">
            <label className="form-label" htmlFor="q-name">Customer name</label>
            <input id="q-name" className="form-control" required minLength={2} maxLength={120}
              value={form.customerName} onChange={(e) => setForm({ ...form, customerName: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="q-phone">Phone</label>
            <input id="q-phone" className="form-control" required
              value={form.customerPhone} onChange={(e) => setForm({ ...form, customerPhone: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="q-email">Email</label>
            <input id="q-email" type="email" className="form-control"
              value={form.customerEmail} onChange={(e) => setForm({ ...form, customerEmail: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="q-location">Location</label>
            <input id="q-location" className="form-control"
              value={form.customerLocation} onChange={(e) => setForm({ ...form, customerLocation: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="q-service">Service</label>
            <input id="q-service" className="form-control"
              value={form.serviceName} onChange={(e) => setForm({ ...form, serviceName: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label" htmlFor="q-source">Source</label>
            <select id="q-source" className="form-select" value={form.source}
              onChange={(e) => setForm({ ...form, source: e.target.value })}>
              {SOURCES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label" htmlFor="q-priority">Priority</label>
            <select id="q-priority" className="form-select" value={form.priority}
              onChange={(e) => setForm({ ...form, priority: e.target.value })}>
              {PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="q-budget">Expected budget</label>
            <input id="q-budget" className="form-control"
              value={form.expectedBudget} onChange={(e) => setForm({ ...form, expectedBudget: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="q-timeline">Expected timeline</label>
            <input id="q-timeline" className="form-control"
              value={form.expectedTimeline} onChange={(e) => setForm({ ...form, expectedTimeline: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="q-type">Enquiry type</label>
            <input id="q-type" className="form-control"
              value={form.enquiryType} onChange={(e) => setForm({ ...form, enquiryType: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="q-note">Customer requirement</label>
            <textarea id="q-note" className="form-control" rows={2}
              value={form.customerNote} onChange={(e) => setForm({ ...form, customerNote: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="q-notes">Internal notes</label>
            <textarea id="q-notes" className="form-control" rows={2}
              value={form.adminNotes} onChange={(e) => setForm({ ...form, adminNotes: e.target.value })} />
          </div>
        </form>
      </Modal>
    </>
  );
}
