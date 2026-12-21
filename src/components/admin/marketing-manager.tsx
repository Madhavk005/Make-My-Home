"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Pagination, Tabs, formatDate, formatMoney } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type CampaignRow = {
  id: string; name: string; channel: string; status: string; budgetPaise: number;
  startDate: string | null; endDate: string | null; utmSource: string | null; utmCampaign: string | null;
  notes: string | null; leadCount: number; convertedCount: number; discountCodeCount: number;
};
type DiscountRow = {
  id: string; code: string; description: string | null; discountType: "percent" | "fixed";
  valueBps: number; maxDiscountPaise: number | null; minOrderPaise: number; usageLimit: number | null;
  usedCount: number; validFrom: string | null; validUntil: string | null; status: string;
  campaignId: string | null; campaignName: string | null; valueLabel: string;
};
type ReferralRow = {
  id: string; referrerName: string | null; referrerPhone: string | null; referredName: string;
  referredPhone: string; status: string; rewardPaise: number; campaignName: string | null;
  notes: string | null; createdAt: string;
};

const CHANNELS = ["whatsapp", "email", "sms", "social", "google", "referral", "offline", "other"];
const CAMPAIGN_STATUSES = ["draft", "active", "paused", "completed"];
const DISCOUNT_STATUSES = ["active", "paused", "expired"];
const REFERRAL_STATUSES = ["invited", "contacted", "converted", "rewarded", "lost"];
const PAGE_SIZE = 20;

