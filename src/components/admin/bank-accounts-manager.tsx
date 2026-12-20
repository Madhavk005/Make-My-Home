"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, formatDate } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type BankAccount = {
  id: string;
  label: string;
  bankName: string;
  accountHolderName: string;
  accountNumberMasked: string;
  accountNumberLast4: string;
  ifscCode: string;
  branchName: string | null;
  accountType: string;
  upiVpa: string | null;
  verificationStatus: "unverified" | "verified" | "rejected";
  verifiedAt: string | null;
  verifiedBy: string | null;
  verificationMethod: string | null;
  verificationReference: string | null;
  isEnabled: boolean;
  isPrimary: boolean;
  settlementStatus: "not_configured" | "active" | "inactive";
  settlementActivatedAt: string | null;
  settlementActivatedBy: string | null;
  gatewayReceivingAccountRef: string | null;
  notes: string | null;
  createdBy: string;
  createdAt: string;
  updatedBy: string;
  updatedAt: string;
};

type HistoryResponse = {
  verifications: Array<{
    id: string;
    action: string;
    method: string;
    evidenceReference: string | null;
    notes: string | null;
    performedBy: string;
    verifierName: string | null;
    createdAt: string;
  }>;
  auditLogs: Array<{
    id: string;
    actorEmail: string | null;
    action: string;
    details: Record<string, unknown>;
    createdAt: string;
  }>;
};

type FormState = {
  label: string;
  bankName: string;
  accountHolderName: string;
  accountNumber: string;
  ifscCode: string;
  branchName: string;
  accountType: string;
  upiVpa: string;
  notes: string;
};

const EMPTY_FORM: FormState = {
  label: "",
  bankName: "",
  accountHolderName: "",
  accountNumber: "",
  ifscCode: "",
  branchName: "",
  accountType: "savings",
  upiVpa: "",
  notes: "",
};

function badgeClass(value: string): string {
  if (["verified", "active"].includes(value)) return "bg-green-lt";
  if (["rejected", "inactive"].includes(value)) return "bg-red-lt";
  if (value === "unverified") return "bg-yellow-lt";
  return "bg-secondary-lt";
}

