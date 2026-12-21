"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Pagination, Tabs, formatDate } from "./ui";
import { SummaryCard } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type EmployeeRow = {
  id: string;
  employeeCode: string;
  userId: string | null;
  name: string;
  email: string | null;
  phone: string | null;
  departmentId: string | null;
  departmentName: string | null;
  designation: string | null;
  status: string;
  joinedAt: string | null;
  notes: string | null;
  projectCount: number;
  userRoles: string[];
};

type DepartmentRow = {
  id: string;
  name: string;
  description: string | null;
  employeeCount: number;
  createdAt: string;
};

const STATUSES = ["active", "on_leave", "inactive"];
const PAGE_SIZE = 20;
const emptyEmployee = { employeeCode: "", name: "", email: "", phone: "", departmentId: "", designation: "", status: "active", joinedAt: "", notes: "" };
const emptyDepartment = { name: "", description: "" };

export function EmployeesManager({ canWrite }: { canWrite: boolean }) {
  const [tab, setTab] = useState("employees");
  const [items, setItems] = useState<EmployeeRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [empModal, setEmpModal] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [empForm, setEmpForm] = useState(emptyEmployee);
  const [deptModal, setDeptModal] = useState(false);
  const [editingDeptId, setEditingDeptId] = useState<string | null>(null);
  const [deptForm, setDeptForm] = useState(emptyDepartment);
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState("");

  const load = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
      setError("");
    }
    try {
      const params = new URLSearchParams({ page: String(page), pageSize: String(PAGE_SIZE) });
      if (search.trim()) params.set("search", search.trim());
      if (status) params.set("status", status);
      const [empRes, deptRes] = await Promise.all([
        fetch(`/api/admin/employees?${params.toString()}`, { cache: "no-store" }),
        fetch("/api/admin/departments", { cache: "no-store" }),
      ]);
      const empData = (await empRes.json().catch(() => ({}))) as { items?: EmployeeRow[]; total?: number; error?: string };
      if (!empRes.ok) throw new Error(empData.error || "Could not load employees.");
      setItems(empData.items ?? []);
      setTotal(empData.total ?? 0);
      if (deptRes.ok) {
        const deptData = (await deptRes.json().catch(() => ({}))) as { items?: DepartmentRow[] };
        setDepartments(deptData.items ?? []);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load employees.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, status]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  function openEmployee(employee?: EmployeeRow) {
    if (employee) {
      setEditingId(employee.id);
      setEmpForm({
        employeeCode: employee.employeeCode,
        name: employee.name,
        email: employee.email ?? "",
        phone: employee.phone ?? "",
        departmentId: employee.departmentId ?? "",
        designation: employee.designation ?? "",
        status: employee.status,
        joinedAt: employee.joinedAt ? employee.joinedAt.slice(0, 10) : "",
        notes: employee.notes ?? "",
      });
    } else {
      setEditingId(null);
      setEmpForm(emptyEmployee);
    }
    setModalError("");
    setEmpModal(true);
  }

  async function saveEmployee(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(editingId ? `/api/admin/employees/${editingId}` : "/api/admin/employees", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...empForm, departmentId: empForm.departmentId || null, joinedAt: empForm.joinedAt || null }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not save employee.");
      setEmpModal(false);
      setNotice(editingId ? "Employee updated." : "Employee added.");
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not save employee.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteEmployee(id: string) {
    if (!window.confirm("Remove this employee?")) return;
    try {
      const response = await fetch(`/api/admin/employees/${id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not delete employee.");
      setNotice("Employee removed.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete employee.");
    }
  }

  function openDepartment(dept?: DepartmentRow) {
    if (dept) {
      setEditingDeptId(dept.id);
      setDeptForm({ name: dept.name, description: dept.description ?? "" });
    } else {
      setEditingDeptId(null);
      setDeptForm(emptyDepartment);
    }
    setModalError("");
    setDeptModal(true);
  }

  async function saveDepartment(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(editingDeptId ? `/api/admin/departments/${editingDeptId}` : "/api/admin/departments", {
        method: editingDeptId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(deptForm),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not save department.");
      setDeptModal(false);
      setNotice(editingDeptId ? "Department updated." : "Department created.");
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not save department.");
    } finally {
      setSaving(false);
    }
  }

  async function deleteDepartment(id: string) {
    if (!window.confirm("Delete this department?")) return;
    try {
      const response = await fetch(`/api/admin/departments/${id}`, { method: "DELETE" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not delete department.");
      setNotice("Department deleted.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete department.");
    }
  }

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "employees", label: "Employees" },
          { key: "departments", label: `Departments (${departments.length})` },
        ]}
      />

      {tab === "employees" ? (
        <>
          <div className="admin-toolbar">
            <input className="form-control" placeholder="Search name, code, email..." value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            <select className="form-select" value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} aria-label="Filter by status">
              <option value="">All statuses</option>
              {STATUSES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
            </select>
            {canWrite ? (
              <button type="button" className="btn btn-primary ms-auto" onClick={() => openEmployee()}>Add employee</button>
            ) : null}
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>Employee</th>
                    <th>Department</th>
                    <th>Designation</th>
                    <th>Contact</th>
                    <th>Status</th>
                    <th>Projects</th>
                    <th>Joined</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {loading ? <EmptyRow colSpan={8} label="Loading employees…" /> : items.length === 0 ? (
                    <EmptyRow colSpan={8} label="No employees found." />
                  ) : items.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <div className="fw-semibold">{row.name}</div>
                        <div className="small text-secondary font-monospace">{row.employeeCode}</div>
                      </td>
                      <td>{row.departmentName ?? "—"}</td>
                      <td>{row.designation ?? "—"}</td>
                      <td className="small">
                        <div>{row.email ?? "—"}</div>
                        <div className="text-secondary">{row.phone ?? "—"}</div>
                      </td>
                      <td><span className={`badge ${row.status === "active" ? "bg-green-lt" : row.status === "on_leave" ? "bg-yellow-lt" : "bg-secondary-lt"}`}>{row.status.replace(/_/g, " ")}</span></td>
                      <td>{row.projectCount}</td>
                      <td className="small text-secondary">{row.joinedAt ? formatDate(row.joinedAt) : "—"}</td>
                      <td className="text-end">
                        {canWrite ? (
                          <div className="d-flex justify-content-end gap-1">
                            <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openEmployee(row)}>Edit</button>
                            <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteEmployee(row.id)}>Delete</button>
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={total} onPage={setPage} />
        </>
      ) : (
        <>
          <div className="admin-toolbar">
            {canWrite ? (
              <button type="button" className="btn btn-primary" onClick={() => openDepartment()}>Add department</button>
            ) : null}
          </div>
          <div className="row row-cards">
            <div className="col-6 col-md-3"><SummaryCard label="Departments" value={departments.length} tone="blue" /></div>
            <div className="col-6 col-md-3"><SummaryCard label="Employees" value={departments.reduce((sum, d) => sum + d.employeeCount, 0)} tone="green" /></div>
            {departments.map((dept) => (
              <div key={dept.id} className="col-md-6 col-xl-4">
                <div className="card h-100">
                  <div className="card-body">
                    <div className="d-flex justify-content-between align-items-start gap-2">
                      <div>
                        <h3 className="mb-1">{dept.name}</h3>
                        <span className="badge bg-blue-lt">{dept.employeeCount} employee{dept.employeeCount === 1 ? "" : "s"}</span>
                      </div>
                      {canWrite ? (
                        <div className="d-flex gap-1">
                          <button type="button" className="btn btn-sm btn-outline-secondary" onClick={() => openDepartment(dept)}>Edit</button>
                          <button type="button" className="btn btn-sm btn-outline-danger" onClick={() => deleteDepartment(dept.id)}>Delete</button>
                        </div>
                      ) : null}
                    </div>
                    {dept.description ? <p className="text-secondary small mt-2 mb-0">{dept.description}</p> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      <Modal
        open={empModal}
        onClose={() => setEmpModal(false)}
        title={editingId ? "Edit employee" : "Add employee"}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setEmpModal(false)}>Cancel</button>
            <button type="submit" form="employee-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save employee"}</button>
          </>
        }
      >
        <form id="employee-form" onSubmit={saveEmployee} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-md-6">
            <label className="form-label" htmlFor="emp-name">Name</label>
            <input id="emp-name" className="form-control" required value={empForm.name}
              onChange={(e) => setEmpForm({ ...empForm, name: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="emp-code">Employee code (optional)</label>
            <input id="emp-code" className="form-control" value={empForm.employeeCode}
              onChange={(e) => setEmpForm({ ...empForm, employeeCode: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="emp-email">Email</label>
            <input id="emp-email" type="email" className="form-control" value={empForm.email}
              onChange={(e) => setEmpForm({ ...empForm, email: e.target.value })} />
          </div>
          <div className="col-md-6">
            <label className="form-label" htmlFor="emp-phone">Phone</label>
            <input id="emp-phone" className="form-control" value={empForm.phone}
              onChange={(e) => setEmpForm({ ...empForm, phone: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="emp-dept">Department</label>
            <select id="emp-dept" className="form-select" value={empForm.departmentId}
              onChange={(e) => setEmpForm({ ...empForm, departmentId: e.target.value })}>
              <option value="">Not assigned</option>
              {departments.map((dept) => <option key={dept.id} value={dept.id}>{dept.name}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="emp-designation">Designation</label>
            <input id="emp-designation" className="form-control" value={empForm.designation}
              onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })} />
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="emp-status">Status</label>
            <select id="emp-status" className="form-select" value={empForm.status}
              onChange={(e) => setEmpForm({ ...empForm, status: e.target.value })}>
              {STATUSES.map((value) => <option key={value} value={value}>{value.replace(/_/g, " ")}</option>)}
            </select>
          </div>
          <div className="col-md-4">
            <label className="form-label" htmlFor="emp-joined">Joined on</label>
            <input id="emp-joined" type="date" className="form-control" value={empForm.joinedAt}
              onChange={(e) => setEmpForm({ ...empForm, joinedAt: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="emp-notes">Notes</label>
            <textarea id="emp-notes" className="form-control" rows={2} value={empForm.notes}
              onChange={(e) => setEmpForm({ ...empForm, notes: e.target.value })} />
          </div>
        </form>
      </Modal>

      <Modal
        open={deptModal}
        onClose={() => setDeptModal(false)}
        title={editingDeptId ? "Edit department" : "Add department"}
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setDeptModal(false)}>Cancel</button>
            <button type="submit" form="department-form" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save department"}</button>
          </>
        }
      >
        <form id="department-form" onSubmit={saveDepartment} className="row g-3">
          <ErrorAlert message={modalError} />
          <div className="col-12">
            <label className="form-label" htmlFor="dept-name">Name</label>
            <input id="dept-name" className="form-control" required value={deptForm.name}
              onChange={(e) => setDeptForm({ ...deptForm, name: e.target.value })} />
          </div>
          <div className="col-12">
            <label className="form-label" htmlFor="dept-desc">Description</label>
            <textarea id="dept-desc" className="form-control" rows={3} value={deptForm.description}
              onChange={(e) => setDeptForm({ ...deptForm, description: e.target.value })} />
          </div>
        </form>
      </Modal>
    </>
  );
}
