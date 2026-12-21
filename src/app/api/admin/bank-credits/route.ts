import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { parsePagination } from "@/lib/admin/core";
import { financeActorFromContext } from "@/lib/admin/finance-actor";
import { listBankCredits, recordBankCredit } from "@/lib/admin/settlements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const url = new URL(request.url);
    const result = await listBankCredits({
      search: url.searchParams.get("search"),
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
    bucket: "admin-bank-credits",
    limit: 60,
  });
  if (!guard.context) return guard.response;
  try {
    const body = await readJsonObject(request);
    const credit = await recordBankCredit(body, financeActorFromContext(guard.context));
    return NextResponse.json({ credit }, { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
