"use client";

import { useCallback, useEffect, useState } from "react";
import {
  EmptyRow,
  ErrorAlert,
  Modal,
  NoticeAlert,
  Pagination,
  Tabs,
  formatDate,
  formatMoney,
} from "./ui";
import { useLiveRefresh } from "./live-refresh";

type BankAccountOption = {
  id: string;
  bankName: string;
  accountNumberMasked: string;
  isEnabled: boolean;
  verificationStatus: string;
};

type SettlementRow = {
  id: string;
  provider: string;
  settlementReference: string;
  providerSettlementId: string | null;
  status: string;
  grossAmountPaise: number;
  feePaise: number;
  taxPaise: number;
  netAmountPaise: number;
  destinationBankAccountId: string | null;
  destinationAccountMasked: string | null;
  expectedCreditDate: string | null;
  settledAt: string | null;
  failedAt: string | null;
  failureReason: string | null;
  reportSource: string | null;
  reportReference: string | null;
  bankCreditId: string | null;
  bankCreditReference: string | null;
  bankCreditAmountPaise: number | null;
  lineItemCount: number;
  lineGrossPaise: number;
  notes: string | null;
  createdBy: string;
  createdAt: string;
};

type LineItemRow = {
  id: string;
  paymentId: string | null;
  gatewayPaymentId: string | null;
  orderReference: string | null;
  utr: string | null;
  amountPaise: number;
  feePaise: number;
  taxPaise: number;
  netPaise: number;
  payment?: {
    id: string;
    providerPaymentId: string | null;
    status: string;
    utr: string | null;
    amountPaise: number;
    confirmedAt: string | null;
    reconciliationStatus: string | null;
  } | null;
};

type BankCreditRow = {
  id: string;
  bankAccountId: string;
  bankAccountMasked: string;
  bankName: string;
  creditReference: string;
  bankTransactionId: string | null;
  amountPaise: number;
  creditedAt: string;
  valueDate: string | null;
  narration: string | null;
  source: string;
  statementReference: string | null;
  importedBy: string;
  matchedSettlementId: string | null;
  matchedSettlementReference: string | null;
  createdAt: string;
};

