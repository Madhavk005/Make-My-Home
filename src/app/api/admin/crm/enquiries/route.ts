import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { createEnquiry, listEnquiries } from "@/lib/admin/crm";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "enquiries:read", { bucket: "admin-crm" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listEnquiries({
      search: normalizeSearch(url.searchParams.get("search")),
      status: normalizeSearch(url.searchParams.get("status"), 30),
      source: normalizeSearch(url.searchParams.get("source"), 30),
      assignedTo: normalizeSearch(url.searchParams.get("assignedTo"), 200),
      priority: normalizeSearch(url.searchParams.get("priority"), 20),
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
  const guard = await adminApiGuard(request, "enquiries:write", { bucket: "admin-crm" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    const result = await createEnquiry(body, actorEmail(guard.context));
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
