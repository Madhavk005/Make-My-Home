"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLiveRefresh } from "./live-refresh";
import {
  EmptyRow,
  ErrorAlert,
  Modal,
  NoticeAlert,
  Tabs,
  formatDate,
  formatMoney,
} from "./ui";

type Detail = {
  customer: {
    id: string;
    name: string;
    phone: string;
    email: string | null;
    location: string | null;
    status: string;
    segment: string | null;
    tags: string[];
    notes: string | null;
    defaultPropertyType: string | null;
    phoneVerified: boolean;
    accountEmail: string | null;
    createdAt: string;
    updatedAt: string;
  };
  enquiries: Array<{ id: string; reference: string; status: string; serviceName: string | null; createdAt: string; quotationStatus: string | null }>;
  quotations: Array<{ id: string; quotationNumber: string; enquiryId: string; status: string; customerDecision: string | null; totalPaise: number; versionNumber: number; validUntil: string | null }>;
  orders: Array<{ id: string; reference: string; amount: number; status: string; createdAt: string; projectId: string | null; projectCode: string | null; projectStatus: string | null }>;
  payments: Array<{ id: string; amountPaise: number; status: string; method: string | null; utr: string | null; createdAt: string; orderReference: string }>;
  projects: Array<{ id: string; projectCode: string; title: string; status: string; progressPercent: number; budgetPaise: number; updatedAt: string }>;
  documents: Array<{ id: string; documentType: string; title: string; fileName: string; mimeType: string; sizeBytes: number; notes: string | null; uploadedBy: string | null; createdAt: string }>;
  activity: Array<{ id: string; entityType: string; eventType: string; detail: Record<string, unknown>; createdAt: string }>;
  followups: Array<{ id: string; enquiryId: string; enquiryReference: string; dueAt: string; channel: string; note: string; status: string }>;
};

const STATUSES = ["active", "prospect", "inactive", "blocked"];
const SEGMENTS = ["individual", "contractor", "builder", "architect", "business", "vip"];
const DOC_TYPES = ["kyc", "contract", "quotation", "invoice", "site_photo", "plan", "permit", "other"];

