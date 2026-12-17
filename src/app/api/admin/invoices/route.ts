import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { listInvoicesAdmin } from "@/lib/admin/finance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "payments:read", { bucket: "admin-finance" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    return NextResponse.json(
      await listInvoicesAdmin({
        search: normalizeSearch(url.searchParams.get("search")),
        docType: normalizeSearch(url.searchParams.get("docType"), 20),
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
