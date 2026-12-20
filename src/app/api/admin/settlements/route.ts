import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { parsePagination } from "@/lib/admin/core";
import { financeActorFromContext } from "@/lib/admin/finance-actor";
import { createGatewaySettlement, listGatewaySettlements } from "@/lib/admin/settlements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listGatewaySettlements({
      search: url.searchParams.get("search"),
      status: url.searchParams.get("status"),
      bankAccountId: url.searchParams.get("bankAccountId"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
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
  const guard = await adminApiGuard(request, "settlements:manage", {
    bucket: "admin-settlements",
    limit: 60,
  });
  if (!guard.context) return guard.response;
  try {
    const body = await readJsonObject(request);
    const settlement = await createGatewaySettlement(
      body,
      financeActorFromContext(guard.context),
    );
    return NextResponse.json({ settlement }, { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
