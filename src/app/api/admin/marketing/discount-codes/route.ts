import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, actorEmail, readJsonObject } from "@/lib/admin/api";
import { normalizeSearch, parsePagination } from "@/lib/admin/core";
import { createDiscountCode, listDiscountCodes } from "@/lib/admin/marketing";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "marketing:read", { bucket: "admin-marketing" });
  if (guard.response) return guard.response;
  try {
    const url = new URL(request.url);
    return NextResponse.json(
      await listDiscountCodes({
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

export async function POST(request: Request) {
  const guard = await adminApiGuard(request, "marketing:write", { bucket: "admin-marketing" });
  if (guard.response) return guard.response;
  try {
    const body = await readJsonObject(request);
    return NextResponse.json(await createDiscountCode(body, actorEmail(guard.context)), {
      status: 201,
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