export function CustomerDetail({ id, canWrite }: { id: string; canWrite: boolean }) {
  const [data, setData] = useState<Detail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("overview");
  const [editOpen, setEditOpen] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [docOpen, setDocOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");
  const [note, setNote] = useState("");
  const [editForm, setEditForm] = useState({
    name: "", phone: "", email: "", location: "", status: "active", segment: "", tags: "", notes: "", defaultPropertyType: "",
  });
  const [docForm, setDocForm] = useState({ title: "", documentType: "kyc", notes: "", file: null as File | null });

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const response = await fetch(`/api/admin/customers/${id}`, { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as Detail & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not load customer.");
      setData(payload);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load customer.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    const timer = window.setTimeout(load, 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  if (loading && !data) return <div className="admin-empty">Loading customer…</div>;
  if (error && !data) return <ErrorAlert message={error} />;
  if (!data) return <div className="admin-empty">Customer not found.</div>;
  const { customer } = data;

  function openEdit() {
    setEditForm({
      name: customer.name,
      phone: customer.phone,
      email: customer.email ?? "",
      location: customer.location ?? "",
      status: customer.status,
      segment: customer.segment ?? "",
      tags: customer.tags.join(", "),
      notes: customer.notes ?? "",
      defaultPropertyType: customer.defaultPropertyType ?? "",
    });
    setModalError("");
    setEditOpen(true);
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/customers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editForm),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not update customer.");
      setEditOpen(false);
      setNotice("Customer updated.");
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not update customer.");
    } finally {
      setSaving(false);
    }
  }

  async function saveNote(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/customers/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add_note", note }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not add note.");
      setNoteOpen(false);
      setNote("");
      setNotice("Note added.");
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not add note.");
    } finally {
      setSaving(false);
    }
  }

  async function uploadDocument(event: React.FormEvent) {
    event.preventDefault();
    if (!docForm.file) {
      setModalError("Choose a file to upload.");
      return;
    }
    setSaving(true);
    setModalError("");
    try {
      const file = docForm.file;
      if (file.size > 2 * 1024 * 1024) {
        throw new Error("File must be 2 MB or smaller.");
      }
      const dataBase64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const result = String(reader.result ?? "");
          resolve(result.includes(",") ? result.split(",")[1] : result);
        };
        reader.onerror = () => reject(new Error("Could not read file."));
        reader.readAsDataURL(file);
      });
      const response = await fetch("/api/admin/documents", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          entityType: "customer",
          entityId: id,
          title: docForm.title,
          documentType: docForm.documentType,
          notes: docForm.notes,
          file: { fileName: file.name, mimeType: file.type || "application/octet-stream", sizeBytes: file.size, dataBase64 },
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not upload document.");
      setDocOpen(false);
      setDocForm({ title: "", documentType: "kyc", notes: "", file: null });
      setNotice("Document uploaded.");
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not upload document.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <div className="card mb-3">
        <div className="card-body">
          <div className="d-flex flex-wrap align-items-start justify-content-between gap-3">
            <div>
              <div className="d-flex flex-wrap align-items-center gap-2">
                <h2 className="mb-0">{customer.name}</h2>
                <span className="badge bg-blue-lt">{customer.status}</span>
                {customer.segment ? <span className="badge bg-secondary-lt">{customer.segment}</span> : null}
                {customer.phoneVerified ? <span className="badge bg-green-lt">Phone verified</span> : null}
              </div>
              <div className="text-secondary mt-1">
                {customer.phone} · {customer.email ?? "No email"} · {customer.location ?? "Location not set"}
              </div>
              <div className="text-secondary small mt-1">
                Customer since {formatDate(customer.createdAt)} · Updated {formatDate(customer.updatedAt, true)}
              </div>
              {customer.tags.length > 0 ? (
                <div className="mt-2 d-flex flex-wrap gap-1">
                  {customer.tags.map((tag) => <span key={tag} className="badge bg-azure-lt">{tag}</span>)}
                </div>
              ) : null}
            </div>
            {canWrite ? (
              <div className="d-flex flex-wrap gap-2">
                <button type="button" className="btn btn-outline-secondary" onClick={() => { setNote(""); setModalError(""); setNoteOpen(true); }}>
                  Add note
                </button>
                <button type="button" className="btn btn-outline-secondary" onClick={() => { setModalError(""); setDocOpen(true); }}>
                  Upload document
                </button>
                <button type="button" className="btn btn-primary" onClick={openEdit}>Edit customer</button>
              </div>
            ) : null}
          </div>
          {customer.notes ? (
            <div className="mt-3 p-3 bg-light rounded-3 small"><strong>Internal notes:</strong> {customer.notes}</div>
          ) : null}
        </div>
      </div>

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "overview", label: `Overview` },
          { key: "enquiries", label: `Enquiries (${data.enquiries.length})` },
          { key: "quotations", label: `Quotations (${data.quotations.length})` },
          { key: "orders", label: `Orders (${data.orders.length})` },
          { key: "payments", label: `Payments (${data.payments.length})` },
          { key: "projects", label: `Projects (${data.projects.length})` },
          { key: "documents", label: `Documents (${data.documents.length})` },
          { key: "activity", label: "Activity" },
        ]}
      />

      {tab === "overview" ? (
        <div className="row row-cards">
          <div className="col-lg-6">
            <div className="card h-100">
              <div className="card-header"><h3 className="card-title">Upcoming follow-ups</h3></div>
              <div className="table-responsive">
                <table className="table card-table">
                  <thead><tr><th>Enquiry</th><th>Due</th><th>Channel</th><th>Note</th><th>Status</th></tr></thead>
                  <tbody>
                    {data.followups.length === 0 ? <EmptyRow colSpan={5} label="No follow-ups scheduled." /> : data.followups.map((item) => (
                      <tr key={item.id}>
                        <td><Link href={`/admin/enquiries/${item.enquiryId}`}>{item.enquiryReference}</Link></td>
                        <td>{formatDate(item.dueAt, true)}</td>
                        <td>{item.channel}</td>
                        <td className="small">{item.note}</td>
                        <td><span className="badge bg-secondary-lt">{item.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
          <div className="col-lg-6">
            <div className="card h-100">
              <div className="card-header"><h3 className="card-title">Account summary</h3></div>
              <div className="card-body">
                <dl className="row mb-0">
                  <dt className="col-5 text-secondary">Linked login</dt><dd className="col-7">{customer.accountEmail ?? "Not linked"}</dd>
                  <dt className="col-5 text-secondary">Property type</dt><dd className="col-7">{customer.defaultPropertyType ?? "—"}</dd>
                  <dt className="col-5 text-secondary">Enquiries</dt><dd className="col-7">{data.enquiries.length}</dd>
                  <dt className="col-5 text-secondary">Orders</dt><dd className="col-7">{data.orders.length}</dd>
                  <dt className="col-5 text-secondary">Projects</dt><dd className="col-7">{data.projects.length}</dd>
                  <dt className="col-5 text-secondary">Documents</dt><dd className="col-7">{data.documents.length}</dd>
                </dl>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {tab === "enquiries" ? (
        <div className="card"><div className="table-responsive"><table className="table card-table">
          <thead><tr><th>Reference</th><th>Service</th><th>Status</th><th>Quotation</th><th>Created</th><th /></tr></thead>
          <tbody>
            {data.enquiries.length === 0 ? <EmptyRow colSpan={6} /> : data.enquiries.map((row) => (
              <tr key={row.id}>
                <td className="font-monospace">{row.reference}</td>
                <td>{row.serviceName ?? "—"}</td>
                <td><span className="badge bg-blue-lt">{row.status}</span></td>
                <td>{row.quotationStatus ?? "—"}</td>
                <td>{formatDate(row.createdAt)}</td>
                <td className="text-end"><Link href={`/admin/enquiries/${row.id}`} className="btn btn-sm btn-outline-secondary">Open</Link></td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      ) : null}

      {tab === "quotations" ? (
        <div className="card"><div className="table-responsive"><table className="table card-table">
          <thead><tr><th>Quotation</th><th>Version</th><th>Status</th><th>Decision</th><th>Total</th><th>Valid until</th><th /></tr></thead>
          <tbody>
            {data.quotations.length === 0 ? <EmptyRow colSpan={7} /> : data.quotations.map((row) => (
              <tr key={row.id}>
                <td className="font-monospace">{row.quotationNumber}</td>
                <td>v{row.versionNumber}</td>
                <td><span className="badge bg-blue-lt">{row.status}</span></td>
                <td>{row.customerDecision ?? "—"}</td>
                <td>{formatMoney(row.totalPaise)}</td>
                <td>{row.validUntil ?? "—"}</td>
                <td className="text-end"><Link href={`/admin/enquiries/${row.enquiryId}`} className="btn btn-sm btn-outline-secondary">View</Link></td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      ) : null}

      {tab === "orders" ? (
        <div className="card"><div className="table-responsive"><table className="table card-table">
          <thead><tr><th>Order</th><th>Amount</th><th>Status</th><th>Project</th><th>Created</th></tr></thead>
          <tbody>
            {data.orders.length === 0 ? <EmptyRow colSpan={5} /> : data.orders.map((row) => (
              <tr key={row.id}>
                <td className="font-monospace">{row.reference}</td>
                <td>{formatMoney(Math.round(row.amount * 100))}</td>
                <td><span className="badge bg-blue-lt">{row.status}</span></td>
                <td>{row.projectId ? <Link href={`/admin/projects/${row.projectId}`}>{row.projectCode}</Link> : "—"}</td>
                <td>{formatDate(row.createdAt)}</td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      ) : null}

      {tab === "payments" ? (
        <div className="card"><div className="table-responsive"><table className="table card-table">
          <thead><tr><th>Order</th><th>Amount</th><th>Status</th><th>Method</th><th>UTR</th><th>Created</th></tr></thead>
          <tbody>
            {data.payments.length === 0 ? <EmptyRow colSpan={6} /> : data.payments.map((row) => (
              <tr key={row.id}>
                <td className="font-monospace">{row.orderReference}</td>
                <td>{formatMoney(row.amountPaise)}</td>
                <td><span className="badge bg-secondary-lt">{row.status}</span></td>
                <td>{row.method ?? "—"}</td>
                <td>{row.utr ?? "—"}</td>
                <td>{formatDate(row.createdAt, true)}</td>
              </tr>
            ))}
          </tbody>
        </table></div></div>
      ) : null}

      {tab === "projects" ? (
        <div className="row row-cards">
          {data.projects.length === 0 ? <div className="col-12"><div className="card card-body admin-empty">No projects yet.</div></div> : data.projects.map((row) => (
            <div key={row.id} className="col-md-6">
              <div className="card h-100">
                <div className="card-body">
                  <div className="d-flex justify-content-between align-items-start gap-2">
                    <div>
                      <div className="font-monospace small text-secondary">{row.projectCode}</div>
                      <h3 className="mb-1">{row.title}</h3>
                    </div>
                    <span className="badge bg-blue-lt">{row.status.replace(/_/g, " ")}</span>
                  </div>
                  <div className="admin-progress my-2"><span style={{ width: `${row.progressPercent}%` }} /></div>
                  <div className="d-flex justify-content-between small text-secondary">
                    <span>{row.progressPercent}% complete</span>
                    <span>Budget {formatMoney(row.budgetPaise)}</span>
                  </div>
                  <Link href={`/admin/projects/${row.id}`} className="btn btn-sm btn-outline-primary mt-3">Open project workspace</Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {tab === "documents" ? (
        <div className="card">
          {canWrite ? (
            <div className="card-header"><button type="button" className="btn btn-sm btn-primary" onClick={() => { setModalError(""); setDocOpen(true); }}>Upload document</button></div>
          ) : null}
          <div className="table-responsive"><table className="table card-table">
            <thead><tr><th>Title</th><th>Type</th><th>File</th><th>Size</th><th>Uploaded by</th><th>Uploaded</th><th /></tr></thead>
            <tbody>
              {data.documents.length === 0 ? <EmptyRow colSpan={7} label="No documents uploaded." /> : data.documents.map((doc) => (
                <tr key={doc.id}>
                  <td>{doc.title}{doc.notes ? <div className="small text-secondary">{doc.notes}</div> : null}</td>
                  <td><span className="badge bg-secondary-lt">{doc.documentType}</span></td>
                  <td>{doc.fileName}</td>
                  <td>{Math.ceil(doc.sizeBytes / 1024)} KB</td>
                  <td className="small text-secondary">{doc.uploadedBy ?? "—"}</td>
                  <td className="small">{formatDate(doc.createdAt)}</td>
                  <td className="text-end">
                    <div className="d-flex justify-content-end gap-1">
                      <a href={`/api/admin/documents/${doc.id}`} target="_blank" rel="noopener noreferrer" className="btn btn-sm btn-outline-secondary">View</a>
                      {canWrite ? (
                        <button type="button" className="btn btn-sm btn-outline-danger"
                          onClick={async () => {
                            if (!window.confirm("Delete this document permanently?")) return;
                            const response = await fetch(`/api/admin/documents/${doc.id}`, { method: "DELETE" });
                            if (response.ok) { setNotice("Document deleted."); await load(); }
                          }}>Delete</button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table></div>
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
        open={editOpen}
        onClose={() => setEditOpen(false)}
        title="Edit customer"
        size="lg"
        footer={<>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setEditOpen(false)}>Cancel</button>
          <button type="submit" form="edit-customer-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
        </>}
      >
        <form id="edit-customer-form" onSubmit={saveEdit} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6"><label className="form-label" htmlFor="e-name">Name</label>
            <input id="e-name" className="form-control" required value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="e-phone">Phone</label>
            <input id="e-phone" className="form-control" required value={editForm.phone} onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="e-email">Email</label>
            <input id="e-email" type="email" className="form-control" value={editForm.email} onChange={(e) => setEditForm({ ...editForm, email: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="e-location">Location</label>
            <input id="e-location" className="form-control" value={editForm.location} onChange={(e) => setEditForm({ ...editForm, location: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="e-status">Status</label>
            <select id="e-status" className="form-select" value={editForm.status} onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}>
              {STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="e-segment">Segment</label>
            <select id="e-segment" className="form-select" value={editForm.segment} onChange={(e) => setEditForm({ ...editForm, segment: e.target.value })}>
              <option value="">Not set</option>
              {SEGMENTS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="e-property">Property type</label>
            <input id="e-property" className="form-control" value={editForm.defaultPropertyType} onChange={(e) => setEditForm({ ...editForm, defaultPropertyType: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="e-tags">Tags</label>
            <input id="e-tags" className="form-control" value={editForm.tags} onChange={(e) => setEditForm({ ...editForm, tags: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="e-notes">Internal notes</label>
            <textarea id="e-notes" className="form-control" rows={3} value={editForm.notes} onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal
        open={noteOpen}
        onClose={() => setNoteOpen(false)}
        title="Add customer note"
        footer={<>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setNoteOpen(false)}>Cancel</button>
          <button type="submit" form="customer-note-form" className="btn btn-primary" disabled={saving}>Add note</button>
        </>}
      >
        <form id="customer-note-form" onSubmit={saveNote}>
          <ErrorAlert message={modalError} />
          <textarea className="form-control" rows={4} required maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Visibility: internal admin team" />
        </form>
      </Modal>

      <Modal
        open={docOpen}
        onClose={() => setDocOpen(false)}
        title="Upload document"
        footer={<>
          <button type="button" className="btn btn-outline-secondary" onClick={() => setDocOpen(false)}>Cancel</button>
          <button type="submit" form="doc-upload-form" className="btn btn-primary" disabled={saving}>{saving ? "Uploading…" : "Upload"}</button>
        </>}
      >
        <form id="doc-upload-form" onSubmit={uploadDocument} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12"><label className="form-label" htmlFor="d-title">Document title</label>
            <input id="d-title" className="form-control" required value={docForm.title} onChange={(e) => setDocForm({ ...docForm, title: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="d-type">Type</label>
            <select id="d-type" className="form-select" value={docForm.documentType} onChange={(e) => setDocForm({ ...docForm, documentType: e.target.value })}>
              {DOC_TYPES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="d-file">File (JPG, PNG, WebP, PDF · max 2 MB)</label>
            <input id="d-file" type="file" className="form-control" accept=".jpg,.jpeg,.png,.webp,.pdf" onChange={(e) => setDocForm({ ...docForm, file: e.target.files?.[0] ?? null })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="d-notes">Notes</label>
            <textarea id="d-notes" className="form-control" rows={2} value={docForm.notes} onChange={(e) => setDocForm({ ...docForm, notes: e.target.value })} /></div>
        </form>
      </Modal>
    </>
  );
}
