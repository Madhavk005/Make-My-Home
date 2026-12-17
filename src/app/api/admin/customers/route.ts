import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { parsePagination, normalizeSearch } from "@/lib/admin/core";
import { createCustomer, listCustomers } from "@/lib/admin/customers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "customers:read", { bucket: "admin-customers" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listCustomers({
      search: normalizeSearch(url.searchParams.get("search")),
      status: normalizeSearch(url.searchParams.get("status"), 30),
      segment: normalizeSearch(url.searchParams.get("segment"), 40),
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
  const guard = await adminApiGuard(request, "customers:write", { bucket: "admin-customers" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    const result = await createCustomer(body, actorEmail(guard.context));
    return NextResponse.json(result, { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