export function BankAccountsManager({
  initialAccounts,
  initialActivationAllowed,
  permissions,
  isSuperAdmin,
}: {
  initialAccounts: BankAccount[];
  initialActivationAllowed: boolean;
  permissions: string[];
  isSuperAdmin: boolean;
}) {
  const can = (permission: string) => isSuperAdmin || permissions.includes(permission);
  const [accounts, setAccounts] = useState(initialAccounts);
  const [activationAllowed, setActivationAllowed] = useState(initialActivationAllowed);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const [verifyTarget, setVerifyTarget] = useState<BankAccount | null>(null);
  const [verifyForm, setVerifyForm] = useState({
    status: "verified",
    method: "penny_drop",
    evidenceReference: "",
    verifierName: "",
    notes: "",
  });

  const [activateTarget, setActivateTarget] = useState<BankAccount | null>(null);
  const [activateForm, setActivateForm] = useState({
    confirm: false,
    gatewayReceivingAccountRef: "",
    notes: "",
  });

  const [primaryTarget, setPrimaryTarget] = useState<BankAccount | null>(null);
  const [primaryConfirm, setPrimaryConfirm] = useState({ confirm: false, last4: "" });

  const [historyTarget, setHistoryTarget] = useState<BankAccount | null>(null);
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);

  const reload = useCallback(async () => {
    const response = await fetch("/api/admin/bank-accounts", { cache: "no-store" });
    const data = (await response.json().catch(() => ({}))) as {
      accounts?: BankAccount[];
      activationGate?: { activationAllowed?: boolean };
      error?: string;
    };
    if (!response.ok) throw new Error(data.error || "Could not load bank accounts.");
    setAccounts(data.accounts ?? []);
    if (typeof data.activationGate?.activationAllowed === "boolean") {
      setActivationAllowed(data.activationGate.activationAllowed);
    }
  }, []);

  useLiveRefresh(reload);

  async function runAction(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await reload();
      setNotice(success);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  function openCreate() {
    setEditing(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEdit(account: BankAccount) {
    setEditing(account);
    setForm({
      label: account.label,
      bankName: account.bankName,
      accountHolderName: account.accountHolderName,
      accountNumber: "",
      ifscCode: account.ifscCode,
      branchName: account.branchName ?? "",
      accountType: account.accountType,
      upiVpa: account.upiVpa ?? "",
      notes: account.notes ?? "",
    });
    setFormOpen(true);
  }

  async function submitForm() {
    const payload: Record<string, unknown> = { ...form };
    if (editing && !form.accountNumber.trim()) delete payload.accountNumber;
    const response = await fetch(
      editing ? `/api/admin/bank-accounts/${editing.id}` : "/api/admin/bank-accounts",
      {
        method: editing ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      },
    );
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not save bank account.");
    setFormOpen(false);
  }

  async function submitVerification() {
    if (!verifyTarget) return;
    const response = await fetch(`/api/admin/bank-accounts/${verifyTarget.id}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(verifyForm),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not record verification.");
    setVerifyTarget(null);
    setVerifyForm({ status: "verified", method: "penny_drop", evidenceReference: "", verifierName: "", notes: "" });
  }

  async function submitActivation() {
    if (!activateTarget) return;
    const response = await fetch(`/api/admin/bank-accounts/${activateTarget.id}/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(activateForm),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not activate settlement account.");
    setActivateTarget(null);
    setActivateForm({ confirm: false, gatewayReceivingAccountRef: "", notes: "" });
  }

  async function submitPrimary() {
    if (!primaryTarget) return;
    const response = await fetch(`/api/admin/bank-accounts/${primaryTarget.id}/primary`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: primaryConfirm.confirm, confirmationLast4: primaryConfirm.last4 }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not change primary account.");
    setPrimaryTarget(null);
    setPrimaryConfirm({ confirm: false, last4: "" });
  }

  async function deactivate(account: BankAccount) {
    const reason = window.prompt("Reason for deactivating gateway settlement for this account:");
    if (!reason) return;
    await runAction(async () => {
      const response = await fetch(`/api/admin/bank-accounts/${account.id}/deactivate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not deactivate settlement.");
    }, "Settlement account deactivated.");
  }

  async function toggleEnabled(account: BankAccount) {
    await runAction(async () => {
      const response = await fetch(`/api/admin/bank-accounts/${account.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled: !account.isEnabled }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not update account.");
    }, account.isEnabled ? "Bank account disabled." : "Bank account enabled.");
  }

  useEffect(() => {
    if (!historyTarget) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setHistoryLoading(true);
      setHistory(null);
      (async () => {
        try {
          const response = await fetch(`/api/admin/bank-accounts/${historyTarget.id}`, { cache: "no-store" });
          const data = (await response.json().catch(() => ({}))) as HistoryResponse & { error?: string };
          if (!response.ok) throw new Error(data.error || "Could not load history.");
          if (!cancelled) setHistory(data);
        } catch (caught) {
          if (!cancelled) setError(caught instanceof Error ? caught.message : "Could not load history.");
        } finally {
          if (!cancelled) setHistoryLoading(false);
        }
      })();
    }, 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [historyTarget]);

  const settledAccount = accounts.find((account) => account.settlementStatus === "active");

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />

      {!activationAllowed ? (
        <div className="alert alert-warning" role="status">
          Production settlement activation is locked until the supplied account details are independently
          verified and the YOUPI-PG merchant receiving account is confirmed. Activate the receiving account
          in the YOUPI-PG merchant admin manually; this panel never sends bank details to customer checkout
          APIs. No production account is auto-activated.
        </div>
      ) : null}
      {settledAccount ? (
        <div className="alert alert-info">
          Current gateway settlement destination: <strong>{settledAccount.bankName}</strong>{" "}
          {settledAccount.accountNumberMasked} ({settledAccount.gatewayReceivingAccountRef ?? "gateway ref not recorded"}).
          Payment success is not treated as a bank credit; reconcile settlement reports against bank credits.
        </div>
      ) : (
        <div className="alert alert-secondary">
          No gateway settlement receiving account is marked active in MMH. YOUPI-PG settles directly to the
          merchant UPI/bank account configured in the gateway admin; record that configuration only after
          independent verification.
        </div>
      )}

      <div className="admin-toolbar">
        <div className="text-secondary small">
          Account numbers are encrypted at rest and only shown masked. Sensitive verification and activation
          actions are restricted to Super Admin / explicitly authorised Finance Admin.
        </div>
        {can("bank_accounts:add") ? (
          <button type="button" className="btn btn-primary ms-auto" onClick={openCreate}>
            Add bank account
          </button>
        ) : null}
      </div>

      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Bank / IFSC</th>
                <th>UPI ID</th>
                <th>Verification</th>
                <th>Settlement</th>
                <th>Enabled</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {accounts.length === 0 ? (
                <EmptyRow colSpan={7} label="No bank accounts recorded yet. Add the proposed SBI account only for verification review; it is not activated automatically." />
              ) : (
                accounts.map((account) => (
                  <tr key={account.id}>
                    <td>
                      <div className="fw-semibold">
                        {account.label}{" "}
                        {account.isPrimary ? <span className="badge bg-blue-lt">Primary</span> : null}
                      </div>
                      <div className="font-monospace">{account.accountNumberMasked}</div>
                      <div className="small text-secondary">{account.accountHolderName}</div>
                    </td>
                    <td>
                      <div>{account.bankName}</div>
                      <div className="small text-secondary font-monospace">
                        {account.ifscCode}
                        {account.branchName ? ` · ${account.branchName}` : ""}
                      </div>
                      <div className="small text-secondary">{account.accountType}</div>
                    </td>
                    <td className="small">{account.upiVpa ?? "—"}</td>
                    <td>
                      <span className={`badge ${badgeClass(account.verificationStatus)}`}>
                        {account.verificationStatus}
                      </span>
                      <div className="small text-secondary mt-1">
                        {account.verifiedAt ? formatDate(account.verifiedAt, true) : "Not verified"}
                      </div>
                      {account.verifiedBy ? (
                        <div className="small text-secondary">{account.verifiedBy}</div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${badgeClass(account.settlementStatus)}`}>
                        {account.settlementStatus.replace(/_/g, " ")}
                      </span>
                      {account.settlementActivatedAt ? (
                        <div className="small text-secondary mt-1">
                          {formatDate(account.settlementActivatedAt, true)}
                        </div>
                      ) : null}
                      {account.gatewayReceivingAccountRef ? (
                        <div className="small text-secondary">{account.gatewayReceivingAccountRef}</div>
                      ) : null}
                    </td>
                    <td>
                      <span className={`badge ${account.isEnabled ? "bg-green-lt" : "bg-secondary-lt"}`}>
                        {account.isEnabled ? "enabled" : "disabled"}
                      </span>
                    </td>
                    <td>
                      <div className="d-flex flex-wrap gap-1">
                        {can("bank_accounts:edit") ? (
                          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openEdit(account)}>
                            Edit
                          </button>
                        ) : null}
                        {can("bank_accounts:verify") ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => {
                              setVerifyTarget(account);
                              setVerifyForm({
                                status: account.verificationStatus === "verified" ? "verified" : "verified",
                                method: account.verificationMethod || "penny_drop",
                                evidenceReference: "",
                                verifierName: "",
                                notes: "",
                              });
                            }}
                          >
                            Verify
                          </button>
                        ) : null}
                        {can("bank_accounts:change_primary") && !account.isPrimary ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => {
                              setPrimaryTarget(account);
                              setPrimaryConfirm({ confirm: false, last4: "" });
                            }}
                          >
                            Make primary
                          </button>
                        ) : null}
                        {can("bank_accounts:activate") && account.settlementStatus !== "active" ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-success"
                            onClick={() => {
                              setActivateTarget(account);
                              setActivateForm({ confirm: false, gatewayReceivingAccountRef: "", notes: "" });
                            }}
                          >
                            Activate settlement
                          </button>
                        ) : null}
                        {can("bank_accounts:activate") && account.settlementStatus === "active" ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-danger"
                            disabled={busy}
                            onClick={() => deactivate(account)}
                          >
                            Deactivate
                          </button>
                        ) : null}
                        {can("bank_accounts:edit") ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            disabled={busy}
                            onClick={() => toggleEnabled(account)}
                          >
                            {account.isEnabled ? "Disable" : "Enable"}
                          </button>
                        ) : null}
                        {can("bank_accounts:view") ? (
                          <button
                            type="button"
                            className="btn btn-sm btn-outline-secondary"
                            onClick={() => setHistoryTarget(account)}
                          >
                            History
                          </button>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? "Edit bank account" : "Add bank account"}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setFormOpen(false)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await submitForm();
                }, editing ? "Bank account updated." : "Bank account added in unverified state. It is not active for settlement.")
              }
            >
              Save account
            </button>
          </>
        }
      >
        <div className="row g-2">
          <div className="col-md-6">
            <label className="form-label">Internal label</label>
            <input className="form-control" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Bank name</label>
            <input className="form-control" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Account holder name</label>
            <input className="form-control" value={form.accountHolderName} onChange={(e) => setForm({ ...form, accountHolderName: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">
              Account number {editing ? "(leave blank to keep masked existing)" : ""}
            </label>
            <input
              className="form-control font-monospace"
              value={form.accountNumber}
              autoComplete="off"
              onChange={(e) => setForm({ ...form, accountNumber: e.target.value })}
            />
          </div>
          <div className="col-md-4">
            <label className="form-label">IFSC</label>
            <input className="form-control font-monospace" value={form.ifscCode} onChange={(e) => setForm({ ...form, ifscCode: e.target.value.toUpperCase() })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Branch name</label>
            <input className="form-control" value={form.branchName} onChange={(e) => setForm({ ...form, branchName: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Account type</label>
            <select className="form-select" value={form.accountType} onChange={(e) => setForm({ ...form, accountType: e.target.value })}>
              <option value="savings">Savings</option>
              <option value="current">Current</option>
              <option value="other">Other</option>
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label">Merchant UPI ID (optional)</label>
            <input className="form-control" value={form.upiVpa} onChange={(e) => setForm({ ...form, upiVpa: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Notes</label>
            <input className="form-control" value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </div>
        <p className="small text-secondary mt-2 mb-0">
          New accounts start unverified and are not activated for settlement. Changing account number or IFSC
          resets verification and deactivates settlement status.
        </p>
      </Modal>

      <Modal
        open={Boolean(verifyTarget)}
        onClose={() => setVerifyTarget(null)}
        title={`Verification · ${verifyTarget?.accountNumberMasked ?? ""}`}
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setVerifyTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await submitVerification();
                }, "Verification decision recorded with audit trail.")
              }
            >
              Record verification
            </button>
          </>
        }
      >
        <div className="mb-2">
          <label className="form-label">Decision</label>
          <select className="form-select" value={verifyForm.status} onChange={(e) => setVerifyForm({ ...verifyForm, status: e.target.value })}>
            <option value="verified">Verified (independent check complete)</option>
            <option value="rejected">Rejected</option>
          </select>
        </div>
        <div className="mb-2">
          <label className="form-label">Verification method</label>
          <select className="form-select" value={verifyForm.method} onChange={(e) => setVerifyForm({ ...verifyForm, method: e.target.value })}>
            <option value="penny_drop">Penny drop / bank confirmation</option>
            <option value="bank_statement">Bank statement</option>
            <option value="callback">Bank callback</option>
            <option value="branch_visit">Branch visit</option>
            <option value="other">Other</option>
          </select>
        </div>
        <div className="mb-2">
          <label className="form-label">Independent reference</label>
          <input className="form-control" placeholder="Bank confirmation / ticket reference" value={verifyForm.evidenceReference} onChange={(e) => setVerifyForm({ ...verifyForm, evidenceReference: e.target.value })} />
        </div>
        <div className="mb-2">
          <label className="form-label">Verifier name</label>
          <input className="form-control" value={verifyForm.verifierName} onChange={(e) => setVerifyForm({ ...verifyForm, verifierName: e.target.value })} />
        </div>
        <div className="mb-2">
          <label className="form-label">Notes</label>
          <textarea className="form-control" rows={2} value={verifyForm.notes} onChange={(e) => setVerifyForm({ ...verifyForm, notes: e.target.value })} />
        </div>
        <p className="small text-secondary mb-0">
          The creator of a bank account cannot verify it. Verification must be independent.
        </p>
      </Modal>

      <Modal
        open={Boolean(activateTarget)}
        onClose={() => setActivateTarget(null)}
        title="Activate gateway settlement account"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setActivateTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-success"
              disabled={busy || !activationAllowed}
              onClick={() =>
                runAction(async () => {
                  await submitActivation();
                }, "Settlement receiving account marked active after confirmation.")
              }
            >
              Confirm activation
            </button>
          </>
        }
      >
        {!activationAllowed ? (
          <div className="alert alert-danger">
            Production activation is locked. Verify the account independently and confirm the YOUPI-PG merchant
            receiving configuration first. Activation remains intentionally blocked in production until
            <code> YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=true</code> is set after review.
          </div>
        ) : null}
        <p className="small">
          This records which verified account receives YOUPI-PG settlements and does not change the gateway by
          itself. Configure the receiving UPI/bank account manually in the YOUPI-PG merchant admin as documented.
        </p>
        <div className="mb-2">
          <label className="form-label">YOUPI-PG receiving account reference / UPI ID</label>
          <input className="form-control" value={activateForm.gatewayReceivingAccountRef} onChange={(e) => setActivateForm({ ...activateForm, gatewayReceivingAccountRef: e.target.value })} />
        </div>
        <div className="mb-2">
          <label className="form-label">Notes</label>
          <textarea className="form-control" rows={2} value={activateForm.notes} onChange={(e) => setActivateForm({ ...activateForm, notes: e.target.value })} />
        </div>
        <label className="form-check">
          <input
            className="form-check-input"
            type="checkbox"
            checked={activateForm.confirm}
            onChange={(e) => setActivateForm({ ...activateForm, confirm: e.target.checked })}
          />
          <span className="form-check-label">
            I confirmed the account is independently verified and matches the merchant receiving configuration in YOUPI-PG.
          </span>
        </label>
      </Modal>

      <Modal
        open={Boolean(primaryTarget)}
        onClose={() => setPrimaryTarget(null)}
        title="Change primary bank account"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setPrimaryTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !primaryConfirm.confirm}
              onClick={() =>
                runAction(async () => {
                  await submitPrimary();
                }, "Primary bank account changed with audit trail.")
              }
            >
              Confirm primary change
            </button>
          </>
        }
      >
        <p>
          Make <strong>{primaryTarget?.bankName}</strong> {primaryTarget?.accountNumberMasked} the primary
          business bank account? Only independently verified, enabled accounts can be primary.
        </p>
        <div className="mb-2">
          <label className="form-label">Enter last 4 digits</label>
          <input
            className="form-control font-monospace"
            maxLength={4}
            value={primaryConfirm.last4}
            onChange={(e) => setPrimaryConfirm({ ...primaryConfirm, last4: e.target.value.replace(/\D/g, "").slice(0, 4) })}
          />
        </div>
        <label className="form-check">
          <input
            className="form-check-input"
            type="checkbox"
            checked={primaryConfirm.confirm}
            onChange={(e) => setPrimaryConfirm({ ...primaryConfirm, confirm: e.target.checked })}
          />
          <span className="form-check-label">I understand this changes the primary business account.</span>
        </label>
      </Modal>

      <Modal
        open={Boolean(historyTarget)}
        onClose={() => setHistoryTarget(null)}
        title={`Account history · ${historyTarget?.accountNumberMasked ?? ""}`}
        size="lg"
      >
        {historyLoading ? (
          <p className="text-secondary">Loading history…</p>
        ) : !history ? (
          <p className="text-secondary">No history loaded.</p>
        ) : (
          <>
            <h4>Verification history</h4>
            {history.verifications.length === 0 ? (
              <p className="small text-secondary">No verification attempts recorded.</p>
            ) : (
              <div className="table-responsive mb-3">
                <table className="table table-sm">
                  <thead>
                    <tr><th>Action</th><th>Method</th><th>Reference</th><th>By</th><th>When</th></tr>
                  </thead>
                  <tbody>
                    {history.verifications.map((item) => (
                      <tr key={item.id}>
                        <td>{item.action}</td>
                        <td>{item.method}</td>
                        <td className="small">{item.evidenceReference ?? "—"}</td>
                        <td className="small">{item.performedBy}{item.verifierName ? ` (${item.verifierName})` : ""}</td>
                        <td className="small">{formatDate(item.createdAt, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <h4>Append-only audit log</h4>
            {history.auditLogs.length === 0 ? (
              <p className="small text-secondary">No audit events.</p>
            ) : (
              <div className="table-responsive">
                <table className="table table-sm">
                  <thead>
                    <tr><th>Action</th><th>Actor</th><th>Details (masked)</th><th>When</th></tr>
                  </thead>
                  <tbody>
                    {history.auditLogs.map((item) => (
                      <tr key={item.id}>
                        <td className="font-monospace small">{item.action}</td>
                        <td className="small">{item.actorEmail ?? "—"}</td>
                        <td className="small font-monospace">{JSON.stringify(item.details)}</td>
                        <td className="small">{formatDate(item.createdAt, true)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </Modal>
    </>
  );
}
