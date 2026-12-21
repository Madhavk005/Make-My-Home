import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { parsePagination } from "@/lib/admin/core";
import { createFeedback, listFeedback } from "@/lib/admin/support";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "support:read", { bucket: "admin-support" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listFeedback({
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
    return NextResponse.json(await createFeedback(body), { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
