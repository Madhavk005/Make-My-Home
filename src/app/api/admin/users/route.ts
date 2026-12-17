import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { listRoles, listUsers } from "@/lib/admin/users";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "users:manage", { bucket: "admin-users" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const [users, roles] = await Promise.all([
      listUsers({
        search: normalizeSearch(url.searchParams.get("search")),
        role: normalizeSearch(url.searchParams.get("role"), 40),
        pagination: parsePagination({
          page: url.searchParams.get("page"),
          pageSize: url.searchParams.get("pageSize"),
        }),
      }),
      listRoles(),
    ]);
    return NextResponse.json({ ...users, roles });
  } catch (error) {
    return adminJsonError(error);
  }
}
