"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  IconLayoutDashboard,
  IconUsers,
  IconInbox,
  IconFileText,
  IconShoppingCart,
  IconBriefcase,
  IconTruck,
  IconLifebuoy,
  IconCreditCard,
  IconReceipt,
  IconChartBar,
  IconUserCheck,
  IconSpeakerphone,
  IconTool,
  IconFolders,
  IconBrowser,
  IconSettings,
  IconShieldLock,
  IconHistory,
  IconBuildingBank,
  IconArrowsExchange,
  IconReportMoney,
} from "@tabler/icons-react";

type NavItem = {
  label: string;
  href: string;
  icon: typeof IconLayoutDashboard;
  permission: string;
  exact?: boolean;
  newTab?: boolean;
};

type NavGroup = { label: string; items: NavItem[] };

const NAVIGATION: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { label: "Dashboard", href: "/admin", icon: IconLayoutDashboard, permission: "dashboard:view", exact: true },
    ],
  },
  {
    label: "CRM & Sales",
    items: [
      { label: "Customers", href: "/admin/customers", icon: IconUsers, permission: "customers:read" },
      { label: "Enquiries & CRM", href: "/admin/enquiries", icon: IconInbox, permission: "enquiries:read" },
      { label: "Quotations", href: "/admin/quotations", icon: IconFileText, permission: "quotations:read" },
    ],
  },
  {
    label: "Operations",
    items: [
      { label: "Orders", href: "/admin/orders", icon: IconShoppingCart, permission: "orders:read" },
      { label: "Projects", href: "/admin/projects", icon: IconBriefcase, permission: "projects:read" },
      { label: "Procurement", href: "/admin/procurement", icon: IconTruck, permission: "procurement:read" },
      { label: "Support", href: "/admin/support", icon: IconLifebuoy, permission: "support:read" },
    ],
  },
  {
    label: "Finance",
    items: [
      { label: "Financial Overview", href: "/admin/finance/overview", icon: IconReportMoney, permission: "settlements:view" },
      { label: "Bank Accounts", href: "/admin/finance/bank-accounts", icon: IconBuildingBank, permission: "bank_accounts:view" },
      { label: "Settlements", href: "/admin/finance/settlements", icon: IconArrowsExchange, permission: "settlements:view" },
      { label: "Payments", href: "/admin/payments", icon: IconCreditCard, permission: "payments:read" },
      { label: "Finance & Invoices", href: "/admin/finance", icon: IconReceipt, permission: "payments:read", exact: true },
      { label: "Reports", href: "/admin/reports", icon: IconChartBar, permission: "reports:view" },
    ],
  },
  {
    label: "Company",
    items: [
      { label: "Employees", href: "/admin/employees", icon: IconUserCheck, permission: "employees:read" },
      { label: "Marketing", href: "/admin/marketing", icon: IconSpeakerphone, permission: "marketing:read" },
      { label: "Services", href: "/admin/services", icon: IconTool, permission: "services:read" },
      { label: "Categories", href: "/admin/categories", icon: IconFolders, permission: "categories:write" },
      { label: "Sanity Studio", href: "/studio", icon: IconBrowser, permission: "cms:read", newTab: true },
    ],
  },
  {
    label: "Administration",
    items: [
      { label: "Settings", href: "/admin/settings", icon: IconSettings, permission: "settings:manage" },
      { label: "Users & Roles", href: "/admin/users", icon: IconShieldLock, permission: "users:manage" },
      { label: "Audit Logs", href: "/admin/audit", icon: IconHistory, permission: "audit:view" },
    ],
  },
];

export function AdminSidebar({
  permissions,
  isSuperAdmin,
  collapsed,
  mobileOpen,
  currentYear,
  onNavigate,
}: {
  permissions: string[];
  isSuperAdmin: boolean;
  collapsed: boolean;
  mobileOpen: boolean;
  currentYear: number;
  onNavigate: () => void;
}) {
  const pathname = usePathname();
  const allowed = new Set(permissions);
  const can = (permission: string) => isSuperAdmin || allowed.has(permission);

  return (
    <>
      {mobileOpen ? (
        <button
          type="button"
          className="admin-mobile-overlay"
          aria-label="Close navigation"
          onClick={onNavigate}
        />
      ) : null}
      <aside
        className={`admin-sidebar${collapsed ? " collapsed" : ""}${mobileOpen ? " mobile-open" : ""}`}
        aria-label="Admin navigation"
      >
        <div className="admin-sidebar-brand">
          <span className="brand-mark">MMH</span>
          <span className="brand-text">
            <strong>Make My Home</strong>
            <span>Admin OS</span>
          </span>
        </div>
        <nav className="admin-sidebar-nav">
          {NAVIGATION.map((group) => {
            const visible = group.items.filter((item) => can(item.permission));
            if (visible.length === 0) return null;
            return (
              <div key={group.label}>
                <div className="nav-section-label">{group.label}</div>
                <ul className="navbar-nav">
                  {visible.map(({ label, href, icon: Icon, exact, newTab }) => {
                    const active = exact
                      ? pathname === href
                      : pathname === href || pathname.startsWith(`${href}/`);
                    const className = `nav-link${active ? " active" : ""}`;
                    return (
                      <li key={href} className="nav-item">
                        {newTab ? (
                          <a
                            href={href}
                            className={className}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={onNavigate}
                          >
                            <span className="nav-link-icon"><Icon size={18} stroke={1.8} /></span>
                            <span className="nav-link-title">{label}</span>
                          </a>
                        ) : (
                          <Link href={href} className={className} onClick={onNavigate}>
                            <span className="nav-link-icon"><Icon size={18} stroke={1.8} /></span>
                            <span className="nav-link-title">{label}</span>
                          </Link>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </nav>
        <div className="admin-sidebar-footer">
          <span>© {currentYear} MMH</span>
        </div>
      </aside>
    </>
  );
}
