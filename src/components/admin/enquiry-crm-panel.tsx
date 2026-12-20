"use client";

import { useCallback, useEffect, useState } from "react";
import { useLiveRefresh } from "./live-refresh";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Tabs, formatDate } from "./ui";

type Detail = {
  enquiry: {
    id: string;
    reference: string;
    customerId: string | null;
    customerName: string;
    customerPhone: string;
    status: string;
    source: string;
    priority: string;
    assignedTo: string | null;
    adminNotes: string | null;
    lostReason: string | null;
    followUpAt: string | null;
    updatedAt: string;
  };
  notes: Array<{ id: string; note: string; createdBy: string | null; createdAt: string }>;
  followups: Array<{ id: string; dueAt: string; channel: string; note: string; status: string; assignedTo: string | null; completedAt: string | null }>;
  activity: Array<{ id: string; eventType: string; detail: Record<string, unknown>; createdAt: string }>;
};

const STATUSES = ["new", "contacted", "quoted", "converted", "cancelled", "submitted", "under_review", "info_required", "quotation_in_preparation", "quotation_sent", "rejected", "closed"];
const PRIORITIES = ["low", "normal", "high", "urgent"];

export function EnquiryCrmPanel({ id, canWrite }: { id: string; canWrite: boolean }) {
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("update");
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ status: "", priority: "", assignedTo: "", adminNotes: "", lostReason: "", followUpAt: "" });
  const [note, setNote] = useState("");
  const [followupOpen, setFollowupOpen] = useState(false);
  const [followupForm, setFollowupForm] = useState({ dueAt: "", channel: "call", note: "", assignedTo: "" });
  const [modalError, setModalError] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const response = await fetch(`/api/admin/crm/enquiries/${id}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as Detail & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not load CRM data.");
      setData(payload);
      if (!silent) {
        setForm({
          status: payload.enquiry.status,
          priority: payload.enquiry.priority,
          assignedTo: payload.enquiry.assignedTo ?? "",
          adminNotes: payload.enquiry.adminNotes ?? "",
          lostReason: payload.enquiry.lostReason ?? "",
          followUpAt: payload.enquiry.followUpAt ? payload.enquiry.followUpAt.slice(0, 16) : "",
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load CRM data.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  if (loading && !data) return <div className="card card-body admin-empty">Loading CRM workspace…</div>;
  if (error && !data) return <ErrorAlert message={error} />;
  if (!data) return null;

  async function saveUpdate(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/crm/enquiries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: form.status,
          priority: form.priority,
          assignedTo: form.assignedTo,
          adminNotes: form.adminNotes,
          lostReason: form.lostReason,
          followUpAt: form.followUpAt ? new Date(form.followUpAt).toISOString() : null,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not update enquiry.");
      setNotice("Enquiry updated.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update enquiry.");
    } finally {
      setSaving(false);
    }
  }

  async function addNote(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const response = await fetch(`/api/admin/crm/enquiries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_note", note }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not add note.");
      setNote("");
      setNotice("Note added.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not add note.");
    } finally {
      setSaving(false);
    }
  }

  async function addFollowup(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/crm/enquiries/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_followup", ...followupForm, dueAt: new Date(followupForm.dueAt).toISOString() }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not schedule follow-up.");
      setFollowupOpen(false);
      setFollowupForm({ dueAt: "", channel: "call", note: "", assignedTo: "" });
      setNotice("Follow-up scheduled.");
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not schedule follow-up.");
    } finally {
      setSaving(false);
    }
  }

  async function completeFollowup(followupId: string) {
    setError("");
    try {
      const response = await fetch(`/api/admin/crm/followups/${followupId}/complete`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ outcome: "Completed from admin" }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not complete follow-up.");
      setNotice("Follow-up completed.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not complete follow-up.");
    }
  }

  return (
    <div className="mt-4">
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "update", label: "CRM update" },
          { key: "notes", label: `Notes (${data.notes.length})` },
          { key: "followups", label: `Follow-ups (${data.followups.length})` },
          { key: "activity", label: "Activity" },
        ]}
      />

      {tab === "update" ? (
        <div className="card">
          <div className="card-header"><h3 className="card-title">Lead management</h3></div>
          <div className="card-body">
            <form onSubmit={saveUpdate} className="row g-3">
              <div className="col-md-3">
                <label className="form-label" htmlFor="crm-status">Status</label>
                <select id="crm-status" className="form-select" disabled={!canWrite} value={form.status}
                  onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {STATUSES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
                </select>
              </div>
              <div className="col-md-3">
                <label className="form-label" htmlFor="crm-priority">Priority</label>
                <select id="crm-priority" className="form-select" disabled={!canWrite} value={form.priority}
                  onChange={(e) => setForm({ ...form, priority: e.target.value })}>
                  {PRIORITIES.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div className="col-md-6">
                <label className="form-label" htmlFor="crm-assignee">Assigned to (email)</label>
                <input id="crm-assignee" className="form-control" disabled={!canWrite} value={form.assignedTo}
                  onChange={(e) => setForm({ ...form, assignedTo: e.target.value })} />
              </div>
              <div className="col-md-4">
                <label className="form-label" htmlFor="crm-followup">Next follow-up</label>
                <input id="crm-followup" type="datetime-local" className="form-control" disabled={!canWrite} value={form.followUpAt}
                  onChange={(e) => setForm({ ...form, followUpAt: e.target.value })} />
              </div>
              <div className="col-md-8">
                <label className="form-label" htmlFor="crm-lost">Lost reason (if rejected/closed)</label>
                <input id="crm-lost" className="form-control" disabled={!canWrite} value={form.lostReason}
                  onChange={(e) => setForm({ ...form, lostReason: e.target.value })} />
              </div>
              <div className="col-12">
                <label className="form-label" htmlFor="crm-notes">Internal admin notes</label>
                <textarea id="crm-notes" className="form-control" rows={4} disabled={!canWrite} value={form.adminNotes}
                  onChange={(e) => setForm({ ...form, adminNotes: e.target.value })} />
              </div>
              {canWrite ? (
                <div className="col-12">
                  <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save CRM update"}</button>
                </div>
              ) : null}
            </form>
          </div>
        </div>
      ) : null}

      {tab === "notes" ? (
        <div className="card">
          <div className="card-body">
            {canWrite ? (
              <form onSubmit={addNote} className="mb-3">
                <label className="form-label" htmlFor="new-note">Add note</label>
                <textarea id="new-note" className="form-control mb-2" rows={2} required maxLength={4000}
                  value={note} onChange={(e) => setNote(e.target.value)} />
                <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>Add note</button>
              </form>
            ) : null}
            {data.notes.length === 0 ? <div className="admin-empty">No notes yet.</div> : (
              <div className="d-flex flex-column gap-2">
                {data.notes.map((item) => (
                  <div key={item.id} className="p-3 bg-light rounded-3">
                    <div className="small text-secondary mb-1">{formatDate(item.createdAt, true)} · {item.createdBy ?? "system"}</div>
                    <div style={{ whiteSpace: "pre-wrap" }}>{item.note}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}

      {tab === "followups" ? (
        <div className="card">
          <div className="card-header">
            <h3 className="card-title">Follow-ups</h3>
            {canWrite ? (
              <button type="button" className="btn btn-sm btn-primary ms-auto" onClick={() => { setModalError(""); setFollowupOpen(true); }}>
                Schedule follow-up
              </button>
            ) : null}
          </div>
          <div className="table-responsive">
            <table className="table card-table">
              <thead><tr><th>Due</th><th>Channel</th><th>Note</th><th>Owner</th><th>Status</th><th /></tr></thead>
              <tbody>
                {data.followups.length === 0 ? <EmptyRow colSpan={6} label="No follow-ups scheduled." /> : data.followups.map((item) => (
                  <tr key={item.id}>
                    <td>{formatDate(item.dueAt, true)}</td>
                    <td>{item.channel}</td>
                    <td className="small">{item.note}</td>
                    <td className="small">{item.assignedTo ?? "—"}</td>
                    <td><span className={`badge ${item.status === "completed" ? "bg-green-lt" : "bg-yellow-lt"}`}>{item.status}</span></td>
                    <td className="text-end">
                      {canWrite && item.status === "pending" ? (
                        <button type="button" className="btn btn-sm btn-outline-success" onClick={() => completeFollowup(item.id)}>
                          Complete
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {tab === "activity" ? (
        <div className="card"><div className="card-body">
          {data.activity.length === 0 ? <div className="admin-empty">No activity recorded.</div> : (
            <div className="d-flex flex-column gap-3">
              {data.activity.map((entry) => (
                <div key={entry.id} className="d-flex gap-3">
                  <span className="badge bg-blue-lt align-self-start">{entry.eventType.replace(/_/g, " ")}</span>
                  <div className="small">
                    <div className="text-secondary">{formatDate(entry.createdAt, true)}</div>
                    {typeof entry.detail.note === "string" ? <div>{entry.detail.note}</div> : null}
                    {typeof entry.detail.by === "string" ? <div className="text-secondary">by {entry.detail.by}</div> : null}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div></div>
      ) : null}

      <Modal
        open={followupOpen}
        onClose={() => setFollowupOpen(false)}
        title="Schedule follow-up"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setFollowupOpen(false)}>Cancel</button>
            <button type="submit" form="followup-form" className="btn btn-primary" disabled={saving}>Schedule</button>
          </>
        }
      >
        <form id="followup-form" onSubmit={addFollowup} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6">
            <label className="form-label" htmlFor="f-due">Due at</label>
            <input id="f-due" type="datetime-local" className="form-control" required
              value={followupForm.dueAt} onChange={(e) => setFollowupForm({ ...followupForm, dueAt: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="f-channel">Channel</label>
            <select id="f-channel" className="form-select" value={followupForm.channel}
              onChange={(e) => setFollowupForm({ ...followupForm, channel: e.target.value })}>
              {["call", "whatsapp", "email", "meeting"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="f-owner">Assign to (email, optional)</label>
            <input id="f-owner" className="form-control" value={followupForm.assignedTo}
              onChange={(e) => setFollowupForm({ ...followupForm, assignedTo: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="f-note">Note</label>
            <textarea id="f-note" className="form-control" rows={3} required
              value={followupForm.note} onChange={(e) => setFollowupForm({ ...followupForm, note: e.target.value })} />
          </div>
        </form>
      </Modal>
    </div>
  );
}
