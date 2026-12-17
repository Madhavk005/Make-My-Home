"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { signOut } from "@/lib/auth-client";

type SearchResult = {
  type: string;
  id: string;
  label: string;
  sublabel: string | null;
  href: string;
};

type Alert = {
  id: string;
  title: string;
  detail: string;
  href: string;
  severity: "info" | "warning" | "danger";
};

type SearchResponse = { results?: SearchResult[]; error?: string };
type AlertResponse = { alerts?: Alert[]; error?: string };

function humanize(segment: string): string {
  if (/^[0-9a-f-]{36}$/i.test(segment)) return "Details";
  return segment
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function AdminHeader({
  userName,
  userEmail,
  roleLabel,
  canSearch,
  onToggleSidebar,
}: {
  userName: string;
  userEmail: string;
  roleLabel: string;
  canSearch: boolean;
  onToggleSidebar: () => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<SearchResult[]>([]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");
  const searchRef = useRef<HTMLDivElement>(null);
  const alertsRef = useRef<HTMLDivElement>(null);
  const profileRef = useRef<HTMLDivElement>(null);

  const segments = pathname.split("/").filter(Boolean);
  const crumbs = segments.map((segment, index) => ({
    label: humanize(segment),
    href: `/${segments.slice(0, index + 1).join("/")}`,
  }));

  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as Node;
      if (searchRef.current && !searchRef.current.contains(target)) setSearchOpen(false);
      if (alertsRef.current && !alertsRef.current.contains(target)) setAlertsOpen(false);
      if (profileRef.current && !profileRef.current.contains(target)) setProfileOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  useEffect(() => {
    if (!canSearch) return;
    const trimmed = query.trim();
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      if (trimmed.length < 2) {
        setResults([]);
        setSearching(false);
        return;
      }
      setSearching(true);
      try {
        const response = await fetch(`/api/admin/search?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
          cache: "no-store",
        });
        const data = (await response.json().catch(() => ({}))) as SearchResponse;
        if (response.ok) setResults(data.results ?? []);
      } catch {
        /* aborted or offline */
      } finally {
        setSearching(false);
      }
    }, trimmed.length < 2 ? 0 : 220);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, canSearch]);

  useEffect(() => {
    if (!alertsOpen || alerts.length > 0) return;
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch("/api/admin/notifications", { cache: "no-store" });
        const data = (await response.json().catch(() => ({}))) as AlertResponse;
        if (!cancelled && response.ok) setAlerts(data.alerts ?? []);
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [alertsOpen, alerts.length]);

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const result = await signOut();
      if (result.error) {
        setSignOutError(result.error.message || "Could not sign out. Please try again.");
        return;
      }
      router.replace("/admin/login");
      router.refresh();
    } catch {
      setSignOutError("Could not sign out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  const initials = (userName || userEmail || "A")
    .split(/\s+/)
    .map((part) => part[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();

  return (
    <header className="admin-topbar">
      <button
        type="button"
        className="admin-topbar-toggle"
        onClick={onToggleSidebar}
        aria-label="Toggle sidebar"
      >
        <span aria-hidden="true">☰</span>
      </button>

      <div className="d-none d-md-block me-2">
        <div className="admin-breadcrumbs">
          <Link href="/admin">Admin</Link>
          {crumbs.slice(1).map((crumb) => (
            <span key={crumb.href} className="d-inline-flex align-items-center gap-1">
              <span aria-hidden="true">/</span>
              <Link href={crumb.href}>{crumb.label}</Link>
            </span>
          ))}
        </div>
      </div>

      {canSearch ? (
        <div className="admin-search" ref={searchRef}>
          <span className="search-icon" aria-hidden="true">⌕</span>
          <input
            type="search"
            className="form-control"
            placeholder="Search customers, enquiries, orders, projects..."
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSearchOpen(true);
            }}
            onFocus={() => setSearchOpen(true)}
            aria-label="Global search"
          />
          {searchOpen && query.trim().length >= 2 ? (
            <div className="admin-search-results">
              {searching ? (
                <div className="p-3 text-secondary small">Searching…</div>
              ) : results.length === 0 ? (
                <div className="p-3 text-secondary small">No matching records.</div>
              ) : (
                results.map((result) => (
                  <Link
                    key={`${result.type}-${result.id}`}
                    href={result.href}
                    className="admin-search-result"
                    onClick={() => setSearchOpen(false)}
                  >
                    <span className="badge bg-blue-lt">{result.type}</span>
                    <span className="flex-fill min-w-0">
                      <span className="d-block fw-semibold text-truncate">{result.label}</span>
                      {result.sublabel ? (
                        <span className="d-block text-secondary small text-truncate">
                          {result.sublabel}
                        </span>
                      ) : null}
                    </span>
                  </Link>
                ))
              )}
            </div>
          ) : null}
        </div>
      ) : <div className="flex-fill" />}

      <div className="admin-topbar-actions">
        <div className="position-relative" ref={alertsRef}>
          <button
            type="button"
            className="admin-icon-btn"
            aria-label="Notifications"
            onClick={() => setAlertsOpen((value) => !value)}
          >
            <span aria-hidden="true">🔔</span>
          </button>
          {alertsOpen ? (
            <div className="admin-popover">
              <div className="px-3 py-2 border-bottom fw-semibold small">Notifications</div>
              {alerts.length === 0 ? (
                <div className="p-3 text-secondary small">You&apos;re all caught up.</div>
              ) : (
                <div>
                  {alerts.map((alert) => (
                    <Link
                      key={alert.id}
                      href={alert.href}
                      className="d-block px-3 py-2 border-bottom text-decoration-none text-body"
                      onClick={() => setAlertsOpen(false)}
                    >
                      <div className="d-flex align-items-start gap-2">
                        <span
                          className={`badge ${
                            alert.severity === "danger"
                              ? "bg-red-lt"
                              : alert.severity === "warning"
                                ? "bg-yellow-lt"
                                : "bg-blue-lt"
                          }`}
                        >
                          !
                        </span>
                        <span>
                          <span className="d-block fw-semibold small">{alert.title}</span>
                          <span className="d-block text-secondary small">{alert.detail}</span>
                        </span>
                      </div>
                    </Link>
                  ))}
                </div>
              )}
            </div>
          ) : null}
        </div>

        <div className="position-relative" ref={profileRef}>
          <button
            type="button"
            className="admin-profile-btn"
            onClick={() => setProfileOpen((value) => !value)}
            aria-label="Profile menu"
          >
            <span className="admin-avatar">{initials}</span>
            <span className="profile-meta text-start">
              <span className="d-block small fw-semibold lh-1">{userName || "Admin"}</span>
              <span className="d-block text-secondary" style={{ fontSize: "0.68rem" }}>{roleLabel}</span>
            </span>
          </button>
          {profileOpen ? (
            <div className="admin-popover" style={{ width: 260 }}>
              <div className="px-3 py-2 border-bottom">
                <div className="fw-semibold small">{userName || "Admin"}</div>
                <div className="text-secondary small text-truncate">{userEmail}</div>
                <div className="text-secondary small">{roleLabel}</div>
              </div>
              <div className="p-2">
                <Link href="/admin/settings" className="dropdown-item rounded" onClick={() => setProfileOpen(false)}>
                  Settings
                </Link>
                <button
                  type="button"
                  onClick={handleSignOut}
                  disabled={signingOut}
                  className="dropdown-item rounded text-danger"
                >
                  {signingOut ? "Signing out…" : "Sign out"}
                </button>
                {signOutError ? (
                  <p role="alert" className="text-danger small mb-0 px-2">{signOutError}</p>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
