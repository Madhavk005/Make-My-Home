"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import {
  EmptyRow,
  ErrorAlert,
  Modal,
  NoticeAlert,
  Pagination,
  formatMoney,
  formatDate,
} from "./ui";
import { useLiveRefresh } from "./live-refresh";

export type CustomerListItem = {
  id: string;
  name: string;
  phone: string;
  email: string | null;
  location: string | null;
  status: string;
  segment: string | null;
  tags: string[];
  notes: string | null;
  createdAt: string;
  enquiryCount: number;
  orderCount: number;
  projectCount: number;
  paidPaise: number;
};

const STATUSES = ["active", "prospect", "inactive", "blocked"];
const SEGMENTS = ["individual", "contractor", "builder", "architect", "business", "vip"];
const PAGE_SIZE = 20;

const emptyForm = {
  name: "",
  phone: "",
  email: "",
  location: "",
  status: "active",
  segment: "",
  tags: "",
  notes: "",
  defaultPropertyType: "",
};

export function CustomersManager({ canWrite }: { canWrite: boolean }) {
  const [items, setItems] = useState<CustomerListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [segment, setSegment] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      if (segment) params.set("segment", segment);
      const response = await fetch(`/api/admin/customers?${params.toString()}`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as {
        items?: CustomerListItem[];
        total?: number;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load customers.");
      setItems(data.items ?? []);
      setTotal(data.total ?? 0);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load customers.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, status, segment]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  async function createCustomer(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setFormError("");
    try {
      const response = await fetch("/api/admin/customers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error || "Could not create customer.");
      setModalOpen(false);
      setForm(emptyForm);
      setNotice("Customer created.");
      setPage(1);
      await load();
    } catch (caught) {
      setFormError(caught instanceof Error ? caught.message : "Could not create customer.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <div className="admin-toolbar">
        <input
          className="form-control"
          placeholder="Search name, phone, email, location..."
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
            setPage(1);
          }}
        />
        <select
          className="form-select"
          value={status}
          onChange={(event) => {
            setStatus(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by status"
        >
          <option value="">All statuses</option>
          {STATUSES.map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
        <select
          className="form-select"
          value={segment}
          onChange={(event) => {
            setSegment(event.target.value);
            setPage(1);
          }}
          aria-label="Filter by segment"
        >
          <option value="">All segments</option>
          {SEGMENTS.map((value) => (
            <option key={value} value={value}>{value}</option>
          ))}
        </select>
        {canWrite ? (
          <button type="button" className="btn btn-primary ms-auto" onClick={() => setModalOpen(true)}>
            Add customer
          </button>
        ) : null}
      </div>

      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Contact</th>
                <th>Status</th>
                <th>Segment</th>
                <th>Activity</th>
                <th>Collected</th>
                <th>Created</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <EmptyRow colSpan={8} label="Loading customers…" />
              ) : items.length === 0 ? (
                <EmptyRow colSpan={8} label="No customers match your filters." />
              ) : (
                items.map((customer) => (
                  <tr key={customer.id}>
                    <td>
                      <Link href={`/admin/customers/${customer.id}`} className="fw-semibold text-decoration-none">
                        {customer.name}
                      </Link>
                      <div className="text-secondary small">{customer.location ?? "—"}</div>
                    </td>
                    <td>
                      <div>{customer.phone}</div>
                      <div className="text-secondary small">{customer.email ?? "—"}</div>
                    </td>
                    <td><span className="badge bg-blue-lt">{customer.status}</span></td>
                    <td>{customer.segment ?? "—"}</td>
                    <td className="text-secondary small">
                      {customer.enquiryCount} enquiries · {customer.orderCount} orders · {customer.projectCount} projects
                    </td>
                    <td className="fw-semibold">{formatMoney(customer.paidPaise)}</td>
                    <td className="text-secondary small">{formatDate(customer.createdAt)}</td>
                    <td className="text-end">
                      <Link href={`/admin/customers/${customer.id}`} className="btn btn-sm btn-outline-secondary">
                        View
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
      <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />

      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Add customer"
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" form="customer-form" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Create customer"}
            </button>
          </>
        }
      >
        <form id="customer-form" onSubmit={createCustomer} className="row g-3">
          <ErrorAlert message={formError} />
          <div className="col-md-6">
            <label className="form-label" htmlFor="c-name">Full name</label>
            <input id="c-name" className="form-control" required minLength={2} maxLength={120}
              value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="c-phone">Phone</label>
            <input id="c-phone" className="form-control" required
              value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="c-email">Email</label>
            <input id="c-email" type="email" className="form-control"
              value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="c-location">Location</label>
            <input id="c-location" className="form-control"
              value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="c-status">Status</label>
            <select id="c-status" className="form-select"
              value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              {STATUSES.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="c-segment">Segment</label>
            <select id="c-segment" className="form-select"
              value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })}>
              <option value="">Not set</option>
              {SEGMENTS.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="c-property">Property type</label>
            <input id="c-property" className="form-control"
              value={form.defaultPropertyType}
              onChange={(e) => setForm({ ...form, defaultPropertyType: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="c-tags">Tags (comma separated)</label>
            <input id="c-tags" className="form-control"
              value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="c-notes">Internal notes</label>
            <textarea id="c-notes" className="form-control" rows={3} maxLength={4000}
              value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} />
          </div>
        </form>
      </Modal>
    </>
  );
}
