import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { createTicket, listTickets } from "@/lib/admin/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "support:read", { bucket: "admin-support" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listTickets({
      search: normalizeSearch(url.searchParams.get("search")),
      status: normalizeSearch(url.searchParams.get("status"), 30),
      priority: normalizeSearch(url.searchParams.get("priority"), 20),
      category: normalizeSearch(url.searchParams.get("category"), 30),
      assignedTo: normalizeSearch(url.searchParams.get("assignedTo"), 200),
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
  const guard = await adminApiGuard(request, "support:write", { bucket: "admin-support" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    return NextResponse.json(await createTicket(body, actorEmail(guard.context)), {
      status: 201,
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