type ExceptionRow = {
  id: string;
  dedupeKey: string;
  exceptionType: string;
  severity: string;
  status: string;
  title: string;
  description: string;
  paymentId: string | null;
  settlementId: string | null;
  lineItemId: string | null;
  bankCreditId: string | null;
  expectedAmountPaise: number | null;
  actualAmountPaise: number | null;
  differencePaise: number | null;
  resolutionAction: string | null;
  resolutionNotes: string | null;
  resolvedBy: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

type ReconciliationRun = {
  id: string;
  rangeFrom: string;
  rangeTo: string;
  status: string;
  summary: {
    paymentsChecked: number;
    settlementsChecked: number;
    bankCreditsChecked: number;
    findingsCount: number;
    matchedCount: number;
    exceptionsCreated: number;
    exceptionsUpdated: number;
    autoResolvedCount?: number;
    byType: Record<string, number>;
  };
  createdBy: string;
  createdAt: string;
};

type SettlementLineForm = {
  paymentId: string;
  gatewayPaymentId: string;
  orderReference: string;
  utr: string;
  amountRupees: string;
  feeRupees: string;
  taxRupees: string;
};

const PAGE_SIZE = 20;
const todayIso = () => new Date().toISOString().slice(0, 10);
const emptyLine = (): SettlementLineForm => ({
  paymentId: "",
  gatewayPaymentId: "",
  orderReference: "",
  utr: "",
  amountRupees: "",
  feeRupees: "0",
  taxRupees: "0",
});

function rupeesToPaise(value: string): number {
  const numeric = Number.parseFloat(value);
  if (!Number.isFinite(numeric)) return NaN;
  return Math.round(numeric * 100);
}

function severityBadge(severity: string): string {
  if (severity === "critical") return "bg-red-lt";
  if (severity === "high") return "bg-orange-lt";
  if (severity === "medium") return "bg-yellow-lt";
  return "bg-secondary-lt";
}

export function SettlementsManager({
  bankAccounts,
  permissions,
  isSuperAdmin,
}: {
  bankAccounts: BankAccountOption[];
  permissions: string[];
  isSuperAdmin: boolean;
}) {
  const can = (permission: string) => isSuperAdmin || permissions.includes(permission);
  const [tab, setTab] = useState("settlements");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [settlements, setSettlements] = useState<SettlementRow[]>([]);
  const [settlementTotal, setSettlementTotal] = useState(0);
  const [settlementPage, setSettlementPage] = useState(1);
  const [settlementSearch, setSettlementSearch] = useState("");
  const [settlementStatus, setSettlementStatus] = useState("");
  const [settlementTotals, setSettlementTotals] = useState({ grossPaise: 0, feePaise: 0, taxPaise: 0, netPaise: 0 });
  const [settlementsLoading, setSettlementsLoading] = useState(true);

  const [credits, setCredits] = useState<BankCreditRow[]>([]);
  const [creditTotal, setCreditTotal] = useState(0);
  const [creditPage, setCreditPage] = useState(1);
  const [creditSearch, setCreditSearch] = useState("");
  const [creditsLoading, setCreditsLoading] = useState(true);

  const [runs, setRuns] = useState<ReconciliationRun[]>([]);
  const [exceptions, setExceptions] = useState<ExceptionRow[]>([]);
  const [exceptionTotal, setExceptionTotal] = useState(0);
  const [exceptionPage, setExceptionPage] = useState(1);
  const [exceptionStatus, setExceptionStatus] = useState("open");
  const [exceptionType, setExceptionType] = useState("");
  const [exceptionCounts, setExceptionCounts] = useState({ open: 0, under_review: 0, resolved: 0 });
  const [reconLoading, setReconLoading] = useState(false);
  const [reconForm, setReconForm] = useState({ preset: "month", from: todayIso(), to: todayIso() });

  const [settlementFormOpen, setSettlementFormOpen] = useState(false);
  const [settlementForm, setSettlementForm] = useState({
    settlementReference: "",
    providerSettlementId: "",
    status: "completed",
    grossRupees: "",
    feeRupees: "0",
    taxRupees: "0",
    destinationBankAccountId: "",
    expectedCreditDate: "",
    settledAt: "",
    reportSource: "youpi_merchant_admin",
    reportReference: "",
    notes: "",
  });
  const [lineForms, setLineForms] = useState<SettlementLineForm[]>([emptyLine()]);

  const [creditFormOpen, setCreditFormOpen] = useState(false);
  const [creditForm, setCreditForm] = useState({
    bankAccountId: "",
    creditReference: "",
    bankTransactionId: "",
    amountRupees: "",
    creditedAt: todayIso(),
    valueDate: "",
    narration: "",
    source: "manual_entry",
    statementReference: "",
  });

  const [detail, setDetail] = useState<{ settlement: SettlementRow & { lineItems: LineItemRow[] } } | null>(null);
  const [linkTarget, setLinkTarget] = useState<SettlementRow | null>(null);
  const [linkCreditId, setLinkCreditId] = useState("");
  const [allCredits, setAllCredits] = useState<BankCreditRow[]>([]);

  const [resolveTarget, setResolveTarget] = useState<ExceptionRow | null>(null);
  const [resolveForm, setResolveForm] = useState({ action: "resolve", resolutionAction: "matched_correctly", notes: "" });
  const [reviewTarget, setReviewTarget] = useState<ExceptionRow | null>(null);
  const [reviewNotes, setReviewNotes] = useState("");

  const loadSettlements = useCallback(async (silent = false) => {
    if (!silent) {
      setSettlementsLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(settlementPage), pageSize: String(PAGE_SIZE) });
      if (settlementSearch.trim()) params.set("search", settlementSearch.trim());
      if (settlementStatus) params.set("status", settlementStatus);
      const response = await fetch(`/api/admin/settlements?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        items?: SettlementRow[];
        total?: number;
        totals?: typeof settlementTotals;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load settlements.");
      setSettlements(data.items ?? []);
      setSettlementTotal(data.total ?? 0);
      if (data.totals) setSettlementTotals(data.totals);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load settlements.");
    } finally {
      if (!silent) setSettlementsLoading(false);
    }
  }, [settlementPage, settlementSearch, settlementStatus]);

  const loadCredits = useCallback(async (silent = false) => {
    if (!silent) {
      setCreditsLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(creditPage), pageSize: String(PAGE_SIZE) });
      if (creditSearch.trim()) params.set("search", creditSearch.trim());
      const response = await fetch(`/api/admin/bank-credits?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        items?: BankCreditRow[];
        total?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load bank credits.");
      setCredits(data.items ?? []);
      setCreditTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load bank credits.");
    } finally {
      if (!silent) setCreditsLoading(false);
    }
  }, [creditPage, creditSearch]);

  const loadReconciliation = useCallback(async (silent = false) => {
    if (!silent) {
      setReconLoading(true);
      setError("");
    }
    try {
      const [runsResponse, exceptionsResponse] = await Promise.all([
        fetch("/api/admin/reconciliation", { cache: "no-store" }),
        fetch(
          `/api/admin/settlement-exceptions?${new URLSearchParams({
            page: String(exceptionPage),
            pageSize: String(PAGE_SIZE),
            ...(exceptionStatus ? { status: exceptionStatus } : {}),
            ...(exceptionType ? { type: exceptionType } : {}),
          }).toString()}`,
          { cache: "no-store" },
        ),
      ]);
      const runsData = (await runsResponse.json().catch(() => ({}))) as { runs?: ReconciliationRun[]; error?: string };
      if (!runsResponse.ok) throw new Error(runsData.error || "Could not load reconciliation runs.");
      setRuns(runsData.runs ?? []);
      const exceptionsData = (await exceptionsResponse.json().catch(() => ({}))) as {
        items?: ExceptionRow[];
        total?: number;
        counts?: typeof exceptionCounts;
        error?: string;
      };
      if (!exceptionsResponse.ok) throw new Error(exceptionsData.error || "Could not load exceptions.");
      setExceptions(exceptionsData.items ?? []);
      setExceptionTotal(exceptionsData.total ?? 0);
      if (exceptionsData.counts) setExceptionCounts(exceptionsData.counts);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load reconciliation data.");
    } finally {
      if (!silent) setReconLoading(false);
    }
  }, [exceptionPage, exceptionStatus, exceptionType]);

  useEffect(() => {
    const timer = window.setTimeout(loadSettlements, 200);
    return () => window.clearTimeout(timer);
  }, [loadSettlements]);

  useEffect(() => {
    if (tab !== "credits") return;
    const timer = window.setTimeout(loadCredits, 200);
    return () => window.clearTimeout(timer);
  }, [tab, loadCredits]);

  useEffect(() => {
    if (tab !== "reconciliation") return;
    const timer = window.setTimeout(loadReconciliation, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadReconciliation]);

  useLiveRefresh(() => {
    if (tab === "credits") return loadCredits(true);
    if (tab === "reconciliation") return loadReconciliation(true);
    return loadSettlements(true);
  });

  async function runAction(action: () => Promise<void>, success: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(success);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Action failed.");
    } finally {
      setBusy(false);
    }
  }

  async function submitSettlement() {
    const gross = rupeesToPaise(settlementForm.grossRupees);
    const fee = rupeesToPaise(settlementForm.feeRupees || "0");
    const tax = rupeesToPaise(settlementForm.taxRupees || "0");
    const lineItems = lineForms
      .filter((line) => line.amountRupees.trim() || line.gatewayPaymentId.trim() || line.paymentId.trim())
      .map((line) => ({
        paymentId: line.paymentId.trim() || null,
        gatewayPaymentId: line.gatewayPaymentId.trim() || null,
        orderReference: line.orderReference.trim() || null,
        utr: line.utr.trim() || null,
        amountPaise: rupeesToPaise(line.amountRupees),
        feePaise: rupeesToPaise(line.feeRupees || "0"),
        taxPaise: rupeesToPaise(line.taxRupees || "0"),
      }));
    const payload = {
      settlementReference: settlementForm.settlementReference,
      providerSettlementId: settlementForm.providerSettlementId || null,
      status: settlementForm.status,
      grossAmountPaise: gross,
      feePaise: fee,
      taxPaise: tax,
      netAmountPaise: gross - fee - tax,
      destinationBankAccountId: settlementForm.destinationBankAccountId || null,
      expectedCreditDate: settlementForm.expectedCreditDate || null,
      settledAt: settlementForm.settledAt ? new Date(settlementForm.settledAt).toISOString() : null,
      reportSource: settlementForm.reportSource || null,
      reportReference: settlementForm.reportReference || null,
      notes: settlementForm.notes || null,
      lineItems,
    };
    const response = await fetch("/api/admin/settlements", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not record settlement.");
    setSettlementFormOpen(false);
    setSettlementForm({
      settlementReference: "",
      providerSettlementId: "",
      status: "completed",
      grossRupees: "",
      feeRupees: "0",
      taxRupees: "0",
      destinationBankAccountId: "",
      expectedCreditDate: "",
      settledAt: "",
      reportSource: "youpi_merchant_admin",
      reportReference: "",
      notes: "",
    });
    setLineForms([emptyLine()]);
  }

  async function submitCredit() {
    const payload = {
      bankAccountId: creditForm.bankAccountId,
      creditReference: creditForm.creditReference,
      bankTransactionId: creditForm.bankTransactionId || null,
      amountPaise: rupeesToPaise(creditForm.amountRupees),
      creditedAt: creditForm.creditedAt ? new Date(`${creditForm.creditedAt}T12:00:00`).toISOString() : "",
      valueDate: creditForm.valueDate || null,
      narration: creditForm.narration || null,
      source: creditForm.source,
      statementReference: creditForm.statementReference || null,
    };
    const response = await fetch("/api/admin/bank-credits", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not record bank credit.");
    setCreditFormOpen(false);
    setCreditForm({
      bankAccountId: "",
      creditReference: "",
      bankTransactionId: "",
      amountRupees: "",
      creditedAt: todayIso(),
      valueDate: "",
      narration: "",
      source: "manual_entry",
      statementReference: "",
    });
  }

  async function openDetail(id: string) {
    setError("");
    try {
      const response = await fetch(`/api/admin/settlements/${id}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as {
        settlement?: SettlementRow & { lineItems: LineItemRow[] };
        error?: string;
      };
      if (!response.ok || !data.settlement) throw new Error(data.error || "Could not load settlement.");
      setDetail({ settlement: data.settlement });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load settlement.");
    }
  }

  async function openLink(target: SettlementRow) {
    setLinkTarget(target);
    setLinkCreditId(target.bankCreditId ?? "");
    setError("");
    try {
      const response = await fetch("/api/admin/bank-credits?pageSize=100", { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: BankCreditRow[]; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load bank credits.");
      setAllCredits(data.items ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load bank credits.");
    }
  }

  async function submitLink() {
    if (!linkTarget || !linkCreditId) throw new Error("Select a bank credit to link.");
    const response = await fetch(`/api/admin/settlements/${linkTarget.id}/link-credit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ bankCreditId: linkCreditId }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not link bank credit.");
    setLinkTarget(null);
    setLinkCreditId("");
  }

  async function submitReconciliation() {
    const payload: Record<string, string> = { preset: reconForm.preset };
    if (reconForm.preset === "custom") {
      payload.from = reconForm.from;
      payload.to = reconForm.to;
    }
    const response = await fetch("/api/admin/reconciliation", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = (await response.json().catch(() => ({}))) as {
      summary?: { findingsCount: number; exceptionsCreated: number; exceptionsUpdated: number };
      error?: string;
    };
    if (!response.ok) throw new Error(data.error || "Reconciliation failed.");
    await loadReconciliation();
    setNotice(
      `Reconciliation complete: ${data.summary?.findingsCount ?? 0} findings (${data.summary?.exceptionsCreated ?? 0} new, ${data.summary?.exceptionsUpdated ?? 0} updated).`,
    );
  }

  async function submitResolve() {
    if (!resolveTarget) return;
    const response = await fetch(`/api/admin/settlement-exceptions/${resolveTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "resolve",
        resolutionAction: resolveForm.resolutionAction,
        notes: resolveForm.notes,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not resolve exception.");
    setResolveTarget(null);
    await loadReconciliation();
  }

  async function submitReview() {
    if (!reviewTarget) return;
    const response = await fetch(`/api/admin/settlement-exceptions/${reviewTarget.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start_review", notes: reviewNotes }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) throw new Error(data.error || "Could not update exception.");
    setReviewTarget(null);
    setReviewNotes("");
    await loadReconciliation();
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />

      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "settlements", label: "Gateway settlements" },
          { key: "credits", label: "Bank credits" },
          { key: "reconciliation", label: "Reconciliation & exceptions" },
        ]}
      />

      {tab === "settlements" ? (
        <>
          <div className="admin-toolbar">
            <input
              className="form-control"
              placeholder="Search settlement reference, report reference..."
              value={settlementSearch}
              onChange={(e) => {
                setSettlementSearch(e.target.value);
                setSettlementPage(1);
              }}
            />
            <select
              className="form-select"
              value={settlementStatus}
              onChange={(e) => {
                setSettlementStatus(e.target.value);
                setSettlementPage(1);
              }}
              aria-label="Settlement status"
            >
              <option value="">All statuses</option>
              {["pending", "processing", "completed", "failed", "reversed"].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
            <span className="small text-secondary">
              Filtered net: {formatMoney(settlementTotals.netPaise)} (fees {formatMoney(settlementTotals.feePaise)}, tax {formatMoney(settlementTotals.taxPaise)})
            </span>
            {can("settlements:manage") ? (
              <button type="button" className="btn btn-primary ms-auto" onClick={() => setSettlementFormOpen(true)}>
                Record settlement report
              </button>
            ) : null}
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Settlement reference</th>
                    <th>Status</th>
                    <th>Gross</th>
                    <th>Fees / tax</th>
                    <th>Net</th>
                    <th>Destination (masked)</th>
                    <th>Dates</th>
                    <th>Bank credit</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {settlementsLoading ? (
                    <EmptyRow colSpan={9} label="Loading gateway settlements…" />
                  ) : settlements.length === 0 ? (
                    <EmptyRow colSpan={9} label="No gateway settlement records. Payment success alone is not treated as settlement." />
                  ) : (
                    settlements.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <div className="font-monospace fw-semibold">{row.settlementReference}</div>
                          <div className="small text-secondary">
                            {row.provider}{row.reportReference ? ` · report ${row.reportReference}` : ""}
                          </div>
                          <div className="small text-secondary">
                            {row.lineItemCount} line(s) · {formatMoney(row.lineGrossPaise)}
                          </div>
                        </td>
                        <td>
                          <span className={`badge ${row.status === "completed" ? "bg-green-lt" : row.status === "failed" ? "bg-red-lt" : "bg-yellow-lt"}`}>
                            {row.status}
                          </span>
                          {row.failureReason ? <div className="small text-danger mt-1">{row.failureReason}</div> : null}
                        </td>
                        <td>{formatMoney(row.grossAmountPaise)}</td>
                        <td className="small">
                          {formatMoney(row.feePaise)} / {formatMoney(row.taxPaise)}
                        </td>
                        <td className="fw-semibold">{formatMoney(row.netAmountPaise)}</td>
                        <td className="font-monospace small">
                          {row.destinationAccountMasked ?? "—"}
                          <div className="text-secondary">{row.expectedCreditDate ? `Expected ${row.expectedCreditDate}` : ""}</div>
                        </td>
                        <td className="small text-secondary">
                          {row.settledAt ? formatDate(row.settledAt, true) : row.createdAt ? formatDate(row.createdAt, true) : "—"}
                        </td>
                        <td className="small">
                          {row.bankCreditReference ? (
                            <span className="badge bg-green-lt">
                              {row.bankCreditReference} · {formatMoney(row.bankCreditAmountPaise)}
                            </span>
                          ) : (
                            <span className="badge bg-yellow-lt">Not credited / unmatched</span>
                          )}
                        </td>
                        <td>
                          <div className="d-flex flex-wrap gap-1">
                            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => void openDetail(row.id)}>
                              View
                            </button>
                            {can("reconciliation:resolve") && row.status === "completed" ? (
                              <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => void openLink(row)}>
                                Link credit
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
          <Pagination page={settlementPage} pageSize={PAGE_SIZE} total={settlementTotal} onPage={setSettlementPage} />
        </>
      ) : null}

      {tab === "credits" ? (
        <>
          <div className="admin-toolbar">
            <input
              className="form-control"
              placeholder="Search credit reference, bank transaction ID, narration..."
              value={creditSearch}
              onChange={(e) => {
                setCreditSearch(e.target.value);
                setCreditPage(1);
              }}
            />
            {can("settlements:manage") ? (
              <button type="button" className="btn btn-primary ms-auto" onClick={() => setCreditFormOpen(true)}>
                Record bank credit
              </button>
            ) : null}
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Credit reference</th>
                    <th>Destination (masked)</th>
                    <th>Amount</th>
                    <th>Credited</th>
                    <th>Source</th>
                    <th>Matched settlement</th>
                  </tr>
                </thead>
                <tbody>
                  {creditsLoading ? (
                    <EmptyRow colSpan={6} label="Loading bank credits…" />
                  ) : credits.length === 0 ? (
                    <EmptyRow colSpan={6} label="No actual bank credits recorded yet." />
                  ) : (
                    credits.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <div className="font-monospace fw-semibold">{row.creditReference}</div>
                          <div className="small text-secondary">{row.bankTransactionId ?? row.narration ?? "—"}</div>
                        </td>
                        <td>
                          <div>{row.bankName}</div>
                          <div className="font-monospace small">{row.bankAccountMasked}</div>
                        </td>
                        <td className="fw-semibold">{formatMoney(row.amountPaise)}</td>
                        <td className="small text-secondary">{formatDate(row.creditedAt, true)}</td>
                        <td className="small">
                          {row.source}
                          {row.statementReference ? <div className="text-secondary">{row.statementReference}</div> : null}
                        </td>
                        <td>
                          {row.matchedSettlementReference ? (
                            <span className="badge bg-green-lt">{row.matchedSettlementReference}</span>
                          ) : (
                            <span className="badge bg-yellow-lt">Unmatched</span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={creditPage} pageSize={PAGE_SIZE} total={creditTotal} onPage={setCreditPage} />
        </>
      ) : null}

      {tab === "reconciliation" ? (
        <>
          <div className="card mb-3">
            <div className="card-body">
              <div className="d-flex flex-wrap align-items-end gap-2">
                <div>
                  <label className="form-label">Run reconciliation</label>
                  <select
                    className="form-select"
                    value={reconForm.preset}
                    onChange={(e) => setReconForm({ ...reconForm, preset: e.target.value })}
                  >
                    <option value="today">Today</option>
                    <option value="week">Last 7 days</option>
                    <option value="month">This month</option>
                    <option value="custom">Custom range</option>
                  </select>
                </div>
                {reconForm.preset === "custom" ? (
                  <>
                    <div>
                      <label className="form-label">From</label>
                      <input className="form-control" type="date" value={reconForm.from} onChange={(e) => setReconForm({ ...reconForm, from: e.target.value })} />
                    </div>
                    <div>
                      <label className="form-label">To</label>
                      <input className="form-control" type="date" value={reconForm.to} onChange={(e) => setReconForm({ ...reconForm, to: e.target.value })} />
                    </div>
                  </>
                ) : null}
                {can("reconciliation:resolve") ? (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() =>
                      runAction(
                        async () => {
                          try {
                            await submitReconciliation();
                          } catch (caught) {
                            throw caught;
                          }
                        },
                        "Reconciliation completed.",
                      )
                    }
                  >
                    Run reconciliation
                  </button>
                ) : null}
                <div className="ms-auto small text-secondary">
                  Open {exceptionCounts.open} · In review {exceptionCounts.under_review} · Resolved {exceptionCounts.resolved}
                </div>
              </div>
              <p className="small text-secondary mt-2 mb-0">
                Compares four separate records: MMH customer payments, YOUPI gateway settlement line items, gateway settlement
                batches and actual bank credits. A successful payment is never treated as a bank settlement.
              </p>
            </div>
          </div>

          <div className="admin-toolbar">
            <select
              className="form-select"
              value={exceptionStatus}
              onChange={(e) => {
                setExceptionStatus(e.target.value);
                setExceptionPage(1);
              }}
              aria-label="Exception status"
            >
              <option value="">All statuses</option>
              <option value="open">Open</option>
              <option value="under_review">Under review</option>
              <option value="resolved">Resolved</option>
            </select>
            <select
              className="form-select"
              value={exceptionType}
              onChange={(e) => {
                setExceptionType(e.target.value);
                setExceptionPage(1);
              }}
              aria-label="Exception type"
            >
              <option value="">All exception types</option>
              {[
                "unsettled_payment",
                "missing_settlement",
                "amount_discrepancy",
                "fee_discrepancy",
                "duplicate_settlement_reference",
                "failed_settlement",
                "unmatched_bank_credit",
                "wrong_destination",
              ].map((value) => (
                <option key={value} value={value}>{value.replace(/_/g, " ")}</option>
              ))}
            </select>
          </div>

          <div className="card mb-3">
            <div className="card-header"><h3 className="card-title">Reconciliation exceptions</h3></div>
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Exception</th>
                    <th>Severity</th>
                    <th>Status</th>
                    <th>Expected / actual / diff</th>
                    <th>Created</th>
                    <th>Resolution</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {reconLoading ? (
                    <EmptyRow colSpan={7} label="Loading reconciliation exceptions…" />
                  ) : exceptions.length === 0 ? (
                    <EmptyRow colSpan={7} label="No reconciliation exceptions for this filter." />
                  ) : (
                    exceptions.map((row) => (
                      <tr key={row.id}>
                        <td>
                          <div className="fw-semibold">{row.title}</div>
                          <div className="small text-secondary">{row.description}</div>
                          <div className="small font-monospace text-secondary">{row.exceptionType}</div>
                        </td>
                        <td><span className={`badge ${severityBadge(row.severity)}`}>{row.severity}</span></td>
                        <td>
                          <span className={`badge ${row.status === "resolved" ? "bg-green-lt" : row.status === "under_review" ? "bg-blue-lt" : "bg-yellow-lt"}`}>
                            {row.status.replace(/_/g, " ")}
                          </span>
                        </td>
                        <td className="small">
                          {formatMoney(row.expectedAmountPaise)} / {formatMoney(row.actualAmountPaise)} / {formatMoney(row.differencePaise)}
                        </td>
                        <td className="small text-secondary">{formatDate(row.createdAt, true)}</td>
                        <td className="small">
                          {row.resolutionAction ? (
                            <>
                              <div>{row.resolutionAction.replace(/_/g, " ")}</div>
                              <div className="text-secondary">{row.resolvedBy} · {formatDate(row.resolvedAt, true)}</div>
                              {row.resolutionNotes ? <div>{row.resolutionNotes}</div> : null}
                            </>
                          ) : "—"}
                        </td>
                        <td>
                          {can("reconciliation:resolve") && row.status !== "resolved" ? (
                            <div className="d-flex flex-wrap gap-1">
                              {row.status === "open" ? (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-outline-secondary"
                                  onClick={() => {
                                    setReviewTarget(row);
                                    setReviewNotes("");
                                  }}
                                >
                                  Start review
                                </button>
                              ) : null}
                              <button
                                type="button"
                                className="btn btn-sm btn-success"
                                onClick={() => {
                                  setResolveTarget(row);
                                  setResolveForm({ action: "resolve", resolutionAction: "matched_correctly", notes: "" });
                                }}
                              >
                                Resolve
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={exceptionPage} pageSize={PAGE_SIZE} total={exceptionTotal} onPage={setExceptionPage} />

          <div className="card">
            <div className="card-header"><h3 className="card-title">Reconciliation run history</h3></div>
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Range</th>
                    <th>Run by</th>
                    <th>Checked</th>
                    <th>Findings</th>
                    <th>Created / updated</th>
                    <th>Run at</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.length === 0 ? (
                    <EmptyRow colSpan={6} label="No reconciliation runs recorded yet." />
                  ) : (
                    runs.map((run) => (
                      <tr key={run.id}>
                        <td className="font-monospace">{run.rangeFrom} → {run.rangeTo}</td>
                        <td className="small">{run.createdBy}</td>
                        <td className="small">
                          {run.summary.paymentsChecked} payments · {run.summary.settlementsChecked} settlements · {run.summary.bankCreditsChecked} bank credits
                        </td>
                        <td className="fw-semibold">{run.summary.findingsCount}</td>
                        <td className="small">{run.summary.exceptionsCreated} / {run.summary.exceptionsUpdated}</td>
                        <td className="small text-secondary">{formatDate(run.createdAt, true)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      <Modal
        open={settlementFormOpen}
        onClose={() => setSettlementFormOpen(false)}
        title="Record gateway settlement report"
        size="xl"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setSettlementFormOpen(false)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await submitSettlement();
                }, "Gateway settlement recorded. Actual bank credit remains separate until recorded and matched.")
              }
            >
              Save settlement
            </button>
          </>
        }
      >
        <p className="small text-secondary">
          Enter data from the official YOUPI-PG settlement/statement report. This is a gateway settlement record,
          not proof of a bank credit. YOUPI-PG currently settles directly to the merchant account with 0% gateway fees;
          record any actual fees/taxes from the report rather than assuming zero.
        </p>
        <div className="row g-2">
          <div className="col-md-4">
            <label className="form-label">Settlement reference</label>
            <input className="form-control font-monospace" value={settlementForm.settlementReference} onChange={(e) => setSettlementForm({ ...settlementForm, settlementReference: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Provider settlement ID</label>
            <input className="form-control font-monospace" value={settlementForm.providerSettlementId} onChange={(e) => setSettlementForm({ ...settlementForm, providerSettlementId: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Status</label>
            <select className="form-select" value={settlementForm.status} onChange={(e) => setSettlementForm({ ...settlementForm, status: e.target.value })}>
              {["pending", "processing", "completed", "failed", "reversed"].map((value) => (
                <option key={value} value={value}>{value}</option>
              ))}
            </select>
          </div>
          <div className="col-md-3">
            <label className="form-label">Gross (INR)</label>
            <input className="form-control" inputMode="decimal" value={settlementForm.grossRupees} onChange={(e) => setSettlementForm({ ...settlementForm, grossRupees: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label">Fees (INR)</label>
            <input className="form-control" inputMode="decimal" value={settlementForm.feeRupees} onChange={(e) => setSettlementForm({ ...settlementForm, feeRupees: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label">Taxes (INR)</label>
            <input className="form-control" inputMode="decimal" value={settlementForm.taxRupees} onChange={(e) => setSettlementForm({ ...settlementForm, taxRupees: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label">Expected credit date</label>
            <input className="form-control" type="date" value={settlementForm.expectedCreditDate} onChange={(e) => setSettlementForm({ ...settlementForm, expectedCreditDate: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Destination account</label>
            <select className="form-select" value={settlementForm.destinationBankAccountId} onChange={(e) => setSettlementForm({ ...settlementForm, destinationBankAccountId: e.target.value })}>
              <option value="">Not recorded</option>
              {bankAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.bankName} · {account.accountNumberMasked} ({account.verificationStatus})
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label">Settled at (optional)</label>
            <input className="form-control" type="datetime-local" value={settlementForm.settledAt} onChange={(e) => setSettlementForm({ ...settlementForm, settledAt: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Report source</label>
            <input className="form-control" value={settlementForm.reportSource} onChange={(e) => setSettlementForm({ ...settlementForm, reportSource: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Report reference</label>
            <input className="form-control" value={settlementForm.reportReference} onChange={(e) => setSettlementForm({ ...settlementForm, reportReference: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Notes</label>
            <input className="form-control" value={settlementForm.notes} onChange={(e) => setSettlementForm({ ...settlementForm, notes: e.target.value })} />
          </div>
        </div>

        <hr />
        <div className="d-flex align-items-center justify-content-between">
          <h4 className="mb-0">Settlement line items (map MMH payments)</h4>
          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => setLineForms([...lineForms, emptyLine()])}>
            Add line
          </button>
        </div>
        {lineForms.map((line, index) => (
          <div className="row g-2 mt-1 align-items-end" key={index}>
            <div className="col-md-2">
              <label className="form-label small">MMH payment ID</label>
              <input className="form-control form-control-sm font-monospace" placeholder="UUID or leave blank" value={line.paymentId} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, paymentId: e.target.value } : item))} />
            </div>
            <div className="col-md-2">
              <label className="form-label small">Gateway payment ID</label>
              <input className="form-control form-control-sm font-monospace" value={line.gatewayPaymentId} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, gatewayPaymentId: e.target.value } : item))} />
            </div>
            <div className="col-md-2">
              <label className="form-label small">Order reference</label>
              <input className="form-control form-control-sm" value={line.orderReference} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, orderReference: e.target.value } : item))} />
            </div>
            <div className="col-md-1">
              <label className="form-label small">UTR</label>
              <input className="form-control form-control-sm" value={line.utr} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, utr: e.target.value } : item))} />
            </div>
            <div className="col-md-1">
              <label className="form-label small">Amount</label>
              <input className="form-control form-control-sm" inputMode="decimal" value={line.amountRupees} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, amountRupees: e.target.value } : item))} />
            </div>
            <div className="col-md-1">
              <label className="form-label small">Fee</label>
              <input className="form-control form-control-sm" inputMode="decimal" value={line.feeRupees} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, feeRupees: e.target.value } : item))} />
            </div>
            <div className="col-md-1">
              <label className="form-label small">Tax</label>
              <input className="form-control form-control-sm" inputMode="decimal" value={line.taxRupees} onChange={(e) => setLineForms(lineForms.map((item, i) => i === index ? { ...item, taxRupees: e.target.value } : item))} />
            </div>
            <div className="col-md-2">
              <button
                type="button"
                className="btn btn-sm btn-outline-danger"
                disabled={lineForms.length === 1}
                onClick={() => setLineForms(lineForms.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </Modal>

      <Modal
        open={creditFormOpen}
        onClose={() => setCreditFormOpen(false)}
        title="Record actual bank credit"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setCreditFormOpen(false)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await submitCredit();
                }, "Actual bank credit recorded. Re-run reconciliation to match it to a settlement.")
              }
            >
              Save bank credit
            </button>
          </>
        }
      >
        <div className="row g-2">
          <div className="col-md-6">
            <label className="form-label">Destination bank account</label>
            <select className="form-select" value={creditForm.bankAccountId} onChange={(e) => setCreditForm({ ...creditForm, bankAccountId: e.target.value })}>
              <option value="">Select account</option>
              {bankAccounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.bankName} · {account.accountNumberMasked}
                </option>
              ))}
            </select>
          </div>
          <div className="col-md-6">
            <label className="form-label">Credit reference (bank statement reference)</label>
            <input className="form-control font-monospace" value={creditForm.creditReference} onChange={(e) => setCreditForm({ ...creditForm, creditReference: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label">Bank transaction ID</label>
            <input className="form-control font-monospace" value={creditForm.bankTransactionId} onChange={(e) => setCreditForm({ ...creditForm, bankTransactionId: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label">Amount (INR)</label>
            <input className="form-control" inputMode="decimal" value={creditForm.amountRupees} onChange={(e) => setCreditForm({ ...creditForm, amountRupees: e.target.value })} />
          </div>
          <div className="col-md-3">
            <label className="form-label">Credited date</label>
            <input className="form-control" type="date" value={creditForm.creditedAt} onChange={(e) => setCreditForm({ ...creditForm, creditedAt: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Value date</label>
            <input className="form-control" type="date" value={creditForm.valueDate} onChange={(e) => setCreditForm({ ...creditForm, valueDate: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label">Source</label>
            <select className="form-select" value={creditForm.source} onChange={(e) => setCreditForm({ ...creditForm, source: e.target.value })}>
              <option value="manual_entry">Manual entry</option>
              <option value="statement_import">Statement import / verified statement</option>
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label">Statement reference</label>
            <input className="form-control" value={creditForm.statementReference} onChange={(e) => setCreditForm({ ...creditForm, statementReference: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label">Narration</label>
            <input className="form-control" value={creditForm.narration} onChange={(e) => setCreditForm({ ...creditForm, narration: e.target.value })} />
          </div>
        </div>
      </Modal>

      <Modal open={Boolean(detail)} onClose={() => setDetail(null)} title="Settlement detail" size="xl">
        {detail ? (
          <>
            <div className="row g-2 mb-3">
              <div className="col-md-4"><strong>Reference:</strong> <span className="font-monospace">{detail.settlement.settlementReference}</span></div>
              <div className="col-md-4"><strong>Status:</strong> {detail.settlement.status}</div>
              <div className="col-md-4"><strong>Destination:</strong> <span className="font-monospace">{detail.settlement.destinationAccountMasked ?? "—"}</span></div>
              <div className="col-md-4"><strong>Gross:</strong> {formatMoney(detail.settlement.grossAmountPaise)}</div>
              <div className="col-md-4"><strong>Fee / tax:</strong> {formatMoney(detail.settlement.feePaise)} / {formatMoney(detail.settlement.taxPaise)}</div>
              <div className="col-md-4"><strong>Net:</strong> {formatMoney(detail.settlement.netAmountPaise)}</div>
              {detail.settlement.notes ? <div className="col-12 small text-secondary">{detail.settlement.notes}</div> : null}
            </div>
            <div className="table-responsive">
              <table className="table table-sm">
                <thead>
                  <tr><th>MMH payment</th><th>Gateway payment</th><th>Order / UTR</th><th>Amount</th><th>Fee</th><th>Tax</th><th>Net</th><th>MMH status</th></tr>
                </thead>
                <tbody>
                  {detail.settlement.lineItems.length === 0 ? (
                    <EmptyRow colSpan={8} label="No line items recorded." />
                  ) : (
                    detail.settlement.lineItems.map((line) => (
                      <tr key={line.id}>
                        <td className="small font-monospace">{line.paymentId ?? "—"}</td>
                        <td className="small font-monospace">{line.gatewayPaymentId ?? "—"}</td>
                        <td className="small">{line.orderReference ?? "—"}{line.utr ? ` / ${line.utr}` : ""}</td>
                        <td>{formatMoney(line.amountPaise)}</td>
                        <td>{formatMoney(line.feePaise)}</td>
                        <td>{formatMoney(line.taxPaise)}</td>
                        <td>{formatMoney(line.netPaise)}</td>
                        <td className="small">
                          {line.payment ? `${line.payment.status} · ${formatMoney(line.payment.amountPaise)}` : "Unmapped"}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </Modal>

      <Modal
        open={Boolean(linkTarget)}
        onClose={() => setLinkTarget(null)}
        title="Link bank credit to settlement"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setLinkTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy || !linkCreditId}
              onClick={() =>
                runAction(async () => {
                  await submitLink();
                  await loadSettlements();
                }, "Bank credit linked to settlement. Re-run reconciliation to update exceptions.")
              }
            >
              Link bank credit
            </button>
          </>
        }
      >
        <p className="small">
          Settlement <strong className="font-monospace">{linkTarget?.settlementReference}</strong> net{" "}
          {formatMoney(linkTarget?.netAmountPaise)}. Only link the actual bank credit that matches this settlement;
          mismatched amounts are flagged by reconciliation.
        </p>
        <label className="form-label">Bank credit</label>
        <select className="form-select" value={linkCreditId} onChange={(e) => setLinkCreditId(e.target.value)}>
          <option value="">Select bank credit</option>
          {allCredits.map((credit) => (
            <option key={credit.id} value={credit.id}>
              {credit.creditReference} · {formatMoney(credit.amountPaise)} · {credit.bankAccountMasked}
              {credit.matchedSettlementReference ? ` (matched ${credit.matchedSettlementReference})` : ""}
            </option>
          ))}
        </select>
      </Modal>

      <Modal
        open={Boolean(resolveTarget)}
        onClose={() => setResolveTarget(null)}
        title="Resolve reconciliation exception"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setResolveTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-success"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await submitResolve();
                }, "Exception resolved with auditable resolution trail.")
              }
            >
              Resolve exception
            </button>
          </>
        }
      >
        <p className="small">{resolveTarget?.description}</p>
        <div className="mb-2">
          <label className="form-label">Resolution action</label>
          <select className="form-select" value={resolveForm.resolutionAction} onChange={(e) => setResolveForm({ ...resolveForm, resolutionAction: e.target.value })}>
            <option value="matched_correctly">Matched correctly / evidence verified</option>
            <option value="bank_credit_recorded">Bank credit recorded and linked</option>
            <option value="settlement_corrected">Gateway report corrected</option>
            <option value="refund_or_reversal_confirmed">Refund / reversal confirmed</option>
            <option value="accepted_discrepancy">Accepted and documented discrepancy</option>
            <option value="escalated_to_gateway">Escalated to YOUPI-PG support</option>
            <option value="other">Other (documented)</option>
          </select>
        </div>
        <div className="mb-2">
          <label className="form-label">Resolution notes (required)</label>
          <textarea className="form-control" rows={3} value={resolveForm.notes} onChange={(e) => setResolveForm({ ...resolveForm, notes: e.target.value })} />
        </div>
      </Modal>

      <Modal
        open={Boolean(reviewTarget)}
        onClose={() => setReviewTarget(null)}
        title="Start exception review"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setReviewTarget(null)}>Cancel</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy}
              onClick={() =>
                runAction(async () => {
                  await submitReview();
                }, "Exception marked under review.")
              }
            >
              Save review note
            </button>
          </>
        }
      >
        <div className="mb-2">
          <label className="form-label">Review notes (required)</label>
          <textarea className="form-control" rows={3} value={reviewNotes} onChange={(e) => setReviewNotes(e.target.value)} />
        </div>
      </Modal>
    </>
  );
}
