import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { createVendorQuotation, listVendorQuotations } from "@/lib/admin/procurement";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "procurement:read", { bucket: "admin-procurement" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listVendorQuotations({
      search: normalizeSearch(url.searchParams.get("search")),
      status: normalizeSearch(url.searchParams.get("status"), 20),
      vendorId: url.searchParams.get("vendorId"),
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

export async function POST(request: Request) {
  const guard = await adminApiGuard(request, "procurement:write", { bucket: "admin-procurement" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    return NextResponse.json(await createVendorQuotation(body, actorEmail(guard.context)), {
      status: 201,
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
