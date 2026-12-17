import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { normalizeSearch, parseDateOnly, parsePagination } from "@/lib/admin/core";
import { listAuditLogs } from "@/lib/admin/audit";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "audit:view", { bucket: "admin-audit" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listAuditLogs({
      search: normalizeSearch(url.searchParams.get("search")),
      action: normalizeSearch(url.searchParams.get("action"), 100),
      entityType: normalizeSearch(url.searchParams.get("entityType"), 60),
      from: parseDateOnly(url.searchParams.get("from")),
      to: parseDateOnly(url.searchParams.get("to")),
      ...parsePagination({
        page: url.searchParams.get("page"),
        pageSize: url.searchParams.get("pageSize"),
      }),
    });
    return NextResponse.json(result);
  } catch (error) {
    return adminJsonError(error);
  }
}
