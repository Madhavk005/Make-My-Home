"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Pagination, Tabs, formatDate, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type InvoiceRow = {
  id: string;
  invoiceNumber: string;
  orderId: string;
  orderReference: string;
  enquiryReference: string;
  docType: string;
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  totalPaise: number;
  paidPaise: number;
  customerName: string;
  customerPhone: string | null;
  issuedAt: string;
};

type RefundRow = {
  id: string;
  paymentId: string;
  orderId: string;
  orderReference: string;
  amountPaise: number;
  reason: string;
  status: string;
  requestedBy: string | null;
  processedBy: string | null;
  processedAt: string | null;
  createdAt: string;
};

const PAGE_SIZE = 20;

export function FinanceManager() {
  const [tab, setTab] = useState("invoices");
  const [invoiceRows, setInvoiceRows] = useState<InvoiceRow[]>([]);
  const [invoiceTotal, setInvoiceTotal] = useState(0);
  const [invoicePage, setInvoicePage] = useState(1);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [docType, setDocType] = useState("");
  const [invoiceLoading, setInvoiceLoading] = useState(true);

  const [refundRows, setRefundRows] = useState<RefundRow[]>([]);
  const [refundTotal, setRefundTotal] = useState(0);
  const [refundPage, setRefundPage] = useState(1);
  const [refundStatus, setRefundStatus] = useState("");
  const [refundLoading, setRefundLoading] = useState(true);
  const [error, setError] = useState("");

  const loadInvoices = useCallback(async (silent = false) => {
    if (!silent) {
      setInvoiceLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(invoicePage), pageSize: String(PAGE_SIZE) });
      if (invoiceSearch.trim()) params.set("search", invoiceSearch.trim());
      if (docType) params.set("docType", docType);
      const response = await fetch(`/api/admin/invoices?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: InvoiceRow[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load invoices.");
      setInvoiceRows(data.items ?? []);
      setInvoiceTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load invoices.");
    } finally {
      if (!silent) setInvoiceLoading(false);
    }
  }, [invoicePage, invoiceSearch, docType]);

  const loadRefunds = useCallback(async (silent = false) => {
    if (!silent) {
      setRefundLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(refundPage), pageSize: String(PAGE_SIZE) });
      if (refundStatus) params.set("status", refundStatus);
      const response = await fetch(`/api/admin/refunds?${params.toString()}`, { cache: "no-store" });
      const data = (await response.json().catch(() => ({}))) as { items?: RefundRow[]; total?: number; error?: string };
      if (!response.ok) throw new Error(data.error || "Could not load refunds.");
      setRefundRows(data.items ?? []);
      setRefundTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load refunds.");
    } finally {
      if (!silent) setRefundLoading(false);
    }
  }, [refundPage, refundStatus]);

  useEffect(() => {
    const timer = window.setTimeout(loadInvoices, 220);
    return () => window.clearTimeout(timer);
  }, [loadInvoices]);

  useEffect(() => {
    if (tab !== "refunds") return;
    const timer = window.setTimeout(loadRefunds, 0);
    return () => window.clearTimeout(timer);
  }, [tab, loadRefunds]);

  useLiveRefresh(() => {
    if (tab === "invoices") return loadInvoices(true);
    return loadRefunds(true);
  });

  return (
    <>
      <ErrorAlert message={error} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "invoices", label: "Invoices" },
          { key: "refunds", label: "Refunds" },
        ]}
      />

      {tab === "invoices" ? (
        <>
          <div className="admin-toolbar">
            <input className="form-control" placeholder="Search invoice, order, customer..." value={invoiceSearch}
              onChange={(e) => { setInvoiceSearch(e.target.value); setInvoicePage(1); }} />
            <select className="form-select" value={docType} onChange={(e) => { setDocType(e.target.value); setInvoicePage(1); }} aria-label="Document type">
              <option value="">All document types</option>
              <option value="proforma">Proforma</option>
              <option value="tax_invoice">Tax invoice</option>
              <option value="credit_note">Credit note</option>
            </select>
            <Link href="/admin/payments" className="btn btn-outline-secondary ms-auto">Payment verification</Link>
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Invoice</th>
                    <th>Order</th>
                    <th>Customer</th>
                    <th>Type</th>
                    <th>Subtotal</th>
                    <th>Tax</th>
                    <th>Total</th>
                    <th>Paid</th>
                    <th>Issued</th>
                  </tr>
                </thead>
                <tbody>
                  {invoiceLoading ? <EmptyRow colSpan={9} label="Loading invoices…" /> : invoiceRows.length === 0 ? (
                    <EmptyRow colSpan={9} label="No invoices found." />
                  ) : invoiceRows.map((row) => (
                    <tr key={row.id}>
                      <td className="font-monospace fw-semibold">{row.invoiceNumber}</td>
                      <td className="font-monospace">{row.orderReference}</td>
                      <td>
                        <div className="fw-semibold">{row.customerName}</div>
                        <div className="small text-secondary">{row.customerPhone ?? "—"}</div>
                      </td>
                      <td><span className="badge bg-blue-lt">{row.docType.replace(/_/g, " ")}</span></td>
                      <td>{formatMoney(row.subtotalPaise)}</td>
                      <td>{formatMoney(row.taxPaise)}</td>
                      <td className="fw-semibold">{formatMoney(row.totalPaise)}</td>
                      <td>{formatMoney(row.paidPaise)}</td>
                      <td className="small text-secondary">{formatDate(row.issuedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={invoicePage} pageSize={PAGE_SIZE} total={invoiceTotal} onPage={setInvoicePage} />
        </>
      ) : (
        <>
          <div className="admin-toolbar">
            <select className="form-select" value={refundStatus} onChange={(e) => { setRefundStatus(e.target.value); setRefundPage(1); }} aria-label="Refund status">
              <option value="">All refund statuses</option>
              {["requested", "approved", "processed", "rejected"].map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Order</th>
                    <th>Amount</th>
                    <th>Reason</th>
                    <th>Status</th>
                    <th>Requested by</th>
                    <th>Processed</th>
                    <th>Created</th>
                  </tr>
                </thead>
                <tbody>
                  {refundLoading ? <EmptyRow colSpan={7} label="Loading refunds…" /> : refundRows.length === 0 ? (
                    <EmptyRow colSpan={7} label="No refunds found." />
                  ) : refundRows.map((row) => (
                    <tr key={row.id}>
                      <td className="font-monospace">{row.orderReference}</td>
                      <td className="fw-semibold">{formatMoney(row.amountPaise)}</td>
                      <td className="small">{row.reason}</td>
                      <td><span className={`badge ${row.status === "processed" ? "bg-green-lt" : row.status === "rejected" ? "bg-red-lt" : "bg-yellow-lt"}`}>{row.status}</span></td>
                      <td className="small text-secondary">{row.requestedBy ?? "—"}</td>
                      <td className="small text-secondary">{row.processedAt ? formatDate(row.processedAt, true) : "—"}</td>
                      <td className="small text-secondary">{formatDate(row.createdAt, true)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={refundPage} pageSize={PAGE_SIZE} total={refundTotal} onPage={setRefundPage} />
        </>
      )}
    </>
  );
}
