import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { listQuotationsAdmin } from "@/lib/admin/finance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "quotations:read", { bucket: "admin-quotations" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    return NextResponse.json(
      await listQuotationsAdmin({
        search: normalizeSearch(url.searchParams.get("search")),
        status: normalizeSearch(url.searchParams.get("status"), 20),
        pagination: parsePagination({
          page: url.searchParams.get("page"),
          pageSize: url.searchParams.get("pageSize"),
        }),
      }),
    );
  } catch (error) {
    return adminJsonError(error);
  }
}
