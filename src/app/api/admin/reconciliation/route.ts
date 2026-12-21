import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { financeActorFromContext } from "@/lib/admin/finance-actor";
import { listReconciliationRuns, runReconciliation } from "@/lib/admin/reconciliation";
import { resolvePaymentPeriod } from "@/lib/finance-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const runs = await listReconciliationRuns();
    return NextResponse.json({ runs });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function POST(request: Request) {
  const guard = await adminApiGuard(request, "reconciliation:resolve", {
    bucket: "admin-reconciliation",
    limit: 20,
  });
  if (!guard.context) return guard.response;
  try {
    const body = await readJsonObject(request);
    const period = resolvePaymentPeriod({
      preset: typeof body.preset === "string" ? body.preset : "month",
      from: typeof body.from === "string" ? body.from : null,
      to: typeof body.to === "string" ? body.to : null,
    });
    if (!period.ok) {
      return NextResponse.json({ error: period.error }, { status: 400 });
    }
    const result = await runReconciliation({
      from: period.from,
      to: period.to,
      actor: financeActorFromContext(guard.context),
    });
    return NextResponse.json(result);
  } catch (error) {
    return adminJsonError(error);
  }
}
