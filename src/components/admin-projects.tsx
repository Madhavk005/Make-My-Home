"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  PROJECT_STATUSES,
  PROJECT_STATUS_LABELS,
  type ProjectStatus,
} from "@/lib/project-core";
import { useLiveRefresh } from "./admin/live-refresh";

type ProjectSummary = {
  id: string;
  projectCode: string;
  title: string;
  status: ProjectStatus;
  orderId: string;
  orderReference: string | null;
  enquiryId: string | null;
  enquiryReference: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  startDate: string | null;
  estimatedEndDate: string | null;
  actualEndDate: string | null;
  assignedManagerEmail: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
};

type HistoryEntry = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  note: string | null;
  changedBy: string | null;
  createdAt: string;
};

type ProjectDetail = ProjectSummary & { history: HistoryEntry[] };

function formatDate(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString("en-IN", {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function statusLabel(status: string): string {
  return status in PROJECT_STATUS_LABELS
    ? PROJECT_STATUS_LABELS[status as ProjectStatus]
    : status;
}

export function AdminProjects() {
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [toStatus, setToStatus] = useState<ProjectStatus>("planning");
  const [startDate, setStartDate] = useState("");
  const [estimatedEndDate, setEstimatedEndDate] = useState("");
  const [managerEmail, setManagerEmail] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const response = await fetch(
        `/api/admin/projects?status=${encodeURIComponent(filter)}`,
        { cache: "no-store" },
      );
      const data = (await response.json().catch(() => ({}))) as {
        projects?: ProjectSummary[];
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load projects.");
      setProjects(data.projects ?? []);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load projects.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  useLiveRefresh(() => load(true));

  function applyDetail(project: ProjectDetail) {
    setDetail(project);
    setToStatus(project.status);
    setStartDate(project.startDate ?? "");
    setEstimatedEndDate(project.estimatedEndDate ?? "");
    setManagerEmail(project.assignedManagerEmail ?? "");
    setNote("");
  }

  async function openProject(projectId: string) {
    setDetailLoading(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/projects/${projectId}`, {
        cache: "no-store",
      });
      const data = (await response.json().catch(() => ({}))) as {
        project?: ProjectDetail;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not load the project.");
      if (data.project) applyDetail(data.project);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load the project.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function saveProject(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/projects/${detail.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toStatus,
          startDate: startDate || null,
          estimatedEndDate: estimatedEndDate || null,
          assignedManagerEmail: managerEmail.trim(),
          note: note.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        project?: ProjectDetail;
        error?: string;
      };
      if (!response.ok) throw new Error(data.error || "Could not update the project.");
      if (data.project) applyDetail(data.project);
      setNotice("Project updated and customer notified.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the project.");
    } finally {
      setSaving(false);
    }
  }

  const filtered = useMemo(() => {
    if (!search.trim()) return projects;
    const needle = search.trim().toLowerCase();
    return projects.filter(
      (project) =>
        project.projectCode.toLowerCase().includes(needle) ||
        project.title.toLowerCase().includes(needle) ||
        (project.orderReference ?? "").toLowerCase().includes(needle) ||
        (project.customerName ?? "").toLowerCase().includes(needle) ||
        (project.customerPhone ?? "").includes(needle) ||
        (project.assignedManagerEmail ?? "").toLowerCase().includes(needle),
    );
  }, [projects, search]);

  return (
    <div>
      {notice ? <p role="status" className="text-success">{notice}</p> : null}

      <div className="d-flex flex-wrap gap-2 mb-3">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search project code, order, customer, manager…"
          className="form-control"
          style={{ maxWidth: 380 }}
        />
        <select
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
          className="form-select"
          style={{ maxWidth: 220 }}
        >
          <option value="all">All statuses</option>
          {PROJECT_STATUSES.map((status) => (
            <option key={status} value={status}>
              {PROJECT_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
        <button type="button" className="btn btn-secondary" onClick={() => void load()} disabled={loading}>
          Refresh
        </button>
      </div>

      {error ? <p role="alert" className="text-danger">{error}</p> : null}
      {detailLoading ? <p className="text-secondary">Loading project details…</p> : null}

      {detail ? (
        <div className="card mb-3 border-primary">
          <div className="card-body">
            <div className="d-flex flex-wrap justify-content-between gap-2">
              <div>
                <h3 className="card-title mb-1">
                  {detail.projectCode} · {detail.title}
                </h3>
                <p className="text-secondary mb-0">
                  {detail.customerName ?? "Customer"} · {detail.customerPhone ?? "—"}
                  {detail.orderReference ? ` · Order ${detail.orderReference}` : ""}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost-secondary"
                onClick={() => setDetail(null)}
              >
                Close
              </button>
            </div>

            <form onSubmit={saveProject} className="mt-3">
              <div className="row g-3">
                <div className="col-md-4">
                  <label htmlFor="project-status" className="form-label">
                    Project stage
                  </label>
                  <select
                    id="project-status"
                    className="form-select"
                    value={toStatus}
                    onChange={(event) => setToStatus(event.target.value as ProjectStatus)}
                  >
                    {PROJECT_STATUSES.map((status) => (
                      <option key={status} value={status}>
                        {PROJECT_STATUS_LABELS[status]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="col-md-4">
                  <label htmlFor="project-start" className="form-label">
                    Start date
                  </label>
                  <input
                    id="project-start"
                    type="date"
                    className="form-control"
                    value={startDate}
                    onChange={(event) => setStartDate(event.target.value)}
                  />
                </div>
                <div className="col-md-4">
                  <label htmlFor="project-estimate" className="form-label">
                    Estimated end date
                  </label>
                  <input
                    id="project-estimate"
                    type="date"
                    className="form-control"
                    value={estimatedEndDate}
                    onChange={(event) => setEstimatedEndDate(event.target.value)}
                  />
                </div>
                <div className="col-md-6">
                  <label htmlFor="project-manager" className="form-label">
                    Assigned manager email
                  </label>
                  <input
                    id="project-manager"
                    type="email"
                    className="form-control"
                    value={managerEmail}
                    onChange={(event) => setManagerEmail(event.target.value)}
                    placeholder="manager@makemyhome.shop"
                  />
                </div>
                <div className="col-md-6">
                  <label htmlFor="project-note" className="form-label">
                    Stage note (visible to customer)
                  </label>
                  <input
                    id="project-note"
                    className="form-control"
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="Example: Electrical rough-in completed and inspected."
                  />
                </div>
              </div>
              <div className="d-flex flex-wrap gap-2 mt-3">
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? "Saving…" : "Save project update"}
                </button>
                {detail.enquiryId ? (
                  <Link
                    href={`/admin/enquiries/${detail.enquiryId}`}
                    className="btn btn-secondary"
                  >
                    Open enquiry
                  </Link>
                ) : null}
                {detail.orderId ? (
                  <Link href="/admin/orders" className="btn btn-secondary">
                    View orders
                  </Link>
                ) : null}
              </div>
            </form>

            <div className="row g-3 mt-4">
              <div className="col-lg-5">
                <h4 className="mb-2">Current timeline</h4>
                <dl className="row mb-0">
                  <dt className="col-5 text-secondary">Status</dt>
                  <dd className="col-7">{statusLabel(detail.status)}</dd>
                  <dt className="col-5 text-secondary">Started</dt>
                  <dd className="col-7">{detail.startDate ?? "—"}</dd>
                  <dt className="col-5 text-secondary">Estimated end</dt>
                  <dd className="col-7">{detail.estimatedEndDate ?? "—"}</dd>
                  <dt className="col-5 text-secondary">Completed</dt>
                  <dd className="col-7">{detail.actualEndDate ?? "—"}</dd>
                  <dt className="col-5 text-secondary">Manager</dt>
                  <dd className="col-7">{detail.assignedManagerEmail ?? "Unassigned"}</dd>
                  <dt className="col-5 text-secondary">Last updated</dt>
                  <dd className="col-7">{formatDate(detail.updatedAt)}</dd>
                </dl>
              </div>
              <div className="col-lg-7">
                <h4 className="mb-2">Status history</h4>
                {detail.history.length === 0 ? (
                  <p className="text-secondary">No history entries yet.</p>
                ) : (
                  <ul className="list-unstyled space-y-2">
                    {detail.history.map((entry) => (
                      <li key={entry.id} className="border-bottom pb-2">
                        <div className="d-flex flex-wrap justify-content-between gap-2">
                          <strong>
                            {entry.fromStatus
                              ? `${statusLabel(entry.fromStatus)} → ${statusLabel(entry.toStatus)}`
                              : statusLabel(entry.toStatus)}
                          </strong>
                          <span className="small text-secondary">
                            {formatDate(entry.createdAt)}
                          </span>
                        </div>
                        {entry.note ? <div className="small">{entry.note}</div> : null}
                        {entry.changedBy ? (
                          <div className="small text-secondary">By {entry.changedBy}</div>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {loading ? (
        <p className="text-secondary">Loading projects…</p>
      ) : filtered.length === 0 ? (
        <div className="card">
          <div className="card-body text-secondary">
            No projects match this view. Projects are created automatically when a paid order is
            confirmed.
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="table-responsive">
            <table className="table table-vcenter card-table">
              <thead>
                <tr>
                  <th>Project</th>
                  <th>Customer</th>
                  <th>Order</th>
                  <th>Status</th>
                  <th>Manager</th>
                  <th>Start</th>
                  <th>Est. end</th>
                  <th>Updated</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {filtered.map((project) => (
                  <tr key={project.id}>
                    <td>
                      <div className="font-monospace">{project.projectCode}</div>
                      <div className="small text-secondary">{project.title}</div>
                    </td>
                    <td>
                      {project.customerName ?? "—"}
                      <div className="small text-secondary">{project.customerPhone ?? ""}</div>
                    </td>
                    <td className="font-monospace">{project.orderReference ?? "—"}</td>
                    <td>
                      <span className="badge bg-blue-lt">{statusLabel(project.status)}</span>
                    </td>
                    <td>{project.assignedManagerEmail ?? "—"}</td>
                    <td>{project.startDate ?? "—"}</td>
                    <td>{project.estimatedEndDate ?? "—"}</td>
                    <td>{new Date(project.updatedAt).toLocaleDateString()}</td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-sm btn-secondary"
                        onClick={() => openProject(project.id)}
                      >
                        Open
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
