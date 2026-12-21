import "@tabler/core/dist/css/tabler.min.css";
import "./admin.css";
import type { ReactNode } from "react";

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <div className="admin-root">{children}</div>;
}