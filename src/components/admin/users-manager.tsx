"use client";

import { useCallback, useEffect, useState } from "react";
import { EmptyRow, ErrorAlert, Modal, NoticeAlert, Pagination, Tabs, formatDate } from "./ui";
import { useLiveRefresh } from "./live-refresh";

type UserRow = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  createdAt: string;
  roles: Array<{ key: string; name: string }>;
  isInternal: boolean;
  isBlocked: boolean;
};

type RoleRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  userCount: number;
  permissions: string[];
};

const PAGE_SIZE = 20;

export function UsersManager({ isSuperAdmin }: { isSuperAdmin: boolean }) {
  const [tab, setTab] = useState("users");
  const [users, setUsers] = useState<UserRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [roles, setRoles] = useState<RoleRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [editingRole, setEditingRole] = useState<RoleRow | null>(null);
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>([]);
  const [allPermissions, setAllPermissions] = useState<string[]>([]);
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
      if (roleFilter) params.set("role", roleFilter);
      const [usersRes, rolesRes] = await Promise.all([
        fetch(`/api/admin/users?${params.toString()}`, { cache: "no-store" }),
        fetch("/api/admin/roles", { cache: "no-store" }),
      ]);
      const usersData = (await usersRes.json().catch(() => ({}))) as { items?: UserRow[]; total?: number; roles?: RoleRow[]; error?: string };
      if (!usersRes.ok) throw new Error(usersData.error || "Could not load users.");
      setUsers(usersData.items ?? []);
      setTotal(usersData.total ?? 0);
      if (rolesRes.ok) {
        const rolesData = (await rolesRes.json().catch(() => ({}))) as { roles?: RoleRow[]; permissions?: Array<{ key: string; module: string }>; error?: string };
        if (rolesData.roles) setRoles(rolesData.roles);
        if (rolesData.permissions) setAllPermissions(rolesData.permissions.map((p) => p.key));
      } else if (usersData.roles) {
        setRoles(usersData.roles);
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load users.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, [page, search, roleFilter]);

  useEffect(() => {
    const timer = window.setTimeout(load, 220);
    return () => window.clearTimeout(timer);
  }, [load]);

  useLiveRefresh(() => load(true));

  async function assignRole(userId: string, roleKey: string) {
    if (!roleKey) return;
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/admin/users/${userId}/roles`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleKey }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not assign role.");
      setNotice("Role assigned.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not assign role.");
    }
  }

  async function removeRole(userId: string, roleKey: string) {
    if (!window.confirm(`Remove the ${roleKey} role from this user?`)) return;
    setError("");
    try {
      const response = await fetch(`/api/admin/users/${userId}/roles`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roleKey }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not remove role.");
      setNotice("Role removed.");
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not remove role.");
    }
  }

  function openRoleEditor(role: RoleRow) {
    setEditingRole(role);
    setSelectedPermissions(role.permissions);
    setModalError("");
  }

  async function saveRole(event: React.FormEvent) {
    event.preventDefault();
    if (!editingRole) return;
    setSaving(true);
    setModalError("");
    try {
      const response = await fetch(`/api/admin/roles/${editingRole.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permissions: selectedPermissions }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "Could not update role.");
      setEditingRole(null);
      setNotice(`Permissions updated for ${editingRole.name}.`);
      await load();
    } catch (caught) {
      setModalError(caught instanceof Error ? caught.message : "Could not update role.");
    } finally {
      setSaving(false);
    }
  }

  const permissionGroups = allPermissions.reduce<Record<string, string[]>>((acc, key) => {
    const moduleName = key.split(":")[0];
    (acc[moduleName] ||= []).push(key);
    return acc;
  }, {});

  return (
    <>
      <ErrorAlert message={error} />
      <NoticeAlert message={notice} />
      <Tabs
        active={tab}
        onChange={setTab}
        tabs={[
          { key: "users", label: "Users" },
          { key: "roles", label: `Roles & permissions (${roles.length})` },
        ]}
      />

      {tab === "users" ? (
        <>
          <div className="admin-toolbar">
            <input className="form-control" placeholder="Search name or email..." value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
            <select className="form-select" value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }} aria-label="Filter by role">
              <option value="">All roles</option>
              {roles.map((role) => <option key={role.key} value={role.key}>{role.name}</option>)}
            </select>
          </div>
          <div className="card">
            <div className="table-responsive">
              <table className="table table-vcenter card-table">
                <thead>
                  <tr>
                    <th>User</th>
                    <th>Status</th>
                    <th>Roles</th>
                    <th>Joined</th>
                    <th>Assign role</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? <EmptyRow colSpan={5} label="Loading users…" /> : users.length === 0 ? (
                    <EmptyRow colSpan={5} label="No users found." />
                  ) : users.map((user) => (
                    <tr key={user.id}>
                      <td>
                        <div className="fw-semibold">{user.name}</div>
                        <div className="small text-secondary">{user.email}</div>
                      </td>
                      <td>
                        {user.emailVerified ? <span className="badge bg-green-lt">Verified</span> : <span className="badge bg-yellow-lt">Unverified</span>}{" "}
                        {user.isInternal ? <span className="badge bg-blue-lt">Admin OS</span> : <span className="badge bg-secondary-lt">Customer</span>}
                        {user.isBlocked ? <span className="badge bg-red-lt ms-1">Blocked</span> : null}
                      </td>
                      <td>
                        <div className="d-flex flex-wrap gap-1">
                          {user.roles.length === 0 ? <span className="text-secondary small">No roles</span> : user.roles.map((role) => (
                            <span key={role.key} className="badge bg-azure-lt">
                              {role.name}
                              <button type="button" className="btn-close btn-close-white ms-1" style={{ fontSize: "0.45rem" }}
                                aria-label={`Remove ${role.key} role`} onClick={() => removeRole(user.id, role.key)} />
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="small text-secondary">{formatDate(user.createdAt)}</td>
                      <td>
                        <select className="form-select form-select-sm" defaultValue="" aria-label="Assign role"
                          onChange={(e) => { const value = e.target.value; e.target.value = ""; assignRole(user.id, value); }}>
                          <option value="">Add role…</option>
                          {roles.filter((role) => !user.roles.some((r) => r.key === role.key)).map((role) => (
                            <option key={role.key} value={role.key}>{role.name}</option>
                          ))}
                        </select>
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
        <div className="row row-cards">
          {roles.map((role) => (
            <div key={role.id} className="col-lg-6">
              <div className="card h-100">
                <div className="card-header">
                  <div>
                    <h3 className="card-title mb-0">{role.name}</h3>
                    <div className="small text-secondary font-monospace">{role.key}</div>
                  </div>
                  <span className="badge bg-blue-lt ms-auto">{role.userCount} user{role.userCount === 1 ? "" : "s"}</span>
                </div>
                <div className="card-body">
                  {role.description ? <p className="text-secondary small">{role.description}</p> : null}
                  <div className="d-flex flex-wrap gap-1 mb-3">
                    {role.permissions.length === 0 ? <span className="text-secondary small">No permissions</span> : role.permissions.map((perm) => (
                      <span key={perm} className="badge bg-secondary-lt">{perm}</span>
                    ))}
                  </div>
                  {isSuperAdmin ? (
                    <button type="button" className="btn btn-sm btn-outline-primary" onClick={() => openRoleEditor(role)}>
                      Edit permissions
                    </button>
                  ) : (
                    <span className="small text-secondary">Only a super admin can edit role permissions.</span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={Boolean(editingRole)}
        onClose={() => setEditingRole(null)}
        title={editingRole ? `Permissions · ${editingRole.name}` : "Edit permissions"}
        size="lg"
        footer={
          <>
            <button type="button" className="btn btn-outline-secondary" onClick={() => setEditingRole(null)}>Cancel</button>
            <button type="submit" form="role-permissions-form" className="btn btn-primary" disabled={saving}>
              {saving ? "Saving…" : "Save permissions"}
            </button>
          </>
        }
      >
        <form id="role-permissions-form" onSubmit={saveRole}>
          <ErrorAlert message={modalError} />
          <div className="d-flex flex-column gap-3">
            {Object.entries(permissionGroups).map(([moduleName, perms]) => (
              <div key={moduleName}>
                <div className="fw-semibold small text-uppercase text-secondary mb-1">{moduleName}</div>
                <div className="row g-1">
                  {perms.map((perm) => (
                    <div key={perm} className="col-md-6">
                      <label className="form-check">
                        <input type="checkbox" className="form-check-input"
                          checked={selectedPermissions.includes(perm)}
                          onChange={(e) => {
                            setSelectedPermissions((current) =>
                              e.target.checked ? [...current, perm] : current.filter((p) => p !== perm),
                            );
                          }} />
                        <span className="form-check-label small">{perm}</span>
                      </label>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </form>
      </Modal>
    </>
  );
}
