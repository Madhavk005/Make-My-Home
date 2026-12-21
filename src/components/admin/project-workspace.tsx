"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Tabs, formatDate, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type Detail = {
  project: {
    id: string; projectCode: string; title: string; status: string; orderId: string; orderReference: string | null;
    orderAmount: number | null; orderStatus: string | null; enquiryId: string | null; enquiryReference: string | null;
    serviceName: string | null; customerId: string | null; customerName: string | null; customerPhone: string | null;
    customerEmail: string | null; startDate: string | null; estimatedEndDate: string | null; actualEndDate: string | null;
    assignedManagerEmail: string | null; budgetPaise: number; spentPaise: number; progressPercent: number;
    notes: string | null; createdAt: string; updatedAt: string; delayed: boolean;
  };
  milestones: Array<{ id: string; title: string; description: string | null; dueDate: string | null; status: string; progressPercent: number; sortOrder: number }>;
  tasks: Array<{ id: string; milestoneId: string | null; milestoneTitle: string | null; title: string; description: string | null; assignedEmployeeId: string | null; assigneeName: string | null; dueDate: string | null; priority: string; status: string }>;
  expenses: Array<{ id: string; category: string; description: string; amountPaise: number; incurredOn: string | null; vendorName: string | null }>;
  updates: Array<{ id: string; title: string; body: string; progressPercent: number; visibleToCustomer: boolean; createdBy: string | null; createdAt: string }>;
  members: Array<{ id: string; employeeId: string; employeeName: string; employeeCode: string; designation: string | null; roleOnProject: string; assignedAt: string }>;
  documents: Array<{ id: string; documentType: string; title: string; fileName: string; sizeBytes: number; uploadedBy: string | null; createdAt: string }>;
  history: Array<{ id: string; fromStatus: string | null; toStatus: string; note: string | null; changedBy: string | null; createdAt: string }>;
};

const PROJECT_STATUSES = ["order_confirmed", "planning", "in_progress", "on_hold", "completed", "cancelled"];
const MILESTONE_STATUSES = ["pending", "in_progress", "completed", "delayed"];
const TASK_STATUSES = ["todo", "in_progress", "blocked", "done", "cancelled"];
const TASK_PRIORITIES = ["low", "normal", "high", "urgent"];
const EXPENSE_CATEGORIES = ["material", "labour", "equipment", "transport", "subcontractor", "permit", "other"];

