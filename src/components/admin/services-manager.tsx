"use client";

import { useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert } from "./ui";

export type ServiceRow = {
  id: string;
  name: string;
  slug: string;
  categoryName: string | null;
  categorySlug: string | null;
  subcategoryLabel: string | null;
  shortDescription: string;
  pricingMode: string;
  basePrice: number | null;
  priceUnit: string | null;
  availability: string;
  featured: boolean;
  order: number;
};

const AVAILABILITY = ["available", "on_request", "unavailable"];

export function ServicesManager({
  initialServices,
  writeConfigured,
}: {
  initialServices: ServiceRow[];
  writeConfigured: boolean;
}) {
  const [services, setServices] = useState(initialServices);
  const [syncedInitial, setSyncedInitial] = useState(initialServices);

  // Keep server-refreshed data in sync without clobbering local state on every render.
  if (initialServices !== syncedInitial) {
    setSyncedInitial(initialServices);
    setServices(initialServices);
  }

  const [editing, setEditing] = useState<ServiceRow | null>(null);
  const [form, setForm] = useState({ name: "", shortDescription: "", basePrice: "", priceUnit: "", availability: "available", featured: false, order: "0" });
  const [saving, setSaving] = useState(false);
  const [error] = useState("");
  const [modalError, setModalError] = useState("");
  const [notice, setNotice] = useState("");

  function openEdit(service: ServiceRow) {
    setEditing(service);
    setForm({
      name: service.name,
      shortDescription: service.shortDescription,
      basePrice: service.basePrice !== null ? String(service.basePrice) : "",
      priceUnit: service.priceUnit ?? "",
      availability: service.availability,
      featured: service.featured,
      order: String(service.order),
    });
    setModalError("");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!editing) return;
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/services/${encodeURIComponent(editing.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          shortDescription: form.shortDescription,
          basePrice: form.basePrice === "" ? null : Number(form.basePrice),
          priceUnit: form.priceUnit,
          availability: form.availability,
          featured: form.featured,
          order: Number(form.order),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not update service.");
      setServices((rows) => rows.map((row) => row.id === editing.id ? {
        ...row,
        name: form.name,
        shortDescription: form.shortDescription,
        basePrice: form.basePrice === "" ? null : Number(form.basePrice),
        priceUnit: form.priceUnit,
        availability: form.availability,
        featured: form.featured,
        order: Number(form.order),
      } : row));
      setEditing(null);
      setNotice("Service updated in Sanity.");
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not update service.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      {!writeConfigured ? (
        <div className="alert alert-warning">
          <strong>Read-only catalogue.</strong> Set <code>SANITY_API_WRITE_TOKEN</code> to edit services from Admin OS, or use Sanity Studio.
        </div>
      ) : null}
      <div className="admin-toolbar">
        <span className="text-secondary small">
          Showing {services.length} services from Sanity catalogue
        </span>
        <a href="/studio" target="_blank" rel="noopener noreferrer" className="btn btn-outline-secondary ms-auto">
          Open Sanity Studio
        </a>
      </div>
      <div className="card">
        <div className="table-responsive">
          <table className="table table-vcenter card-table">
            <thead>
              <tr>
                <th>Service</th>
                <th>Category</th>
                <th>Pricing</th>
                <th>Availability</th>
                <th>Featured</th>
                <th>Order</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {services.length === 0 ? <EmptyRow colSpan={7} label="No services found in Sanity." /> : services.map((service) => (
                <tr key={service.id}>
                  <td>
                    <div className="fw-semibold">{service.name}</div>
                    <div className="small text-secondary">/{service.slug}</div>
                  </td>
                  <td>
                    {service.categoryName ?? "—"}
                    {service.subcategoryLabel ? <div className="small text-secondary">{service.subcategoryLabel}</div> : null}
                  </td>
                  <td>
                    {service.pricingMode === "fixed" && service.basePrice !== null
                      ? `₹${service.basePrice}${service.priceUnit ? ` / ${service.priceUnit}` : ""}`
                      : "On quotation"}
                  </td>
                  <td>
                    <span className={`badge ${service.availability === "available" ? "bg-green-lt" : service.availability === "unavailable" ? "bg-red-lt" : "bg-yellow-lt"}`}>
                      {service.availability.replace(/_/g, " ")}
                    </span>
                  </td>
                  <td>{service.featured ? <span className="badge bg-blue-lt">Featured</span> : "—"}</td>
                  <td>{service.order}</td>
                  <td className="text-end">
                    <button type="button" className="btn btn-sm btn-outline-secondary" disabled={!writeConfigured}
                      onClick={() => openEdit(service)}>
                      Edit
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing ? `Edit ${editing.name}` : "Edit service"}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setEditing(null)}>Cancel</button>
            <button type="submit" form="service-edit-form" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save changes"}
            </button>
          </>
        }
      >
        <form id="service-edit-form" onSubmit={save} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-8">
            <label className="form-label" htmlFor="s-name">Name</label>
            <input id="s-name" className="form-control" required minLength={2} maxLength={120}
              value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="s-order">Sort order</label>
            <input id="s-order" type="number" className="form-control" value={form.order}
              onChange={(e) => setForm({ ...form, order: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="s-desc">Short description</label>
            <textarea id="s-desc" className="form-control" rows={3} required minLength={10} maxLength={600}
              value={form.shortDescription} onChange={(e) => setForm({ ...form, shortDescription: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="s-price">Base price (₹)</label>
            <input id="s-price" type="number" min="0" step="0.01" className="form-control" value={form.basePrice}
              onChange={(e) => setForm({ ...form, basePrice: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="s-unit">Price unit</label>
            <input id="s-unit" className="form-control" value={form.priceUnit}
              onChange={(e) => setForm({ ...form, priceUnit: e.target.value })} placeholder="per sq ft, per visit..." />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="s-avail">Availability</label>
            <select id="s-avail" className="form-select" value={form.availability}
              onChange={(e) => setForm({ ...form, availability: e.target.value })}>
              {AVAILABILITY.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div className="col-12">
            <label className="form-check">
              <input type="checkbox" className="form-check-input" checked={form.featured}
                onChange={(e) => setForm({ ...form, featured: e.target.checked })} />
              <span className="form-check-label">Featured on storefront</span>
            </label>
          </div>
        </form>
      </Modal>
    </>
  );
}
