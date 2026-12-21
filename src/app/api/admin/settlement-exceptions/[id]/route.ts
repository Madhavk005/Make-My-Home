import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { financeActorFromContext } from "@/lib/admin/finance-actor";
import { getSettlementException, updateSettlementException } from "@/lib/admin/reconciliation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const result = await getSettlementException(id);
    if (!result) {
      return NextResponse.json({ error: "Exception not found." }, { status: 404 });
    }
    return NextResponse.json(result);
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "reconciliation:resolve", {
    bucket: "admin-reconciliation",
    limit: 60,
  });
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const action = body.action === "start_review" ? "start_review" : "resolve";
    const exception = await updateSettlementException({
      id,
      action,
      resolutionAction: typeof body.resolutionAction === "string" ? body.resolutionAction : null,
      notes: typeof body.notes === "string" ? body.notes : null,
      actor: financeActorFromContext(guard.context),
    });
    return NextResponse.json({ exception });
  } catch (error) {
    return adminJsonError(error);
  }
}
