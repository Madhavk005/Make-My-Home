"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Tabs, formatDate } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type BusinessProfile = {
  legalName: string; gstin: string; pan: string; phone: string; email: string;
  address: string; city: string; state: string; pincode: string; website: string; supportEmail: string;
};
type TaxSettings = {
  defaultGstPercent: number; pricesIncludeTax: boolean; gstin: string; invoicePrefix: string;
};
type NotificationSettings = {
  newEnquiry: boolean; paymentReceived: boolean; quotationDecision: boolean;
  projectUpdates: boolean; supportTickets: boolean; emailEnabled: boolean;
};
type SecuritySettings = {
  requireTwoPersonRefunds: boolean; sessionTimeoutMinutes: number;
  auditRetentionDays: number; allowPublicSignUp: boolean;
};
type BusinessData = {
  settings: {
    business_profile: BusinessProfile;
    tax_settings: TaxSettings;
    notification_settings: NotificationSettings;
    security_settings: SecuritySettings;
  };
  updatedAt: Record<string, string | null>;
};
type BranchRow = {
  id: string; name: string; code: string; address: string | null; city: string | null;
  state: string | null; pincode: string | null; phone: string | null; email: string | null;
  managerName: string | null; isActive: boolean; createdAt: string;
};

type SettingKey = keyof BusinessData["settings"];

const emptyBranch = {
  name: "", code: "", address: "", city: "", state: "", pincode: "",
  phone: "", email: "", managerName: "", isActive: true,
};

const notificationFields: Array<{ key: keyof NotificationSettings; label: string; help: string }> = [
  { key: "newEnquiry", label: "New enquiries", help: "Notify the sales team when a new enquiry arrives." },
  { key: "paymentReceived", label: "Payments received", help: "Notify finance when a payment is captured." },
  { key: "quotationDecision", label: "Quotation decisions", help: "Notify owners when a quotation is accepted or rejected." },
  { key: "projectUpdates", label: "Project updates", help: "Notify customers when a project update is posted." },
  { key: "supportTickets", label: "Support tickets", help: "Notify support when a ticket is created or escalated." },
  { key: "emailEnabled", label: "Email delivery", help: "Master switch for outbound notification emails." },
];

