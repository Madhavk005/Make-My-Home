import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { listProjectsAdmin } from "@/lib/admin/projects";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "projects:read", { bucket: "admin-projects" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listProjectsAdmin({
      search: normalizeSearch(url.searchParams.get("search")),
      status: normalizeSearch(url.searchParams.get("status"), 30),
      pagination: parsePagination({
        page: url.searchParams.get("page"),
        pageSize: url.searchParams.get("pageSize"),
      }),
    });
    return NextResponse.json(result);
  } catch (error) {
    return adminJsonError(error);
  }
}
