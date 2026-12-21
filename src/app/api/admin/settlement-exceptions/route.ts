import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { parsePagination } from "@/lib/admin/core";
import { listSettlementExceptions } from "@/lib/admin/reconciliation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listSettlementExceptions({
      status: url.searchParams.get("status"),
      type: url.searchParams.get("type"),
      severity: url.searchParams.get("severity"),
      search: url.searchParams.get("search"),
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