export function BusinessSettingsManager() {
  const [tab, setTab] = useState<SettingKey | "branches">("business_profile");
  const [data, setData] = useState<BusinessData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  const [branches, setBranches] = useState<BranchRow[]>([]);
  const [branchesLoading, setBranchesLoading] = useState(false);
  const [branchModal, setBranchModal] = useState(false);
  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [branchForm, setBranchForm] = useState(emptyBranch);
  const [modalError, setModalError] = useState("");

  const loadSettings = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const response = await fetch("/api/admin/settings/business", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as BusinessData & { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not load business settings.");
      setData(payload);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load business settings.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  const loadBranches = useCallback(async (silent = false) => {
    if (!silent) setBranchesLoading(true);
    try {
      const response = await fetch("/api/admin/settings/branches?pageSize=100", { cache: "no-store" });
      const payload = (await response.json().catch(() => ({}))) as { items?: BranchRow[]; error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not load branches.");
      setBranches(payload.items ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load branches.");
    } finally {
      if (!silent) setBranchesLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadSettings();
      void loadBranches();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadSettings, loadBranches]);

  useLiveRefresh(() => Promise.all([loadSettings(true), loadBranches(true)]).then(() => undefined));

  function updateSection<K extends SettingKey>(key: K, patch: Partial<BusinessData["settings"][K]>) {
    setData((current) => current ? {
      ...current,
      settings: { ...current.settings, [key]: { ...current.settings[key], ...patch } },
    } : current);
  }

  async function saveSection(key: SettingKey) {
    if (!data) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/admin/settings/business", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ key, value: data.settings[key] }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not save settings.");
      setNotice("Settings saved.");
      await loadSettings();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  function openBranch(branch?: BranchRow) {
    if (branch) {
      setEditingBranchId(branch.id);
      setBranchForm({
        name: branch.name, code: branch.code, address: branch.address ?? "",
        city: branch.city ?? "", state: branch.state ?? "", pincode: branch.pincode ?? "",
        phone: branch.phone ?? "", email: branch.email ?? "",
        managerName: branch.managerName ?? "", isActive: branch.isActive,
      });
    } else {
      setEditingBranchId(null);
      setBranchForm(emptyBranch);
    }
    setModalError("");
    setBranchModal(true);
  }

  async function saveBranch(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true); setModalError("");
    try {
      const response = await fetch(
        editingBranchId ? `/api/admin/settings/branches/${editingBranchId}` : "/api/admin/settings/branches",
        {
          method: editingBranchId ? "PATCH" : "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(branchForm),
        },
      );
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not save branch.");
      setBranchModal(false);
      setNotice(editingBranchId ? "Branch updated." : "Branch created.");
      await loadBranches();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not save branch.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteBranch(id: string) {
    if (!window.confirm("Delete this branch?")) return;
    setError(""); setNotice("");
    try {
      const response = await fetch(`/api/admin/settings/branches/${id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not delete branch.");
      setNotice("Branch deleted.");
      await loadBranches();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete branch.");
    }
  }

  if (loading && !data) return <div className="admin-empty">Loading business settings…</div>;

  return (
    <div className="mb-3">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-2">
        <div>
          <h2 className="mb-0">Business &amp; operations</h2>
          <div className="text-secondary small">Business identity, tax, notifications, security and branch network.</div>
        </div>
      </div>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs
        active={tab}
        onChange={(value) => setTab(value as SettingKey | "branches")}
        tabs={[
          { key: "business_profile", label: "Business profile" },
          { key: "tax_settings", label: "Tax & invoicing" },
          { key: "notification_settings", label: "Notifications" },
          { key: "security_settings", label: "Security" },
          { key: "branches", label: `Branches (${branches.length})` },
        ]}
      />

      {data && tab === "business_profile" ? (
        <div className="card"><div className="card-body">
          <div className="row g-3">
            <div className="col-md-6">
              <label className="form-label" htmlFor="bp-legal">Legal business name</label>
              <input id="bp-legal" className="form-control" required value={data.settings.business_profile.legalName}
                onChange={(e) => updateSection("business_profile", { legalName: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label" htmlFor="bp-gstin">GSTIN</label>
              <input id="bp-gstin" className="form-control" value={data.settings.business_profile.gstin}
                onChange={(e) => updateSection("business_profile", { gstin: e.target.value.toUpperCase() })} />
            </div>
            <div className="col-md-3">
              <label className="form-label" htmlFor="bp-pan">PAN</label>
              <input id="bp-pan" className="form-control" value={data.settings.business_profile.pan}
                onChange={(e) => updateSection("business_profile", { pan: e.target.value.toUpperCase() })} />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="bp-phone">Phone</label>
              <input id="bp-phone" className="form-control" value={data.settings.business_profile.phone}
                onChange={(e) => updateSection("business_profile", { phone: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="bp-email">Business email</label>
              <input id="bp-email" type="email" className="form-control" value={data.settings.business_profile.email}
                onChange={(e) => updateSection("business_profile", { email: e.target.value })} />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="bp-support">Support email</label>
              <input id="bp-support" type="email" className="form-control" value={data.settings.business_profile.supportEmail}
                onChange={(e) => updateSection("business_profile", { supportEmail: e.target.value })} />
            </div>
            <div className="col-12">
              <label className="form-label" htmlFor="bp-address">Address</label>
              <textarea id="bp-address" className="form-control" rows={2} value={data.settings.business_profile.address}
                onChange={(e) => updateSection("business_profile", { address: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label" htmlFor="bp-city">City</label>
              <input id="bp-city" className="form-control" value={data.settings.business_profile.city}
                onChange={(e) => updateSection("business_profile", { city: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label" htmlFor="bp-state">State</label>
              <input id="bp-state" className="form-control" value={data.settings.business_profile.state}
                onChange={(e) => updateSection("business_profile", { state: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label" htmlFor="bp-pin">Pincode</label>
              <input id="bp-pin" className="form-control" value={data.settings.business_profile.pincode}
                onChange={(e) => updateSection("business_profile", { pincode: e.target.value })} />
            </div>
            <div className="col-md-3">
              <label className="form-label" htmlFor="bp-web">Website</label>
              <input id="bp-web" className="form-control" value={data.settings.business_profile.website}
                onChange={(e) => updateSection("business_profile", { website: e.target.value })} />
            </div>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-3 mt-3">
            <button type="button" className="btn btn-primary" disabled={saving || data.settings.business_profile.legalName.trim().length < 2}
              onClick={() => saveSection("business_profile")}>{saving ? "Saving…" : "Save business profile"}</button>
            {data.updatedAt.business_profile ? <span className="small text-secondary">Last updated {formatDate(data.updatedAt.business_profile, true)}</span> : null}
          </div>
        </div></div>
      ) : null}

      {data && tab === "tax_settings" ? (
        <div className="card"><div className="card-body">
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label" htmlFor="ts-gst">Default GST %</label>
              <input id="ts-gst" type="number" min="0" max="100" step="0.01" className="form-control"
                value={data.settings.tax_settings.defaultGstPercent}
                onChange={(e) => updateSection("tax_settings", { defaultGstPercent: Number(e.target.value) })} />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="ts-prefix">Invoice prefix</label>
              <input id="ts-prefix" className="form-control" value={data.settings.tax_settings.invoicePrefix}
                onChange={(e) => updateSection("tax_settings", { invoicePrefix: e.target.value.toUpperCase() })} />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="ts-gstin">Tax GSTIN</label>
              <input id="ts-gstin" className="form-control" value={data.settings.tax_settings.gstin}
                onChange={(e) => updateSection("tax_settings", { gstin: e.target.value.toUpperCase() })} />
            </div>
            <div className="col-12">
              <label className="form-check">
                <input type="checkbox" className="form-check-input" checked={data.settings.tax_settings.pricesIncludeTax}
                  onChange={(e) => updateSection("tax_settings", { pricesIncludeTax: e.target.checked })} />
                <span className="form-check-label">Displayed prices include tax</span>
              </label>
            </div>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-3 mt-3">
            <button type="button" className="btn btn-primary" disabled={saving}
              onClick={() => saveSection("tax_settings")}>{saving ? "Saving…" : "Save tax settings"}</button>
            {data.updatedAt.tax_settings ? <span className="small text-secondary">Last updated {formatDate(data.updatedAt.tax_settings, true)}</span> : null}
          </div>
        </div></div>
      ) : null}

      {data && tab === "notification_settings" ? (
        <div className="card"><div className="card-body">
          <div className="row g-3">
            {notificationFields.map((field) => (
              <div key={field.key} className="col-md-6">
                <div className="p-3 border rounded-3 h-100">
                  <label className="form-check form-switch mb-1">
                    <input type="checkbox" className="form-check-input"
                      checked={data.settings.notification_settings[field.key]}
                      onChange={(e) => updateSection("notification_settings", { [field.key]: e.target.checked })} />
                    <span className="form-check-label fw-semibold">{field.label}</span>
                  </label>
                  <div className="small text-secondary">{field.help}</div>
                </div>
              </div>
            ))}
          </div>
          <div className="d-flex flex-wrap align-items-center gap-3 mt-3">
            <button type="button" className="btn btn-primary" disabled={saving}
              onClick={() => saveSection("notification_settings")}>{saving ? "Saving…" : "Save notifications"}</button>
            {data.updatedAt.notification_settings ? <span className="small text-secondary">Last updated {formatDate(data.updatedAt.notification_settings, true)}</span> : null}
          </div>
        </div></div>
      ) : null}

      {data && tab === "security_settings" ? (
        <div className="card"><div className="card-body">
          <div className="row g-3">
            <div className="col-md-4">
              <label className="form-label" htmlFor="ss-timeout">Session timeout (minutes)</label>
              <input id="ss-timeout" type="number" min="15" max="10080" className="form-control"
                value={data.settings.security_settings.sessionTimeoutMinutes}
                onChange={(e) => updateSection("security_settings", { sessionTimeoutMinutes: Number(e.target.value) })} />
            </div>
            <div className="col-md-4">
              <label className="form-label" htmlFor="ss-retention">Audit log retention (days)</label>
              <input id="ss-retention" type="number" min="30" max="3650" className="form-control"
                value={data.settings.security_settings.auditRetentionDays}
                onChange={(e) => updateSection("security_settings", { auditRetentionDays: Number(e.target.value) })} />
            </div>
            <div className="col-12 d-flex flex-column gap-2">
              <label className="form-check form-switch">
                <input type="checkbox" className="form-check-input" checked={data.settings.security_settings.requireTwoPersonRefunds}
                  onChange={(e) => updateSection("security_settings", { requireTwoPersonRefunds: e.target.checked })} />
                <span className="form-check-label">Require two-person approval for refunds</span>
              </label>
              <label className="form-check form-switch">
                <input type="checkbox" className="form-check-input" checked={data.settings.security_settings.allowPublicSignUp}
                  onChange={(e) => updateSection("security_settings", { allowPublicSignUp: e.target.checked })} />
                <span className="form-check-label">Allow public customer sign-up (mirrors platform toggle)</span>
              </label>
            </div>
          </div>
          <div className="d-flex flex-wrap align-items-center gap-3 mt-3">
            <button type="button" className="btn btn-primary" disabled={saving}
              onClick={() => saveSection("security_settings")}>{saving ? "Saving…" : "Save security settings"}</button>
            {data.updatedAt.security_settings ? <span className="small text-secondary">Last updated {formatDate(data.updatedAt.security_settings, true)}</span> : null}
          </div>
        </div></div>
      ) : null}

      {tab === "branches" ? (
        <>
          <div className="admin-toolbar">
            <button type="button" className="btn btn-primary" onClick={() => openBranch()}>Add branch</button>
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Branch</th><th>Location</th><th>Contact</th><th>Manager</th><th>Status</th><th /></tr></thead>
            <tbody>
              {branchesLoading ? <EmptyRow colSpan={6} label="Loading branches…" /> : branches.length === 0 ? (
                <EmptyRow colSpan={6} label="No branches configured yet." />
              ) : branches.map((branch) => (
                <tr key={branch.id}>
                  <td><div className="fw-semibold">{branch.name}</div><div className="small text-secondary font-monospace">{branch.code}</div></td>
                  <td className="small">{[branch.address, branch.city, branch.state, branch.pincode].filter(Boolean).join(", ") || "—"}</td>
                  <td className="small"><div>{branch.phone ?? "—"}</div><div className="text-secondary">{branch.email ?? "—"}</div></td>
                  <td className="small">{branch.managerName ?? "—"}</td>
                  <td><span className={`badge ${branch.isActive ? "bg-green-lt" : "bg-secondary-lt"}`}>{branch.isActive ? "Active" : "Inactive"}</span></td>
                  <td className="text-end"><div className="d-flex justify-content-end gap-1">
                    <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openBranch(branch)}>Edit</button>
                    <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteBranch(branch.id)}>Delete</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
        </>
      ) : null}

      <Modal
        open={branchModal}
        onClose={() => setBranchModal(false)}
        title={editingBranchId ? "Edit branch" : "Add branch"}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setBranchModal(false)}>Cancel</button>
            <button type="submit" form="branch-settings-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save branch"}</button>
          </>
        }
      >
        <form id="branch-settings-form" onSubmit={saveBranch} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-8">
            <label className="form-label" htmlFor="br-name">Branch name</label>
            <input id="br-name" className="form-control" required minLength={2} maxLength={160} value={branchForm.name}
              onChange={(e) => setBranchForm({ ...branchForm, name: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-code">Code</label>
            <input id="br-code" className="form-control text-uppercase font-monospace" required minLength={2} maxLength={40} value={branchForm.code}
              onChange={(e) => setBranchForm({ ...branchForm, code: e.target.value.toUpperCase() })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="br-address">Address</label>
            <textarea id="br-address" className="form-control" rows={2} value={branchForm.address}
              onChange={(e) => setBranchForm({ ...branchForm, address: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-city">City</label>
            <input id="br-city" className="form-control" value={branchForm.city}
              onChange={(e) => setBranchForm({ ...branchForm, city: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-state">State</label>
            <input id="br-state" className="form-control" value={branchForm.state}
              onChange={(e) => setBranchForm({ ...branchForm, state: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-pin">Pincode</label>
            <input id="br-pin" className="form-control" value={branchForm.pincode}
              onChange={(e) => setBranchForm({ ...branchForm, pincode: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-phone">Phone</label>
            <input id="br-phone" className="form-control" value={branchForm.phone}
              onChange={(e) => setBranchForm({ ...branchForm, phone: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-email">Email</label>
            <input id="br-email" type="email" className="form-control" value={branchForm.email}
              onChange={(e) => setBranchForm({ ...branchForm, email: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="br-manager">Manager name</label>
            <input id="br-manager" className="form-control" value={branchForm.managerName}
              onChange={(e) => setBranchForm({ ...branchForm, managerName: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-check">
              <input type="checkbox" className="form-check-input" checked={branchForm.isActive}
                onChange={(e) => setBranchForm({ ...branchForm, isActive: e.target.checked })} />
              <span className="form-check-label">Active branch</span>
            </label>
          </div>
        </form>
      </Modal>
    </div>
  );
}
