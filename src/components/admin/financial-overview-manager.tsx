"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, SummaryCard, formatDate, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

export type FinancialOverviewData = {
  range: { from: string; to: string; preset: string };
  grossCollectionsPaise: number;
  refundedPaise: number;
  netCollectionsPaise: number;
  paidPaymentCount: number;
  gatewayFeesPaise: number;
  gatewayTaxesPaise: number;
  gatewayNetPaise: number;
  settledAmountPaise: number;
  pendingAmountPaise: number;
  pendingCount: number;
  completedCount: number;
  failedAmountPaise: number;
  failedCount: number;
  bankCreditsTotalPaise: number;
  bankCreditsCount: number;
  bankCreditsReconciledPaise: number;
  bankCreditsReconciledCount: number;
  bankCreditsUnmatchedPaise: number;
  bankCreditsUnmatchedCount: number;
  openExceptionsCount: number;
  latestActivity: Array<{
    id: string;
    type: "settlement" | "bank_credit";
    reference: string;
    amountPaise: number;
    status: string;
    date: string;
    destinationMasked: string | null;
  }>;
};

const PRESETS = [
  { key: "today", label: "Today" },
  { key: "week", label: "Last 7 days" },
  { key: "month", label: "This month" },
  { key: "custom", label: "Custom" },
];

export function FinancialOverviewManager({
  initialOverview,
  canExport,
}: {
  initialOverview: FinancialOverviewData;
  canExport: boolean;
}) {
  const [overview, setOverview] = useState(initialOverview);
  const [preset, setPreset] = useState(initialOverview.range.preset || "month");
  const [from, setFrom] = useState(initialOverview.range.from);
  const [to, setTo] = useState(initialOverview.range.to);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (nextPreset: string, nextFrom: string, nextTo: string, silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ preset: nextPreset });
      if (nextPreset === "custom") {
        params.set("from", nextFrom);
        params.set("to", nextTo);
      }
      const response = await fetch(`/api/admin/financial-overview?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as {
        overview?: FinancialOverviewData;
        error?: string;
      };
      if (!response.ok || !data.overview) throw new Error(data.error || "Could not load financial overview.");
      setOverview(data.overview);
      setFrom(data.overview.range.from);
      setTo(data.overview.range.to);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load financial overview.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (preset === "custom") return;
    const timer = window.setTimeout(() => {
      void load(preset, from, to);
    }, 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preset]);

  useLiveRefresh(() => load(preset, from, to, true));

  const exportQuery = (type: string) => {
    const params = new URLSearchParams({ type, preset });
    if (preset === "custom") {
      params.set("from", from);
      params.set("to", to);
    }
    return `/api/admin/finance/export?${params.toString()}`;
  };

  return (
    <>
      <ErrorAlert message={error} />
      <div className="admin-toolbar">
        <div className="btn-group">
          {PRESETS.map((item) => (
            <button
              key={item.key}
              type="button"
              className={`btn btn-sm ${preset === item.key ? "btn-primary" : "btn-outline-secondary"}`}
              onClick={() => setPreset(item.key)}
            >
              {item.label}
            </button>
          ))}
        </div>
        {preset === "custom" ? (
          <>
            <input className="form-control" type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
            <input className="form-control" type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={loading}
              onClick={() => void load("custom", from, to)}
            >
              Apply
            </button>
          </>
        ) : null}
        <span className="text-secondary small ms-auto">
          {overview.range.from} → {overview.range.to} · all figures from recorded payments, gateway settlements and bank credits
        </span>
        {canExport ? (
          <div className="btn-group">
            <a className="btn btn-sm btn-outline-secondary" href={exportQuery("settlements")}>Export settlements</a>
            <a className="btn btn-sm btn-outline-secondary" href={exportQuery("bank-credits")}>Export bank credits</a>
            <a className="btn btn-sm btn-outline-secondary" href={exportQuery("exceptions")}>Export exceptions</a>
          </div>
        ) : null}
      </div>

      <div className="row row-cards mb-3">
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Gross collections" value={formatMoney(overview.grossCollectionsPaise)} hint={`${overview.paidPaymentCount} successful payments`} tone="green" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Refunded" value={formatMoney(overview.refundedPaise)} hint="Processed refunds in period" tone="amber" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Net collections" value={formatMoney(overview.netCollectionsPaise)} hint="Gross minus processed refunds" tone="blue" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Open reconciliation exceptions" value={overview.openExceptionsCount} hint="Requires finance review" tone={overview.openExceptionsCount > 0 ? "red" : "slate"} />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Gateway fees" value={formatMoney(overview.gatewayFeesPaise)} hint="From gateway settlement records" tone="slate" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Gateway taxes" value={formatMoney(overview.gatewayTaxesPaise)} hint={`Gateway net ${formatMoney(overview.gatewayNetPaise)}`} tone="slate" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Settled (gateway completed)" value={formatMoney(overview.settledAmountPaise)} hint={`${overview.completedCount} completed settlements`} tone="green" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Pending settlements" value={formatMoney(overview.pendingAmountPaise)} hint={`${overview.pendingCount} pending/processing`} tone="amber" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Failed settlements" value={formatMoney(overview.failedAmountPaise)} hint={`${overview.failedCount} failed records`} tone="red" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Bank credits recorded" value={formatMoney(overview.bankCreditsTotalPaise)} hint={`${overview.bankCreditsCount} actual bank credits`} tone="blue" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Reconciled bank credits" value={formatMoney(overview.bankCreditsReconciledPaise)} hint={`${overview.bankCreditsReconciledCount} matched to settlements`} tone="green" />
        </div>
        <div className="col-sm-6 col-xl-3">
          <SummaryCard label="Unmatched bank credits" value={formatMoney(overview.bankCreditsUnmatchedPaise)} hint={`${overview.bankCreditsUnmatchedCount} await matching`} tone={overview.bankCreditsUnmatchedCount > 0 ? "amber" : "slate"} />
        </div>
      </div>

      <div className="card mb-3">
        <div className="card-header">
          <h3 className="card-title">Latest settlement activity</h3>
          <div className="card-actions">
            <Link href="/admin/finance/settlements" className="btn btn-sm btn-outline-secondary">Settlements & reconciliation</Link>
            <Link href="/admin/finance/bank-accounts" className="btn btn-sm btn-outline-secondary ms-1">Bank accounts</Link>
          </div>
        </div>
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Type</th>
                <th>Reference</th>
                <th>Amount</th>
                <th>Status</th>
                <th>Destination (masked)</th>
                <th>Date</th>
              </tr>
            </thead>
            <tbody>
              {overview.latestActivity.length === 0 ? (
                <EmptyRow colSpan={6} label="No settlement or bank credit activity recorded yet." />
              ) : (
                overview.latestActivity.map((item) => (
                  <tr key={`${item.type}:${item.id}`}>
                    <td><span className="badge bg-secondary-lt">{item.type.replace(/_/g, " ")}</span></td>
                    <td className="font-monospace">{item.reference}</td>
                    <td className="fw-semibold">{formatMoney(item.amountPaise)}</td>
                    <td><span className="badge bg-blue-lt">{item.status}</span></td>
                    <td className="font-monospace small">{item.destinationMasked ?? "—"}</td>
                    <td className="small text-secondary">{formatDate(item.date, true)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}