export function ProjectWorkspace({ id, canWrite }: { id: string; canWrite: boolean }) {
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("overview");
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");
  const [employees, setEmployees] = useState<Array<{ id: string; name: string; employeeCode: string }>>([]);
  const [modal, setModal] = useState<null | "milestone" | "task" | "expense" | "update" | "member" | "document">(null);

  const [form, setForm] = useState({ title: "", status: "in_progress", progressPercent: "0", budgetRupees: "", startDate: "", estimatedEndDate: "", assignedManagerEmail: "", notes: "" });
  const [milestoneForm, setMilestoneForm] = useState({ title: "", description: "", dueDate: "", status: "pending", progressPercent: "0" });
  const [taskForm, setTaskForm] = useState({ title: "", description: "", milestoneId: "", assignedEmployeeId: "", dueDate: "", priority: "normal", status: "todo" });
  const [expenseForm, setExpenseForm] = useState({ description: "", category: "material", amountRupees: "", incurredOn: "" });
  const [updateForm, setUpdateForm] = useState({ title: "", body: "", progressPercent: "0", visibleToCustomer: true });
  const [memberForm, setMemberForm] = useState({ employeeId: "", roleOnProject: "member" });
  const [docForm, setDocForm] = useState({ title: "", documentType: "site_photo", notes: "", file: null as File | null });

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(""); }
    try {
      const response = await fetch(`/api/admin/projects/${id}/workspace`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as Detail & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not load project.");
      setData(payload);
      if (!silent) {
        setForm({
          title: payload.project.title, status: payload.project.status,
          progressPercent: String(payload.project.progressPercent),
          budgetRupees: (payload.project.budgetPaise / 100).toString(),
          startDate: payload.project.startDate ?? "", estimatedEndDate: payload.project.estimatedEndDate ?? "",
          assignedManagerEmail: payload.project.assignedManagerEmail ?? "", notes: payload.project.notes ?? "",
        });
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load project.");
    } finally { if (!silent) setLoading(false); }
  }, [id]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  useEffect(() => {
    fetch("/api/admin/employees?pageSize=100", { cache: "no-store" })
      .then((r) => r.json())
      .then((payload: { items?: Array<{ id: string; name: string; employeeCode: string }> }) => setEmployees(payload.items ?? []))
      .catch(() => undefined);
  }, []);

  async function request(url: string, method: string, body?: Record<string, unknown>, successMessage = "Saved.") {
    setSaving(true); setModalError(""); setError("");
    try {
      const response = await fetch(url, {
        method, headers: body ? { "Content-Type": "application/json" } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Request failed.");
      setNotice(successMessage); setModal(null); await load();
      return true;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Request failed.";
      if (modal) setModalError(message); else setError(message);
      return false;
    } finally { setSaving(false); }
  }

  if (loading && !data) return <div className="admin-empty">Loading project workspace…</div>;
  if (error && !data) return <ErrorAlert message={error} />;
  if (!data) return <div className="admin-empty">Project not found.</div>;
  const p = data.project;

  async function saveProject(event: React.FormEvent) {
    event.preventDefault();
    await request(`/api/admin/projects/${id}/workspace`, "PATCH", {
      title: form.title, status: form.status, progressPercent: Number(form.progressPercent),
      budgetPaise: Math.round(Number(form.budgetRupees || 0) * 100),
      startDate: form.startDate || null, estimatedEndDate: form.estimatedEndDate || null,
      assignedManagerEmail: form.assignedManagerEmail, notes: form.notes,
    }, "Project updated.");
  }

  async function createMilestone(event: React.FormEvent) {
    event.preventDefault();
    await request(`/api/admin/projects/${id}/workspace`, "PATCH", {
      action: "create_milestone", ...milestoneForm, progressPercent: Number(milestoneForm.progressPercent || 0),
    }, "Milestone added.");
  }

  async function createTask(event: React.FormEvent) {
    event.preventDefault();
    await request(`/api/admin/projects/${id}/workspace`, "PATCH", { action: "create_task", ...taskForm }, "Task added.");
  }

  async function createExpense(event: React.FormEvent) {
    event.preventDefault();
    await request(`/api/admin/projects/${id}/workspace`, "PATCH", {
      action: "create_expense", ...expenseForm, amountPaise: Math.round(Number(expenseForm.amountRupees || 0) * 100),
    }, "Expense recorded.");
  }

  async function createUpdate(event: React.FormEvent) {
    event.preventDefault();
    await request(`/api/admin/projects/${id}/workspace`, "PATCH", {
      action: "create_update", ...updateForm, progressPercent: Number(updateForm.progressPercent || 0),
    }, "Customer update posted.");
  }

  async function assignMember(event: React.FormEvent) {
    event.preventDefault();
    await request(`/api/admin/projects/${id}/workspace/members`, "PATCH", memberForm, "Team member assigned.");
  }

  async function uploadDocument(event: React.FormEvent) {
    event.preventDefault();
    if (!docForm.file) { setModalError("Choose a file to upload."); return; }
    setSaving(true); setModalError("");
    try {
      const file = docForm.file;
      if (file.size > 2 * 1024 * 1024) throw new Error("File must be 2 MB or smaller.");
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => { const result = String(reader.result ?? ""); resolve(result.includes(",") ? result.split(",")[1] : result); };
        reader.onerror = () => reject(new Error("Could not read file."));
        reader.readAsDataURL(file);
      });
      const response = await fetch("/api/admin/documents", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: "project", entityId: id, title: docForm.title, documentType: docForm.documentType, notes: docForm.notes,
          file: { fileName: file.name, mimeType: file.type || "application/octet-stream", sizeBytes: file.size, dataBase64 },
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not upload document.");
      setDocForm({ title: "", documentType: "site_photo", notes: "", file: null });
      setNotice("Document uploaded."); setModal(null); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not upload document."); }
    finally { setSaving(false); }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <div className="card mb-3">
        <div className="card-body">
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-3">
            <div>
              <div className="small text-secondary font-monospace">{p.projectCode} · Order {p.orderReference ?? "—"}</div>
              <div className="d-flex flex-wrap align-items-center gap-2 mt-1">
                <h2 className="mb-0">{p.title}</h2>
                <span className={`badge ${p.status === "completed" ? "bg-green-lt" : p.status === "cancelled" ? "bg-red-lt" : "bg-blue-lt"}`}>{p.status.replace(/_/g, " ")}</span>
                {p.delayed ? <span className="badge bg-red-lt">Delayed</span> : null}
              </div>
              <div className="text-secondary small mt-1">
                {p.customerName ?? "No customer"} · {p.customerPhone ?? "—"} · {p.serviceName ?? "General service"}
              </div>
              <div className="d-flex flex-wrap gap-3 small mt-2">
                {p.customerId ? <Link href={`/admin/customers/${p.customerId}`}>Customer profile</Link> : null}
                {p.enquiryId ? <Link href={`/admin/enquiries/${p.enquiryId}`}>Enquiry {p.enquiryReference ?? ""}</Link> : null}
              </div>
            </div>
            <div className="text-end">
              <div className="admin-stat-label">Progress</div>
              <div className="h2 mb-1">{p.progressPercent}%</div>
              <div style={{ minWidth: 180 }} className="admin-progress"><span style={{ width: `${p.progressPercent}%` }} /></div>
            </div>
          </div>
          <div className="row g-3 mt-2">
            <div className="col-6 col-md-3"><div className="text-secondary small">Budget</div><div className="fw-semibold">{formatMoney(p.budgetPaise)}</div></div>
            <div className="col-6 col-md-3"><div className="text-secondary small">Spent</div><div className="fw-semibold">{formatMoney(p.spentPaise)}</div><div className="small text-secondary">Remaining {formatMoney(Math.max(0, p.budgetPaise - p.spentPaise))}</div></div>
            <div className="col-6 col-md-3"><div className="text-secondary small">Timeline</div><div className="fw-semibold small">{p.startDate ?? "—"} → {p.estimatedEndDate ?? "—"}</div></div>
            <div className="col-6 col-md-3"><div className="text-secondary small">Project manager</div><div className="fw-semibold small">{p.assignedManagerEmail ?? "Unassigned"}</div></div>
          </div>
        </div>
      </div>

      <Tabs active={tab} onChange={setTab} tabs={[
        { key: "overview", label: "Overview" },
        { key: "milestones", label: `Milestones (${data.milestones.length})` },
        { key: "tasks", label: `Tasks (${data.tasks.length})` },
        { key: "expenses", label: `Expenses (${data.expenses.length})` },
        { key: "updates", label: `Updates (${data.updates.length})` },
        { key: "team", label: `Team (${data.members.length})` },
        { key: "documents", label: `Documents (${data.documents.length})` },
        { key: "history", label: "History" },
      ]} />

      {tab === "overview" ? (
        <div className="card"><div className="card-body">
          <form onSubmit={saveProject} className="row g-3">
            <div className="col-md-6"><label className="form-label" htmlFor="p-title">Project title</label>
              <input id="p-title" className="form-control" disabled={!canWrite} required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
            <div className="col-md-3"><label className="form-label" htmlFor="p-status">Status</label>
              <select id="p-status" className="form-select" disabled={!canWrite} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                {PROJECT_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select></div>
            <div className="col-md-3"><label className="form-label" htmlFor="p-progress">Progress %</label>
              <input id="p-progress" type="number" min="0" max="100" className="form-control" disabled={!canWrite} value={form.progressPercent} onChange={(e) => setForm({ ...form, progressPercent: e.target.value })} /></div>
            <div className="col-md-3"><label className="form-label" htmlFor="p-budget">Budget (₹)</label>
              <input id="p-budget" type="number" min="0" className="form-control" disabled={!canWrite} value={form.budgetRupees} onChange={(e) => setForm({ ...form, budgetRupees: e.target.value })} /></div>
            <div className="col-md-3"><label className="form-label" htmlFor="p-start">Start date</label>
              <input id="p-start" type="date" className="form-control" disabled={!canWrite} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></div>
            <div className="col-md-3"><label className="form-label" htmlFor="p-end">Estimated end</label>
              <input id="p-end" type="date" className="form-control" disabled={!canWrite} value={form.estimatedEndDate} onChange={(e) => setForm({ ...form, estimatedEndDate: e.target.value })} /></div>
            <div className="col-md-3"><label className="form-label" htmlFor="p-manager">Manager email</label>
              <input id="p-manager" type="email" className="form-control" disabled={!canWrite} value={form.assignedManagerEmail} onChange={(e) => setForm({ ...form, assignedManagerEmail: e.target.value })} /></div>
            <div className="col-12"><label className="form-label" htmlFor="p-notes">Internal notes</label>
              <textarea id="p-notes" className="form-control" rows={3} disabled={!canWrite} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></div>
            {canWrite ? <div className="col-12"><button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save project"}</button></div> : null}
          </form>
        </div></div>
      ) : null}

      {tab === "milestones" ? (
        <div className="card">
          {canWrite ? <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setMilestoneForm({ title: "", description: "", dueDate: "", status: "pending", progressPercent: "0" }); setModal("milestone"); }}>Add milestone</button></div> : null}
          <div className="table-responsive"><table className="table card-table">
            <thead><tr><th>Milestone</th><th>Due</th><th>Progress</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.milestones.length === 0 ? <EmptyRow colSpan={5} label="No milestones yet." /> : data.milestones.map((m) => (
                <tr key={m.id}>
                  <td><div className="fw-semibold">{m.title}</div>{m.description ? <div className="small text-secondary">{m.description}</div> : null}</td>
                  <td className="small">{m.dueDate ?? "—"}</td>
                  <td className="small">{m.progressPercent}%</td>
                  <td>{canWrite ? (
                    <select className="form-select form-select-sm" style={{ minWidth: 120 }} value={m.status}
                      onChange={(e) => request(`/api/admin/projects/${id}/workspace/milestones`, "PATCH", { id: m.id, status: e.target.value, progressPercent: e.target.value === "completed" ? 100 : m.progressPercent }, "Milestone updated.")}>
                      {MILESTONE_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
                  ) : <span className="badge bg-blue-lt">{m.status}</span>}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { if (window.confirm("Delete this milestone?")) request(`/api/admin/projects/${id}/workspace/milestones?itemId=${m.id}`, "DELETE", undefined, "Milestone deleted."); }}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ) : null}

      {tab === "tasks" ? (
        <div className="card">
          {canWrite ? <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setTaskForm({ title: "", description: "", milestoneId: "", assignedEmployeeId: "", dueDate: "", priority: "normal", status: "todo" }); setModal("task"); }}>Add task</button></div> : null}
          <div className="table-responsive"><table className="table card-table">
            <thead><tr><th>Task</th><th>Milestone</th><th>Assignee</th><th>Due</th><th>Priority</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.tasks.length === 0 ? <EmptyRow colSpan={7} label="No tasks yet." /> : data.tasks.map((t) => (
                <tr key={t.id}>
                  <td><div className="fw-semibold">{t.title}</div>{t.description ? <div className="small text-secondary">{t.description}</div> : null}</td>
                  <td className="small">{t.milestoneTitle ?? "—"}</td>
                  <td className="small">{t.assigneeName ?? "Unassigned"}</td>
                  <td className="small">{t.dueDate ?? "—"}</td>
                  <td><span className={`badge ${t.priority === "urgent" ? "bg-red-lt" : t.priority === "high" ? "bg-orange-lt" : "bg-secondary-lt"}`}>{t.priority}</span></td>
                  <td>{canWrite ? (
                    <select className="form-select form-select-sm" style={{ minWidth: 120 }} value={t.status}
                      onChange={(e) => request(`/api/admin/projects/${id}/workspace/tasks`, "PATCH", { id: t.id, status: e.target.value }, "Task updated.")}>
                      {TASK_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select>
                  ) : <span className="badge bg-blue-lt">{t.status}</span>}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { if (window.confirm("Delete this task?")) request(`/api/admin/projects/${id}/workspace/tasks?itemId=${t.id}`, "DELETE", undefined, "Task deleted."); }}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ) : null}

      {tab === "expenses" ? (
        <div className="card">
          {canWrite ? <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setExpenseForm({ description: "", category: "material", amountRupees: "", incurredOn: "" }); setModal("expense"); }}>Record expense</button></div> : null}
          <div className="table-responsive"><table className="table card-table">
            <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Vendor</th><th>Amount</th><th /></tr></thead>
            <tbody>
              {data.expenses.length === 0 ? <EmptyRow colSpan={6} label="No expenses recorded." /> : data.expenses.map((x) => (
                <tr key={x.id}>
                  <td className="small">{x.incurredOn ?? "—"}</td>
                  <td><span className="badge bg-secondary-lt">{x.category}</span></td>
                  <td>{x.description}</td>
                  <td className="small">{x.vendorName ?? "—"}</td>
                  <td className="fw-semibold">{formatMoney(x.amountPaise)}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { if (window.confirm("Delete this expense?")) request(`/api/admin/projects/${id}/workspace/expenses?itemId=${x.id}`, "DELETE", undefined, "Expense deleted."); }}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ) : null}

      {tab === "updates" ? (
        <div className="card">
          {canWrite ? <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setUpdateForm({ title: "", body: "", progressPercent: String(p.progressPercent), visibleToCustomer: true }); setModal("update"); }}>Post update</button></div> : null}
          <div className="card-body d-flex flex-column gap-3">
            {data.updates.length === 0 ? <div className="admin-empty">No updates posted yet.</div> : data.updates.map((u) => (
              <div key={u.id} className="p-3 border rounded-3">
                <div className="d-flex flex-wrap justify-content-between gap-2">
                  <div className="fw-semibold">{u.title} <span className="badge bg-blue-lt ms-1">{u.progressPercent}%</span>{u.visibleToCustomer ? <span className="badge bg-green-lt ms-1">Customer visible</span> : <span className="badge bg-secondary-lt ms-1">Internal</span>}</div>
                  <div className="small text-secondary">{formatDate(u.createdAt, true)} · {u.createdBy ?? "system"}</div>
                </div>
                <p className="mt-2 mb-0" style={{ whiteSpace: "pre-wrap" }}>{u.body}</p>
                {canWrite ? <button type="button" className="btn btn-sm btn-outline-danger mt-2" onClick={() => { if (window.confirm("Delete this update?")) request(`/api/admin/projects/${id}/workspace/updates?itemId=${u.id}`, "DELETE", undefined, "Update deleted."); }}>Delete</button> : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {tab === "team" ? (
        <div className="card">
          {canWrite ? <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setMemberForm({ employeeId: "", roleOnProject: "member" }); setModal("member"); }}>Assign member</button></div> : null}
          <div className="table-responsive"><table className="table card-table">
            <thead><tr><th>Employee</th><th>Designation</th><th>Role on project</th><th>Assigned</th><th /></tr></thead>
            <tbody>
              {data.members.length === 0 ? <EmptyRow colSpan={5} label="No team members assigned." /> : data.members.map((m) => (
                <tr key={m.id}>
                  <td><div className="fw-semibold">{m.employeeName}</div><div className="small text-secondary font-monospace">{m.employeeCode}</div></td>
                  <td>{m.designation ?? "—"}</td>
                  <td><span className="badge bg-blue-lt">{m.roleOnProject}</span></td>
                  <td className="small text-secondary">{formatDate(m.assignedAt)}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => { if (window.confirm("Remove this member?")) request(`/api/admin/projects/${id}/workspace/members?itemId=${m.id}`, "DELETE", undefined, "Member removed."); }}>Remove</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ) : null}

      {tab === "documents" ? (
        <div className="card">
          {canWrite ? <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setDocForm({ title: "", documentType: "site_photo", notes: "", file: null }); setModal("document"); }}>Upload document</button></div> : null}
          <div className="table-responsive"><table className="table card-table">
            <thead><tr><th>Title</th><th>Type</th><th>File</th><th>Size</th><th>Uploaded</th><th /></tr></thead>
            <tbody>
              {data.documents.length === 0 ? <EmptyRow colSpan={6} label="No project documents." /> : data.documents.map((doc) => (
                <tr key={doc.id}>
                  <td><div className="fw-semibold">{doc.title}</div></td>
                  <td><span className="badge bg-secondary-lt">{doc.documentType}</span></td>
                  <td className="small">{doc.fileName}</td>
                  <td className="small">{Math.ceil(doc.sizeBytes / 1024)} KB</td>
                  <td className="small text-secondary">{formatDate(doc.createdAt)}</td>
                  <td className="text-end"><a href={`/api/admin/documents/${doc.id}`} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary">View</a></td>
                </tr>
              ))}
            </tbody>
          </table></div>
        </div>
      ) : null}

      {tab === "history" ? (
        <div className="card"><div className="card-body d-flex flex-column gap-3">
          {data.history.length === 0 ? <div className="admin-empty">No status history yet.</div> : data.history.map((h) => (
            <div key={h.id} className="d-flex align-items-start gap-3 small">
              <span className="badge bg-blue-lt">{h.fromStatus ? `${h.fromStatus.replace(/_/g, " ")} → ` : ""}{h.toStatus.replace(/_/g, " ")}</span>
              <div><div>{h.note ?? "Status updated"}</div><div className="text-secondary">{formatDate(h.createdAt, true)} · {h.changedBy ?? "system"}</div></div>
            </div>
          ))}
        </div></div>
      ) : null}

      <Modal open={modal === "milestone"} onClose={() => setModal(null)} title="Add milestone"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="milestone-form" className="btn btn-primary" disabled={saving}>Add milestone</button></>}>
        <form id="milestone-form" onSubmit={createMilestone} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12"><label className="form-label" htmlFor="ms-title">Title</label>
            <input id="ms-title" className="form-control" required value={milestoneForm.title} onChange={(e) => setMilestoneForm({ ...milestoneForm, title: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="ms-due">Due date</label>
            <input id="ms-due" type="date" className="form-control" value={milestoneForm.dueDate} onChange={(e) => setMilestoneForm({ ...milestoneForm, dueDate: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="ms-status">Status</label>
            <select id="ms-status" className="form-select" value={milestoneForm.status} onChange={(e) => setMilestoneForm({ ...milestoneForm, status: e.target.value })}>
              {MILESTONE_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select></div>
          <div className="col-12"><label className="form-label" htmlFor="ms-desc">Description</label>
            <textarea id="ms-desc" className="form-control" rows={2} value={milestoneForm.description} onChange={(e) => setMilestoneForm({ ...milestoneForm, description: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={modal === "task"} onClose={() => setModal(null)} title="Add task"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="task-form" className="btn btn-primary" disabled={saving}>Add task</button></>}>
        <form id="task-form" onSubmit={createTask} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12"><label className="form-label" htmlFor="tk-title">Title</label>
            <input id="tk-title" className="form-control" required value={taskForm.title} onChange={(e) => setTaskForm({ ...taskForm, title: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="tk-milestone">Milestone</label>
            <select id="tk-milestone" className="form-select" value={taskForm.milestoneId} onChange={(e) => setTaskForm({ ...taskForm, milestoneId: e.target.value })}>
              <option value="">None</option>
              {data.milestones.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}</select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="tk-assignee">Assignee</label>
            <select id="tk-assignee" className="form-select" value={taskForm.assignedEmployeeId} onChange={(e) => setTaskForm({ ...taskForm, assignedEmployeeId: e.target.value })}>
              <option value="">Unassigned</option>
              {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name} ({emp.employeeCode})</option>)}</select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="tk-due">Due date</label>
            <input id="tk-due" type="date" className="form-control" value={taskForm.dueDate} onChange={(e) => setTaskForm({ ...taskForm, dueDate: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="tk-priority">Priority</label>
            <select id="tk-priority" className="form-select" value={taskForm.priority} onChange={(e) => setTaskForm({ ...taskForm, priority: e.target.value })}>
              {TASK_PRIORITIES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="tk-status">Status</label>
            <select id="tk-status" className="form-select" value={taskForm.status} onChange={(e) => setTaskForm({ ...taskForm, status: e.target.value })}>
              {TASK_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select></div>
          <div className="col-12"><label className="form-label" htmlFor="tk-desc">Description</label>
            <textarea id="tk-desc" className="form-control" rows={2} value={taskForm.description} onChange={(e) => setTaskForm({ ...taskForm, description: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={modal === "expense"} onClose={() => setModal(null)} title="Record project expense"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="expense-form" className="btn btn-primary" disabled={saving}>Save expense</button></>}>
        <form id="expense-form" onSubmit={createExpense} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12"><label className="form-label" htmlFor="ex-desc">Description</label>
            <input id="ex-desc" className="form-control" required value={expenseForm.description} onChange={(e) => setExpenseForm({ ...expenseForm, description: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="ex-cat">Category</label>
            <select id="ex-cat" className="form-select" value={expenseForm.category} onChange={(e) => setExpenseForm({ ...expenseForm, category: e.target.value })}>
              {EXPENSE_CATEGORIES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="ex-amount">Amount (₹)</label>
            <input id="ex-amount" type="number" min="0.01" step="0.01" className="form-control" required value={expenseForm.amountRupees} onChange={(e) => setExpenseForm({ ...expenseForm, amountRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="ex-date">Incurred on</label>
            <input id="ex-date" type="date" className="form-control" value={expenseForm.incurredOn} onChange={(e) => setExpenseForm({ ...expenseForm, incurredOn: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={modal === "update"} onClose={() => setModal(null)} title="Post customer update"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="update-form" className="btn btn-primary" disabled={saving}>Post update</button></>}>
        <form id="update-form" onSubmit={createUpdate} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-8"><label className="form-label" htmlFor="up-title">Title</label>
            <input id="up-title" className="form-control" required value={updateForm.title} onChange={(e) => setUpdateForm({ ...updateForm, title: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="up-progress">Progress %</label>
            <input id="up-progress" type="number" min="0" max="100" className="form-control" value={updateForm.progressPercent} onChange={(e) => setUpdateForm({ ...updateForm, progressPercent: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="up-body">Update details</label>
            <textarea id="up-body" className="form-control" rows={4} required value={updateForm.body} onChange={(e) => setUpdateForm({ ...updateForm, body: e.target.value })} /></div>
          <div className="col-12"><label className="form-check">
            <input type="checkbox" className="form-check-input" checked={updateForm.visibleToCustomer} onChange={(e) => setUpdateForm({ ...updateForm, visibleToCustomer: e.target.checked })} />
            <span className="form-check-label">Visible to customer</span></label></div>
        </form>
      </Modal>

      <Modal open={modal === "member"} onClose={() => setModal(null)} title="Assign team member"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="member-form" className="btn btn-primary" disabled={saving}>Assign</button></>}>
        <form id="member-form" onSubmit={assignMember} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-7"><label className="form-label" htmlFor="mb-emp">Employee</label>
            <select id="mb-emp" className="form-select" required value={memberForm.employeeId} onChange={(e) => setMemberForm({ ...memberForm, employeeId: e.target.value })}>
              <option value="">Select employee…</option>
              {employees.map((emp) => <option key={emp.id} value={emp.id}>{emp.name} ({emp.employeeCode})</option>)}</select></div>
          <div className="col-md-5"><label className="form-label" htmlFor="mb-role">Role on project</label>
            <input id="mb-role" className="form-control" value={memberForm.roleOnProject} onChange={(e) => setMemberForm({ ...memberForm, roleOnProject: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={modal === "document"} onClose={() => setModal(null)} title="Upload project document"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setModal(null)}>Cancel</button><button type="submit" form="doc-form" className="btn btn-primary" disabled={saving}>{saving ? "Uploading…" : "Upload"}</button></>}>
        <form id="doc-form" onSubmit={uploadDocument} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12"><label className="form-label" htmlFor="pd-title">Title</label>
            <input id="pd-title" className="form-control" required value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="pd-type">Type</label>
            <select id="pd-type" className="form-select" value={docForm.documentType} onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value })}>
              {["site_photo", "plan", "permit", "contract", "invoice", "other"].map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}</select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="pd-file">File (max 2 MB)</label>
            <input id="pd-file" type="file" className="form-control" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => setDocForm({ ...docForm, file: e.target.files?.[0] ?? null })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="pd-notes">Notes</label>
            <textarea id="pd-notes" className="form-control" rows={2} value={docForm.notes} onChange={(e) => setDocForm({ ...docForm, notes: e.target.value })} /></div>
        </form>
      </Modal>
    </>
  );
}
