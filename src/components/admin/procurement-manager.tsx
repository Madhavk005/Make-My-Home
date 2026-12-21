"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Pagination, Tabs, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type VendorRow = {
  id: string; vendorCode: string | null; name: string; contactPerson: string | null; phone: string | null;
  email: string | null; gstin: string | null; address: string | null; category: string | null; status: string; rating: number | null;
  notes: string | null; purchaseOrderCount: number; totalSpendPaise: number; outstandingBillPaise: number;
};
type PoRow = {
  id: string; poNumber: string; vendorId: string; vendorName: string | null; projectCode: string | null;
  status: string; subtotalPaise: number; taxPaise: number; totalPaise: number; expectedAt: string | null;
  notes: string | null; createdAt: string; itemCount: number;
};
type BillRow = {
  id: string; billNumber: string; vendorId: string; vendorName: string | null; poNumber: string | null;
  amountPaise: number; taxPaise: number; totalPaise: number; paidPaise: number; balancePaise: number;
  status: string; dueDate: string | null; createdAt: string;
};
type QuoteRow = {
  id: string; reference: string; vendorId: string; vendorName: string | null; projectCode: string | null;
  amountPaise: number; status: string; validUntil: string | null; notes: string | null; createdAt: string;
};

const VENDOR_STATUSES = ["active", "inactive", "blacklisted"];
const PO_STATUSES = ["draft", "sent", "approved", "partially_received", "received", "cancelled"];
const BILL_STATUSES = ["pending", "approved", "disputed", "cancelled"];
const QUOTE_STATUSES = ["received", "selected", "rejected", "expired"];
const PAGE_SIZE = 20;

const emptyVendor = { name: "", vendorCode: "", contactPerson: "", phone: "", email: "", gstin: "", address: "", category: "", status: "active", rating: "", notes: "" };
const emptyBill = { vendorId: "", billNumber: "", amountRupees: "", taxRupees: "", dueDate: "", notes: "" };
const emptyQuote = { vendorId: "", reference: "", amountRupees: "", status: "received", validUntil: "", notes: "" };
const emptyPo = { vendorId: "", expectedAt: "", notes: "" };
const emptyPoItem = { description: "", quantity: "1", unit: "unit", unitPriceRupees: "0", taxPercent: "0" };

