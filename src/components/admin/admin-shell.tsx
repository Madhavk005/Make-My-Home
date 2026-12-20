"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AdminSidebar } from "./admin-sidebar";
import { AdminHeader } from "./admin-header";
import { AdminLiveRefresh } from "./admin-live-refresh";

export function AdminShell({
  children,
  user,
  permissions,
  isSuperAdmin,
  roleLabel,
  currentYear,
}: {
  children: ReactNode;
  user: { name?: string | null; email?: string | null };
  permissions: string[];
  isSuperAdmin: boolean;
  roleLabel: string;
  currentYear: number;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        const stored = window.localStorage.getItem("mmh-admin-sidebar-collapsed");
        if (stored === "1") setCollapsed(true);
      } catch {
        /* ignore */
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  function toggle() {
    if (window.matchMedia("(max-width: 991.98px)").matches) {
      setMobileOpen((value) => !value);
      return;
    }
    setCollapsed((value) => {
      const next = !value;
      try {
        window.localStorage.setItem("mmh-admin-sidebar-collapsed", next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }

  return (
    <div className={`admin-shell${collapsed ? " sidebar-collapsed" : ""}`}>
      <AdminLiveRefresh />
      <AdminSidebar
        permissions={permissions}
        isSuperAdmin={isSuperAdmin}
        collapsed={collapsed}
        mobileOpen={mobileOpen}
        currentYear={currentYear}
        onNavigate={() => setMobileOpen(false)}
      />
      <div className="admin-main">
        <AdminHeader
          userName={user.name ?? ""}
          userEmail={user.email ?? ""}
          roleLabel={roleLabel}
          canSearch={(isSuperAdmin || permissions.includes("dashboard:view")) && permissions.length > 0}
          onToggleSidebar={toggle}
        />
        <main className="admin-page-body">{children}</main>
      </div>
    </div>
  );
}
