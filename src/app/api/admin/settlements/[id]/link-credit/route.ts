import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { financeActorFromContext } from "@/lib/admin/finance-actor";
import { linkSettlementBankCredit } from "@/lib/admin/settlements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "reconciliation:resolve", {
    bucket: "admin-reconciliation",
    limit: 60,
  });
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const body = await readJsonObject(request);
    if (typeof body.bankCreditId !== "string" || !body.bankCreditId.trim()) {
      return NextResponse.json({ error: "bankCreditId is required." }, { status: 400 });
    }
    await linkSettlementBankCredit({
      settlementId: id,
      bankCreditId: body.bankCreditId.trim(),
      actor: financeActorFromContext(guard.context),
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return adminJsonError(error);
  }
}