export function ProcurementManager({ canWrite }: { canWrite: boolean }) {
  const [tab, setTab] = useState("vendors");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");

  const [vendors, setVendors] = useState<VendorRow[]>([]);
  const [vendorTotal, setVendorTotal] = useState(0);
  const [vendorPage, setVendorPage] = useState(1);
  const [vendorOptions, setVendorOptions] = useState<Array<{ id: string; label: string }>>([]);
  const [poRows, setPoRows] = useState<PoRow[]>([]);
  const [poTotal, setPoTotal] = useState(0);
  const [poPage, setPoPage] = useState(1);
  const [billRows, setBillRows] = useState<BillRow[]>([]);
  const [billTotal, setBillTotal] = useState(0);
  const [billPage, setBillPage] = useState(1);
  const [quoteRows, setQuoteRows] = useState<QuoteRow[]>([]);
  const [quoteTotal, setQuoteTotal] = useState(0);
  const [quotePage, setQuotePage] = useState(1);

  const [vendorModal, setVendorModal] = useState(false);
  const [editingVendorId, setEditingVendorId] = useState<string | null>(null);
  const [vendorForm, setVendorForm] = useState(emptyVendor);
  const [poModal, setPoModal] = useState(false);
  const [poForm, setPoForm] = useState(emptyPo);
  const [poItems, setPoItems] = useState([emptyPoItem]);
  const [billModal, setBillModal] = useState(false);
  const [billForm, setBillForm] = useState(emptyBill);
  const [quoteModal, setQuoteModal] = useState(false);
  const [quoteForm, setQuoteForm] = useState(emptyQuote);
  const [paymentBill, setPaymentBill] = useState<BillRow | null>(null);
  const [paymentForm, setPaymentForm] = useState({ amountRupees: "", method: "bank_transfer", reference: "", notes: "" });

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(""); }
    try {
      if (tab === "vendors") {
        const response = await fetch(`/api/admin/vendors?page=${vendorPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
        const data = (await response.json().catch(() => ({}))) as { items?: VendorRow[]; total?: number; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load vendors.");
        setVendors(data.items ?? []); setVendorTotal(data.total ?? 0);
        setVendorOptions((data.items ?? []).map((v) => ({ id: v.id, label: v.name })));
      } else if (tab === "pos") {
        const response = await fetch(`/api/admin/purchase-orders?page=${poPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
        const data = (await response.json().catch(() => ({}))) as { items?: PoRow[]; total?: number; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load purchase orders.");
        setPoRows(data.items ?? []); setPoTotal(data.total ?? 0);
      } else if (tab === "bills") {
        const response = await fetch(`/api/admin/vendor-bills?page=${billPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
        const data = (await response.json().catch(() => ({}))) as { items?: BillRow[]; total?: number; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load bills.");
        setBillRows(data.items ?? []); setBillTotal(data.total ?? 0);
      } else {
        const response = await fetch(`/api/admin/vendor-quotations?page=${quotePage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
        const data = (await response.json().catch(() => ({}))) as { items?: QuoteRow[]; total?: number; error?: string };
        if (!response.ok) throw new Error(data.error || "Could not load vendor quotations.");
        setQuoteRows(data.items ?? []); setQuoteTotal(data.total ?? 0);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load procurement data.");
    } finally { if (!silent) setLoading(false); }
  }, [tab, vendorPage, poPage, billPage, quotePage]);

  useEffect(() => {
    const timer = window.setTimeout(load, 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  useEffect(() => {
    fetch("/api/admin/vendors?pageSize=100", { cache: "no-store" })
      .then((r) => r.json())
      .then((data: { items?: VendorRow[] }) => setVendorOptions((data.items ?? []).map((v) => ({ id: v.id, label: v.name }))))
      .catch(() => undefined);
  }, []);

  function openVendor(vendor?: VendorRow) {
    if (vendor) {
      setEditingVendorId(vendor.id);
      setVendorForm({ name: vendor.name, vendorCode: vendor.vendorCode ?? "", contactPerson: vendor.contactPerson ?? "", phone: vendor.phone ?? "", email: vendor.email ?? "", gstin: vendor.gstin ?? "", address: vendor.address ?? "", category: vendor.category ?? "", status: vendor.status, rating: vendor.rating !== null ? String(vendor.rating) : "", notes: vendor.notes ?? "" });
    } else {
      setEditingVendorId(null); setVendorForm(emptyVendor);
    }
    setModalError(""); setVendorModal(true);
  }

  async function saveVendor(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const response = await fetch(editingVendorId ? `/api/admin/vendors/${editingVendorId}` : "/api/admin/vendors", {
        method: editingVendorId ? "PATCH" : "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...vendorForm, rating: vendorForm.rating === "" ? null : Number(vendorForm.rating) }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save vendor.");
      setVendorModal(false); setNotice(editingVendorId ? "Vendor updated." : "Vendor created."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not save vendor."); }
    finally { setSaving(false); }
  }

  async function createPo(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const response = await fetch("/api/admin/purchase-orders", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId: poForm.vendorId, expectedAt: poForm.expectedAt || null, notes: poForm.notes,
          items: poItems.map((item) => ({
            description: item.description, quantity: Number(item.quantity), unit: item.unit,
            unitPricePaise: Math.round(Number(item.unitPriceRupees || 0) * 100),
            taxRateBps: Math.round(Number(item.taxPercent || 0) * 100),
          })),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string; poNumber?: string };
      if (!response.ok) throw new Error(data.error || "Could not create purchase order.");
      setPoModal(false); setPoForm(emptyPo); setPoItems([emptyPoItem]);
      setNotice(`Purchase order created${data.poNumber ? ` · ${data.poNumber}` : ""}.`); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not create purchase order."); }
    finally { setSaving(false); }
  }

  async function createBill(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const response = await fetch("/api/admin/vendor-bills", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId: billForm.vendorId, billNumber: billForm.billNumber,
          amountPaise: Math.round(Number(billForm.amountRupees || 0) * 100),
          taxPaise: Math.round(Number(billForm.taxRupees || 0) * 100),
          dueDate: billForm.dueDate || null, notes: billForm.notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create bill.");
      setBillModal(false); setBillForm(emptyBill); setNotice("Vendor bill recorded."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not create bill."); }
    finally { setSaving(false); }
  }

  async function createQuote(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const response = await fetch("/api/admin/vendor-quotations", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId: quoteForm.vendorId, reference: quoteForm.reference,
          amountPaise: Math.round(Number(quoteForm.amountRupees || 0) * 100),
          status: quoteForm.status, validUntil: quoteForm.validUntil || null, notes: quoteForm.notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not save vendor quotation.");
      setQuoteModal(false); setQuoteForm(emptyQuote); setNotice("Vendor quotation recorded."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not save vendor quotation."); }
    finally { setSaving(false); }
  }

  async function patchResource(path: string, body: Record<string, unknown>, successMessage: string, close?: () => void) {
    setError(""); setNotice("");
    try {
      const response = await fetch(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Update failed.");
      close?.(); setNotice(successMessage); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Update failed."); }
  }

  async function deleteResource(path: string, successMessage: string) {
    if (!window.confirm("Permanently delete this record?")) return;
    setError(""); setNotice("");
    try {
      const response = await fetch(path, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Delete failed.");
      setNotice(successMessage); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Delete failed."); }
  }

  async function submitPayment(event: React.FormEvent) {
    event.preventDefault();
    if (!paymentBill) return;
    setSaving(true); setModalError("");
    try {
      const response = await fetch(`/api/admin/vendor-bills/${paymentBill.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "record_payment",
          amountPaise: Math.round(Number(paymentForm.amountRupees || 0) * 100),
          method: paymentForm.method, reference: paymentForm.reference, notes: paymentForm.notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not record payment.");
      setPaymentBill(null); setPaymentForm({ amountRupees: "", method: "bank_transfer", reference: "", notes: "" });
      setNotice("Vendor payment recorded."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not record payment."); }
    finally { setSaving(false); }
  }

  const vendorSelect = (
    <select className="form-select" required value={quoteForm.vendorId} onChange={() => undefined} style={{ display: "none" }} aria-hidden="true">
      <option value="" />
    </select>
  );
  void vendorSelect;

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { key: "vendors", label: "Vendors" },
        { key: "pos", label: "Purchase orders" },
        { key: "bills", label: "Vendor bills" },
        { key: "quotes", label: "Vendor quotations" },
      ]} />

      {tab === "vendors" ? (
        <>
          <div className="admin-toolbar">
            {canWrite ? <button type="button" className="btn btn-primary" onClick={() => openVendor()}>Add vendor</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Vendor</th><th>Contact</th><th>Category</th><th>Status</th><th>Rating</th><th>POs</th><th>Spend</th><th>Outstanding</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={9} label="Loading vendors…" /> : vendors.length === 0 ? <EmptyRow colSpan={9} label="No vendors yet." /> : vendors.map((v) => (
                <tr key={v.id}>
                  <td><div className="fw-semibold">{v.name}</div><div className="small text-secondary">{v.vendorCode ?? "—"}{v.gstin ? ` · ${v.gstin}` : ""}</div></td>
                  <td className="small"><div>{v.contactPerson ?? "—"}</div><div className="text-secondary">{v.phone ?? "—"} {v.email ? `· ${v.email}` : ""}</div></td>
                  <td>{v.category ?? "—"}</td>
                  <td><span className={`badge ${v.status === "active" ? "bg-green-lt" : v.status === "blacklisted" ? "bg-red-lt" : "bg-secondary-lt"}`}>{v.status}</span></td>
                  <td>{v.rating !== null ? `${v.rating} / 5` : "—"}</td>
                  <td>{v.purchaseOrderCount}</td>
                  <td>{formatMoney(v.totalSpendPaise)}</td>
                  <td className={v.outstandingBillPaise > 0 ? "text-danger fw-semibold" : ""}>{formatMoney(v.outstandingBillPaise)}</td>
                  <td className="text-end">{canWrite ? (
                    <div className="d-flex justify-content-end gap-1">
                      <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openVendor(v)}>Edit</button>
                      <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteResource(`/api/admin/vendors/${v.id}`, "Vendor deleted.")}>Delete</button>
                    </div>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={vendorPage} pageSize={PAGE_SIZE} total={vendorTotal} onPage={setVendorPage} />
        </>
      ) : null}

      {tab === "pos" ? (
        <>
          <div className="admin-toolbar">
            {canWrite ? <button type="button" className="btn btn-primary" onClick={() => { setModalError(""); setPoModal(true); }}>Create purchase order</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>PO</th><th>Vendor</th><th>Project</th><th>Items</th><th>Total</th><th>Expected</th><th>Status</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={8} label="Loading purchase orders…" /> : poRows.length === 0 ? <EmptyRow colSpan={8} label="No purchase orders yet." /> : poRows.map((po) => (
                <tr key={po.id}>
                  <td className="font-monospace fw-semibold">{po.poNumber}</td>
                  <td>{po.vendorName ?? "—"}</td>
                  <td className="small">{po.projectCode ?? "—"}</td>
                  <td>{po.itemCount}</td>
                  <td className="fw-semibold">{formatMoney(po.totalPaise)}</td>
                  <td className="small">{po.expectedAt ?? "—"}</td>
                  <td>{canWrite ? (
                    <select className="form-select form-select-sm" style={{ minWidth: 130 }} value={po.status}
                      onChange={(e) => patchResource(`/api/admin/purchase-orders/${po.id}`, { status: e.target.value }, "Purchase order updated.")}>
                      {PO_STATUSES.map((s) => <option key={s} value={s}>{s.replace(/_/g, " ")}</option>)}
                    </select>
                  ) : <span className="badge bg-blue-lt">{po.status}</span>}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteResource(`/api/admin/purchase-orders/${po.id}`, "Purchase order deleted.")}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={poPage} pageSize={PAGE_SIZE} total={poTotal} onPage={setPoPage} />
        </>
      ) : null}

      {tab === "bills" ? (
        <>
          <div className="admin-toolbar">
            {canWrite ? <button type="button" className="btn btn-primary" onClick={() => { setModalError(""); setBillModal(true); }}>Record vendor bill</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Bill</th><th>Vendor</th><th>PO</th><th>Total</th><th>Paid</th><th>Balance</th><th>Due</th><th>Status</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={9} label="Loading bills…" /> : billRows.length === 0 ? <EmptyRow colSpan={9} label="No vendor bills yet." /> : billRows.map((bill) => (
                <tr key={bill.id}>
                  <td className="fw-semibold font-monospace">{bill.billNumber}</td>
                  <td>{bill.vendorName ?? "—"}</td>
                  <td className="small font-monospace">{bill.poNumber ?? "—"}</td>
                  <td>{formatMoney(bill.totalPaise)}</td>
                  <td>{formatMoney(bill.paidPaise)}</td>
                  <td className={bill.balancePaise > 0 ? "fw-semibold" : "text-secondary"}>{formatMoney(bill.balancePaise)}</td>
                  <td className="small">{bill.dueDate ?? "—"}</td>
                  <td>
                    {canWrite && bill.status !== "paid" ? (
                      <select className="form-select form-select-sm" style={{ minWidth: 110 }} value={bill.status}
                        onChange={(e) => patchResource(`/api/admin/vendor-bills/${bill.id}`, { status: e.target.value }, "Bill status updated.")}>
                        {BILL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : <span className={`badge ${bill.status === "paid" ? "bg-green-lt" : "bg-yellow-lt"}`}>{bill.status}</span>}
                  </td>
                  <td className="text-end">{canWrite && bill.balancePaise > 0 ? (
                    <button type="button" className="btn btn-sm btn-outline-primary"
                      onClick={() => { setPaymentBill(bill); setModalError(""); setPaymentForm({ amountRupees: (bill.balancePaise / 100).toFixed(2), method: "bank_transfer", reference: "", notes: "" }); }}>
                      Record payment
                    </button>
                  ) : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={billPage} pageSize={PAGE_SIZE} total={billTotal} onPage={setBillPage} />
        </>
      ) : null}

      {tab === "quotes" ? (
        <>
          <div className="admin-toolbar">
            {canWrite ? <button type="button" className="btn btn-primary" onClick={() => { setModalError(""); setQuoteModal(true); }}>Record vendor quotation</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Reference</th><th>Vendor</th><th>Project</th><th>Amount</th><th>Valid until</th><th>Status</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={7} label="Loading vendor quotations…" /> : quoteRows.length === 0 ? <EmptyRow colSpan={7} label="No vendor quotations yet." /> : quoteRows.map((q) => (
                <tr key={q.id}>
                  <td className="font-monospace fw-semibold">{q.reference}</td>
                  <td>{q.vendorName ?? "—"}</td>
                  <td className="small">{q.projectCode ?? "—"}</td>
                  <td>{formatMoney(q.amountPaise)}</td>
                  <td className="small">{q.validUntil ?? "—"}</td>
                  <td>{canWrite ? (
                    <select className="form-select form-select-sm" style={{ minWidth: 110 }} value={q.status}
                      onChange={(e) => patchResource(`/api/admin/vendor-quotations/${q.id}`, { status: e.target.value }, "Vendor quotation updated.")}>
                      {QUOTE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                  ) : <span className="badge bg-blue-lt">{q.status}</span>}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteResource(`/api/admin/vendor-quotations/${q.id}`, "Vendor quotation deleted.")}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={quotePage} pageSize={PAGE_SIZE} total={quoteTotal} onPage={setQuotePage} />
        </>
      ) : null}

      <Modal open={vendorModal} onClose={() => setVendorModal(false)} title={editingVendorId ? "Edit vendor" : "Add vendor"} size="lg"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setVendorModal(false)}>Cancel</button><button type="submit" form="vendor-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save vendor"}</button></>}>
        <form id="vendor-form" onSubmit={saveVendor} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6"><label className="form-label" htmlFor="v-name">Name</label>
            <input id="v-name" className="form-control" required value={vendorForm.name} onChange={(e) => setVendorForm({ ...vendorForm, name: e.target.value })} /></div>
          <div className="col-md-3"><label className="form-label" htmlFor="v-code">Vendor code</label>
            <input id="v-code" className="form-control" value={vendorForm.vendorCode} onChange={(e) => setVendorForm({ ...vendorForm, vendorCode: e.target.value })} /></div>
          <div className="col-md-3"><label className="form-label" htmlFor="v-status">Status</label>
            <select id="v-status" className="form-select" value={vendorForm.status} onChange={(e) => setVendorForm({ ...vendorForm, status: e.target.value })}>
              {VENDOR_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="v-contact">Contact person</label>
            <input id="v-contact" className="form-control" value={vendorForm.contactPerson} onChange={(e) => setVendorForm({ ...vendorForm, contactPerson: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="v-phone">Phone</label>
            <input id="v-phone" className="form-control" value={vendorForm.phone} onChange={(e) => setVendorForm({ ...vendorForm, phone: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="v-email">Email</label>
            <input id="v-email" type="email" className="form-control" value={vendorForm.email} onChange={(e) => setVendorForm({ ...vendorForm, email: e.target.value })} /></div>
          <div className="col-md-3"><label className="form-label" htmlFor="v-gstin">GSTIN</label>
            <input id="v-gstin" className="form-control" value={vendorForm.gstin} onChange={(e) => setVendorForm({ ...vendorForm, gstin: e.target.value })} /></div>
          <div className="col-md-3"><label className="form-label" htmlFor="v-rating">Rating (0-5)</label>
            <input id="v-rating" type="number" min="0" max="5" step="0.1" className="form-control" value={vendorForm.rating} onChange={(e) => setVendorForm({ ...vendorForm, rating: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="v-category">Category</label>
            <input id="v-category" className="form-control" value={vendorForm.category} onChange={(e) => setVendorForm({ ...vendorForm, category: e.target.value })} /></div>
          <div className="col-md-8"><label className="form-label" htmlFor="v-address">Address</label>
            <input id="v-address" className="form-control" value={vendorForm.address} onChange={(e) => setVendorForm({ ...vendorForm, address: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="v-notes">Notes</label>
            <textarea id="v-notes" className="form-control" rows={2} value={vendorForm.notes} onChange={(e) => setVendorForm({ ...vendorForm, notes: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={poModal} onClose={() => setPoModal(false)} title="Create purchase order" size="lg"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setPoModal(false)}>Cancel</button><button type="submit" form="po-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Create PO"}</button></>}>
        <form id="po-form" onSubmit={createPo} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-5"><label className="form-label" htmlFor="po-vendor">Vendor</label>
            <select id="po-vendor" className="form-select" required value={poForm.vendorId} onChange={(e) => setPoForm({ ...poForm, vendorId: e.target.value })}>
              <option value="">Select vendor…</option>
              {vendorOptions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="po-expected">Expected delivery</label>
            <input id="po-expected" type="date" className="form-control" value={poForm.expectedAt} onChange={(e) => setPoForm({ ...poForm, expectedAt: e.target.value })} /></div>
          <div className="col-md-3"><label className="form-label" htmlFor="po-notes">Notes</label>
            <input id="po-notes" className="form-control" value={poForm.notes} onChange={(e) => setPoForm({ ...poForm, notes: e.target.value })} /></div>
          <div className="col-12">
            <div className="fw-semibold small mb-2">Items</div>
            <div className="d-flex flex-column gap-2">
              {poItems.map((item, index) => (
                <div key={index} className="row g-2 align-items-end">
                  <div className="col-md-4"><label className="form-label" htmlFor={`po-desc-${index}`}>Description</label>
                    <input id={`po-desc-${index}`} className="form-control" required value={item.description}
                      onChange={(e) => setPoItems((rows) => rows.map((r, i) => i === index ? { ...r, description: e.target.value } : r))} /></div>
                  <div className="col-md-2"><label className="form-label" htmlFor={`po-qty-${index}`}>Qty</label>
                    <input id={`po-qty-${index}`} type="number" min="0.01" step="0.01" className="form-control" required value={item.quantity}
                      onChange={(e) => setPoItems((rows) => rows.map((r, i) => i === index ? { ...r, quantity: e.target.value } : r))} /></div>
                  <div className="col-md-2"><label className="form-label" htmlFor={`po-unit-${index}`}>Unit</label>
                    <input id={`po-unit-${index}`} className="form-control" value={item.unit}
                      onChange={(e) => setPoItems((rows) => rows.map((r, i) => i === index ? { ...r, unit: e.target.value } : r))} /></div>
                  <div className="col-md-2"><label className="form-label" htmlFor={`po-price-${index}`}>Unit price (₹)</label>
                    <input id={`po-price-${index}`} type="number" min="0" step="0.01" className="form-control" required value={item.unitPriceRupees}
                      onChange={(e) => setPoItems((rows) => rows.map((r, i) => i === index ? { ...r, unitPriceRupees: e.target.value } : r))} /></div>
                  <div className="col-md-1"><label className="form-label" htmlFor={`po-tax-${index}`}>GST %</label>
                    <input id={`po-tax-${index}`} type="number" min="0" max="100" step="0.01" className="form-control" value={item.taxPercent}
                      onChange={(e) => setPoItems((rows) => rows.map((r, i) => i === index ? { ...r, taxPercent: e.target.value } : r))} /></div>
                  <div className="col-md-1">
                    <button type="button" className="btn btn-outline-danger w-100" disabled={poItems.length === 1}
                      onClick={() => setPoItems((rows) => rows.filter((_, i) => i !== index))} aria-label="Remove item">×</button>
                  </div>
                </div>
              ))}
            </div>
            <button type="button" className="btn btn-sm btn-outline-secondary mt-2" onClick={() => setPoItems((rows) => [...rows, emptyPoItem])}>
              Add item
            </button>
          </div>
        </form>
      </Modal>

      <Modal open={billModal} onClose={() => setBillModal(false)} title="Record vendor bill"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setBillModal(false)}>Cancel</button><button type="submit" form="bill-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save bill"}</button></>}>
        <form id="bill-form" onSubmit={createBill} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6"><label className="form-label" htmlFor="b-vendor">Vendor</label>
            <select id="b-vendor" className="form-select" required value={billForm.vendorId} onChange={(e) => setBillForm({ ...billForm, vendorId: e.target.value })}>
              <option value="">Select vendor…</option>
              {vendorOptions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="b-number">Bill number</label>
            <input id="b-number" className="form-control" required value={billForm.billNumber} onChange={(e) => setBillForm({ ...billForm, billNumber: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="b-amount">Amount (₹)</label>
            <input id="b-amount" type="number" min="0" step="0.01" className="form-control" required value={billForm.amountRupees} onChange={(e) => setBillForm({ ...billForm, amountRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="b-tax">Tax (₹)</label>
            <input id="b-tax" type="number" min="0" step="0.01" className="form-control" value={billForm.taxRupees} onChange={(e) => setBillForm({ ...billForm, taxRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="b-due">Due date</label>
            <input id="b-due" type="date" className="form-control" value={billForm.dueDate} onChange={(e) => setBillForm({ ...billForm, dueDate: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="b-notes">Notes</label>
            <textarea id="b-notes" className="form-control" rows={2} value={billForm.notes} onChange={(e) => setBillForm({ ...billForm, notes: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={quoteModal} onClose={() => setQuoteModal(false)} title="Record vendor quotation"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setQuoteModal(false)}>Cancel</button><button type="submit" form="quote-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save quotation"}</button></>}>
        <form id="quote-form" onSubmit={createQuote} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6"><label className="form-label" htmlFor="q-vendor">Vendor</label>
            <select id="q-vendor" className="form-select" required value={quoteForm.vendorId} onChange={(e) => setQuoteForm({ ...quoteForm, vendorId: e.target.value })}>
              <option value="">Select vendor…</option>
              {vendorOptions.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="q-ref">Reference</label>
            <input id="q-ref" className="form-control" required value={quoteForm.reference} onChange={(e) => setQuoteForm({ ...quoteForm, reference: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="q-amount">Amount (₹)</label>
            <input id="q-amount" type="number" min="0" step="0.01" className="form-control" required value={quoteForm.amountRupees} onChange={(e) => setQuoteForm({ ...quoteForm, amountRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="q-status">Status</label>
            <select id="q-status" className="form-select" value={quoteForm.status} onChange={(e) => setQuoteForm({ ...quoteForm, status: e.target.value })}>
              {QUOTE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="q-valid">Valid until</label>
            <input id="q-valid" type="date" className="form-control" value={quoteForm.validUntil} onChange={(e) => setQuoteForm({ ...quoteForm, validUntil: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="q-notes">Notes</label>
            <textarea id="q-notes" className="form-control" rows={2} value={quoteForm.notes} onChange={(e) => setQuoteForm({ ...quoteForm, notes: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={Boolean(paymentBill)} onClose={() => setPaymentBill(null)} title={paymentBill ? `Record payment · ${paymentBill.billNumber}` : "Record payment"}
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setPaymentBill(null)}>Cancel</button><button type="submit" form="payment-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Record payment"}</button></>}>
        <form id="payment-form" onSubmit={submitPayment} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6"><label className="form-label" htmlFor="p-amount">Amount (₹)</label>
            <input id="p-amount" type="number" min="0.01" step="0.01" className="form-control" required value={paymentForm.amountRupees} onChange={(e) => setPaymentForm({ ...paymentForm, amountRupees: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="p-method">Method</label>
            <select id="p-method" className="form-select" value={paymentForm.method} onChange={(e) => setPaymentForm({ ...paymentForm, method: e.target.value })}>
              {["bank_transfer", "upi", "cash", "cheque", "card", "other"].map((m) => <option key={m} value={m}>{m.replace(/_/g, " ")}</option>)}</select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="p-ref">Reference</label>
            <input id="p-ref" className="form-control" value={paymentForm.reference} onChange={(e) => setPaymentForm({ ...paymentForm, reference: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="p-notes">Notes</label>
            <input id="p-notes" className="form-control" value={paymentForm.notes} onChange={(e) => setPaymentForm({ ...paymentForm, notes: e.target.value })} /></div>
        </form>
      </Modal>
    </>
  );
}