export function MarketingManager({ canWrite }: { canWrite: boolean }) {
  const [tab, setTab] = useState("campaigns");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");

  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [campaignTotal, setCampaignTotal] = useState(0);
  const [campaignPage, setCampaignPage] = useState(1);
  const [campaignSearch, setCampaignSearch] = useState("");
  const [discounts, setDiscounts] = useState<DiscountRow[]>([]);
  const [discountTotal, setDiscountTotal] = useState(0);
  const [discountPage, setDiscountPage] = useState(1);
  const [referrals, setReferrals] = useState<ReferralRow[]>([]);
  const [referralTotal, setReferralTotal] = useState(0);
  const [referralPage, setReferralPage] = useState(1);
  const [loading, setLoading] = useState(true);

  const [campaignModal, setCampaignModal] = useState(false);
  const [campaignForm, setCampaignForm] = useState({ name: "", channel: "whatsapp", status: "draft", budgetRupees: "", startDate: "", endDate: "", utmSource: "", utmCampaign: "", notes: "" });
  const [discountModal, setDiscountModal] = useState(false);
  const [discountForm, setDiscountForm] = useState({ code: "", description: "", discountType: "percent", value: "", maxDiscountRupees: "", minOrderRupees: "", usageLimit: "", validFrom: "", validUntil: "", status: "active", campaignId: "" });
  const [referralModal, setReferralModal] = useState(false);
  const [referralForm, setReferralForm] = useState({ referredName: "", referredPhone: "", status: "invited", rewardRupees: "", campaignId: "", notes: "" });

  const loadCampaigns = useCallback(async () => {
    const params = new URLSearchParams({ page: String(campaignPage), pageSize: String(PAGE_SIZE) });
    if (campaignSearch.trim()) params.set("search", campaignSearch.trim());
    const response = await fetch(`/api/admin/marketing/campaigns?${params.toString()}`, { cache: "no-store" });
    const data = (await response.json().catch(() => ({}))) as { items?: CampaignRow[]; total?: number; error?: string };
    if (!response.ok) throw new Error(data.error || "Could not load campaigns.");
    setCampaigns(data.items ?? []); setCampaignTotal(data.total ?? 0);
  }, [campaignPage, campaignSearch]);

  const loadDiscounts = useCallback(async () => {
    const response = await fetch(`/api/admin/marketing/discount-codes?page=${discountPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
    const data = (await response.json().catch(() => ({}))) as { items?: DiscountRow[]; total?: number; error?: string };
    if (!response.ok) throw new Error(data.error || "Could not load discount codes.");
    setDiscounts(data.items ?? []); setDiscountTotal(data.total ?? 0);
  }, [discountPage]);

  const loadReferrals = useCallback(async () => {
    const response = await fetch(`/api/admin/marketing/referrals?page=${referralPage}&pageSize=${PAGE_SIZE}`, { cache: "no-store" });
    const data = (await response.json().catch(() => ({}))) as { items?: ReferralRow[]; total?: number; error?: string };
    if (!response.ok) throw new Error(data.error || "Could not load referrals.");
    setReferrals(data.items ?? []); setReferralTotal(data.total ?? 0);
  }, [referralPage]);

  const load = useCallback(async (silent = false) => {
    if (!silent) { setLoading(true); setError(""); }
    try {
      if (tab === "campaigns") await loadCampaigns();
      else if (tab === "discounts") await loadDiscounts();
      else await loadReferrals();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load marketing data.");
    } finally { if (!silent) setLoading(false); }
  }, [tab, loadCampaigns, loadDiscounts, loadReferrals]);

  useEffect(() => {
    const timer = window.setTimeout(load, 180);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  async function createCampaign(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const response = await fetch("/api/admin/marketing/campaigns", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: campaignForm.name, channel: campaignForm.channel, status: campaignForm.status,
          budgetPaise: Math.round(Number(campaignForm.budgetRupees || 0) * 100),
          startDate: campaignForm.startDate || null, endDate: campaignForm.endDate || null,
          utmSource: campaignForm.utmSource, utmCampaign: campaignForm.utmCampaign, notes: campaignForm.notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create campaign.");
      setCampaignModal(false); setNotice("Campaign created."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not create campaign."); }
    finally { setSaving(false); }
  }

  async function patchResource(path: string, body: Record<string, unknown>, successMessage: string) {
    setError(""); setNotice("");
    try {
      const response = await fetch(path, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Update failed.");
      setNotice(successMessage); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Update failed."); }
  }

  async function removeResource(path: string, successMessage: string) {
    if (!window.confirm("Permanently delete this record?")) return;
    setError(""); setNotice("");
    try {
      const response = await fetch(path, { method: "DELETE" });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Delete failed.");
      setNotice(successMessage); await load();
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Delete failed."); }
  }

  async function createDiscount(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const valueNumber = Number(discountForm.value);
      const valueBps = discountForm.discountType === "percent" ? Math.round(valueNumber * 100) : Math.round(valueNumber * 100);
      const response = await fetch("/api/admin/marketing/discount-codes", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: discountForm.code, description: discountForm.description, discountType: discountForm.discountType,
          valueBps,
          maxDiscountPaise: discountForm.maxDiscountRupees === "" ? null : Math.round(Number(discountForm.maxDiscountRupees) * 100),
          minOrderPaise: Math.round(Number(discountForm.minOrderRupees || 0) * 100),
          usageLimit: discountForm.usageLimit === "" ? null : Number(discountForm.usageLimit),
          validFrom: discountForm.validFrom || null, validUntil: discountForm.validUntil || null,
          status: discountForm.status, campaignId: discountForm.campaignId || null,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create discount code.");
      setDiscountModal(false); setNotice("Discount code created."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not create discount code."); }
    finally { setSaving(false); }
  }

  async function createReferral(event: React.FormEvent) {
    event.preventDefault(); setSaving(true); setModalError("");
    try {
      const response = await fetch("/api/admin/marketing/referrals", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referredName: referralForm.referredName, referredPhone: referralForm.referredPhone,
          status: referralForm.status, rewardPaise: Math.round(Number(referralForm.rewardRupees || 0) * 100),
          campaignId: referralForm.campaignId || null, notes: referralForm.notes,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create referral.");
      setReferralModal(false); setNotice("Referral logged."); await load();
    } catch (caught) { setModalError(caught instanceof Error ? caught.message : "Could not create referral."); }
    finally { setSaving(false); }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs active={tab} onChange={setTab} tabs={[
        { key: "campaigns", label: "Campaigns" },
        { key: "discounts", label: "Discount codes" },
        { key: "referrals", label: "Referrals" },
      ]} />

      {tab === "campaigns" ? (
        <>
          <div className="admin-toolbar">
            <input className="form-control" placeholder="Search campaigns..." value={campaignSearch}
              onChange={(e) => { setCampaignSearch(e.target.value); setCampaignPage(1); }} />
            {canWrite ? <button type="button" className="btn btn-primary ms-auto" onClick={() => { setModalError(""); setCampaignModal(true); }}>New campaign</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Campaign</th><th>Channel</th><th>Status</th><th>Budget</th><th>Window</th><th>Leads</th><th>Converted</th><th>UTM</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={9} label="Loading campaigns…" /> : campaigns.length === 0 ? <EmptyRow colSpan={9} label="No campaigns yet." /> : campaigns.map((row) => (
                <tr key={row.id}>
                  <td><div className="fw-semibold">{row.name}</div>{row.notes ? <div className="small text-secondary">{row.notes}</div> : null}</td>
                  <td>{row.channel}</td>
                  <td>
                    {canWrite ? (
                      <select className="form-select form-select-sm" style={{ minWidth: 110 }} value={row.status}
                        onChange={(e) => patchResource(`/api/admin/marketing/campaigns/${row.id}`, { status: e.target.value }, "Campaign status updated.")}>
                        {CAMPAIGN_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : <span className="badge bg-blue-lt">{row.status}</span>}
                  </td>
                  <td>{formatMoney(row.budgetPaise)}</td>
                  <td className="small">{row.startDate ?? "—"} → {row.endDate ?? "—"}</td>
                  <td>{row.leadCount}</td>
                  <td>{row.convertedCount}</td>
                  <td className="small text-secondary">{row.utmSource ?? "—"}{row.utmCampaign ? ` / ${row.utmCampaign}` : ""}</td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeResource(`/api/admin/marketing/campaigns/${row.id}`, "Campaign deleted.")}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={campaignPage} pageSize={PAGE_SIZE} total={campaignTotal} onPage={setCampaignPage} />
        </>
      ) : null}

      {tab === "discounts" ? (
        <>
          <div className="admin-toolbar">
            {canWrite ? <button type="button" className="btn btn-primary" onClick={() => { setModalError(""); setDiscountModal(true); }}>New discount code</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Code</th><th>Discount</th><th>Min order</th><th>Usage</th><th>Validity</th><th>Campaign</th><th>Status</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={8} label="Loading discount codes…" /> : discounts.length === 0 ? <EmptyRow colSpan={8} label="No discount codes yet." /> : discounts.map((row) => (
                <tr key={row.id}>
                  <td><div className="fw-semibold font-monospace">{row.code}</div>{row.description ? <div className="small text-secondary">{row.description}</div> : null}</td>
                  <td>{row.valueLabel}{row.maxDiscountPaise !== null ? <div className="small text-secondary">Max {formatMoney(row.maxDiscountPaise)}</div> : null}</td>
                  <td>{formatMoney(row.minOrderPaise)}</td>
                  <td>{row.usedCount}{row.usageLimit ? ` / ${row.usageLimit}` : ""}</td>
                  <td className="small">{row.validFrom ?? "—"} → {row.validUntil ?? "—"}</td>
                  <td className="small">{row.campaignName ?? "—"}</td>
                  <td>
                    {canWrite ? (
                      <select className="form-select form-select-sm" style={{ minWidth: 100 }} value={row.status}
                        onChange={(e) => patchResource(`/api/admin/marketing/discount-codes/${row.id}`, { status: e.target.value }, "Discount status updated.")}>
                        {DISCOUNT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : <span className="badge bg-blue-lt">{row.status}</span>}
                  </td>
                  <td className="text-end">{canWrite ? <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => removeResource(`/api/admin/marketing/discount-codes/${row.id}`, "Discount code deleted.")}>Delete</button> : null}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={discountPage} pageSize={PAGE_SIZE} total={discountTotal} onPage={setDiscountPage} />
        </>
      ) : null}

      {tab === "referrals" ? (
        <>
          <div className="admin-toolbar">
            {canWrite ? <button type="button" className="btn btn-primary" onClick={() => { setModalError(""); setReferralModal(true); }}>Log referral</button> : null}
          </div>
          <div className="card"><div className="table-responsive"><table className="table table-vcenter card-table">
            <thead><tr><th>Referred</th><th>Referrer</th><th>Status</th><th>Reward</th><th>Campaign</th><th>Notes</th><th /></tr></thead>
            <tbody>
              {loading ? <EmptyRow colSpan={7} label="Loading referrals…" /> : referrals.length === 0 ? <EmptyRow colSpan={7} label="No referrals yet." /> : referrals.map((row) => (
                <tr key={row.id}>
                  <td><div className="fw-semibold">{row.referredName}</div><div className="small text-secondary">{row.referredPhone}</div></td>
                  <td className="small">{row.referrerName ?? "—"}<div className="text-secondary">{row.referrerPhone ?? ""}</div></td>
                  <td>
                    {canWrite ? (
                      <select className="form-select form-select-sm" style={{ minWidth: 110 }} value={row.status}
                        onChange={(e) => patchResource(`/api/admin/marketing/referrals/${row.id}`, { status: e.target.value }, "Referral updated.")}>
                        {REFERRAL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    ) : <span className="badge bg-blue-lt">{row.status}</span>}
                  </td>
                  <td>{formatMoney(row.rewardPaise)}</td>
                  <td className="small">{row.campaignName ?? "—"}</td>
                  <td className="small">{row.notes ?? "—"}</td>
                  <td className="text-end small text-secondary">{formatDate(row.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table></div></div>
          <Pagination page={referralPage} pageSize={PAGE_SIZE} total={referralTotal} onPage={setReferralPage} />
        </>
      ) : null}

      <Modal open={campaignModal} onClose={() => setCampaignModal(false)} title="New campaign" size="lg"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setCampaignModal(false)}>Cancel</button><button type="submit" form="campaign-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Create campaign"}</button></>}>
        <form id="campaign-form" onSubmit={createCampaign} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-8"><label className="form-label" htmlFor="mc-name">Name</label>
            <input id="mc-name" className="form-control" required value={campaignForm.name} onChange={(e) => setCampaignForm({ ...campaignForm, name: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-budget">Budget (₹)</label>
            <input id="mc-budget" type="number" min="0" className="form-control" value={campaignForm.budgetRupees} onChange={(e) => setCampaignForm({ ...campaignForm, budgetRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-channel">Channel</label>
            <select id="mc-channel" className="form-select" value={campaignForm.channel} onChange={(e) => setCampaignForm({ ...campaignForm, channel: e.target.value })}>
              {CHANNELS.map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-status">Status</label>
            <select id="mc-status" className="form-select" value={campaignForm.status} onChange={(e) => setCampaignForm({ ...campaignForm, status: e.target.value })}>
              {CAMPAIGN_STATUSES.map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-utm-source">UTM source</label>
            <input id="mc-utm-source" className="form-control" value={campaignForm.utmSource} onChange={(e) => setCampaignForm({ ...campaignForm, utmSource: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-utm-camp">UTM campaign</label>
            <input id="mc-utm-camp" className="form-control" value={campaignForm.utmCampaign} onChange={(e) => setCampaignForm({ ...campaignForm, utmCampaign: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-start">Start date</label>
            <input id="mc-start" type="date" className="form-control" value={campaignForm.startDate} onChange={(e) => setCampaignForm({ ...campaignForm, startDate: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="mc-end">End date</label>
            <input id="mc-end" type="date" className="form-control" value={campaignForm.endDate} onChange={(e) => setCampaignForm({ ...campaignForm, endDate: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="mc-notes">Notes</label>
            <textarea id="mc-notes" className="form-control" rows={2} value={campaignForm.notes} onChange={(e) => setCampaignForm({ ...campaignForm, notes: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={discountModal} onClose={() => setDiscountModal(false)} title="New discount code" size="lg"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setDiscountModal(false)}>Cancel</button><button type="submit" form="discount-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Create code"}</button></>}>
        <form id="discount-form" onSubmit={createDiscount} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-4"><label className="form-label" htmlFor="md-code">Code</label>
            <input id="md-code" className="form-control text-uppercase font-monospace" required value={discountForm.code} onChange={(e) => setDiscountForm({ ...discountForm, code: e.target.value.toUpperCase() })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-type">Type</label>
            <select id="md-type" className="form-select" value={discountForm.discountType} onChange={(e) => setDiscountForm({ ...discountForm, discountType: e.target.value })}>
              <option value="percent">Percent (%)</option><option value="fixed">Fixed (₹)</option></select></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-value">Value</label>
            <input id="md-value" type="number" min="0" step="0.01" className="form-control" required value={discountForm.value} onChange={(e) => setDiscountForm({ ...discountForm, value: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-max">Max discount (₹, optional)</label>
            <input id="md-max" type="number" min="0" className="form-control" value={discountForm.maxDiscountRupees} onChange={(e) => setDiscountForm({ ...discountForm, maxDiscountRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-min">Min order (₹)</label>
            <input id="md-min" type="number" min="0" className="form-control" value={discountForm.minOrderRupees} onChange={(e) => setDiscountForm({ ...discountForm, minOrderRupees: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-limit">Usage limit (optional)</label>
            <input id="md-limit" type="number" min="1" className="form-control" value={discountForm.usageLimit} onChange={(e) => setDiscountForm({ ...discountForm, usageLimit: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-from">Valid from</label>
            <input id="md-from" type="date" className="form-control" value={discountForm.validFrom} onChange={(e) => setDiscountForm({ ...discountForm, validFrom: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-until">Valid until</label>
            <input id="md-until" type="date" className="form-control" value={discountForm.validUntil} onChange={(e) => setDiscountForm({ ...discountForm, validUntil: e.target.value })} /></div>
          <div className="col-md-4"><label className="form-label" htmlFor="md-status">Status</label>
            <select id="md-status" className="form-select" value={discountForm.status} onChange={(e) => setDiscountForm({ ...discountForm, status: e.target.value })}>
              {DISCOUNT_STATUSES.map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
          <div className="col-12"><label className="form-label" htmlFor="md-desc">Description</label>
            <input id="md-desc" className="form-control" value={discountForm.description} onChange={(e) => setDiscountForm({ ...discountForm, description: e.target.value })} /></div>
        </form>
      </Modal>

      <Modal open={referralModal} onClose={() => setReferralModal(false)} title="Log referral"
        footer={<><button type="button" className="btn btn-outline-secondary" onClick={() => setReferralModal(false)}>Cancel</button><button type="submit" form="referral-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save referral"}</button></>}>
        <form id="referral-form" onSubmit={createReferral} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6"><label className="form-label" htmlFor="mr-name">Referred name</label>
            <input id="mr-name" className="form-control" required value={referralForm.referredName} onChange={(e) => setReferralForm({ ...referralForm, referredName: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="mr-phone">Referred phone</label>
            <input id="mr-phone" className="form-control" required value={referralForm.referredPhone} onChange={(e) => setReferralForm({ ...referralForm, referredPhone: e.target.value })} /></div>
          <div className="col-md-6"><label className="form-label" htmlFor="mr-status">Status</label>
            <select id="mr-status" className="form-select" value={referralForm.status} onChange={(e) => setReferralForm({ ...referralForm, status: e.target.value })}>
              {REFERRAL_STATUSES.map((v) => <option key={v} value={v}>{v}</option>)}</select></div>
          <div className="col-md-6"><label className="form-label" htmlFor="mr-reward">Reward (₹)</label>
            <input id="mr-reward" type="number" min="0" className="form-control" value={referralForm.rewardRupees} onChange={(e) => setReferralForm({ ...referralForm, rewardRupees: e.target.value })} /></div>
          <div className="col-12"><label className="form-label" htmlFor="mr-notes">Notes</label>
            <textarea id="mr-notes" className="form-control" rows={2} value={referralForm.notes} onChange={(e) => setReferralForm({ ...referralForm, notes: e.target.value })} /></div>
        </form>
      </Modal>
    </>
  );
}
