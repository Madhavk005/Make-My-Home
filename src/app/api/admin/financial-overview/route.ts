import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { getFinancialOverview } from "@/lib/admin/settlements";
import { resolvePaymentPeriod } from "@/lib/finance-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const url = new URL(request.url);
    const period = resolvePaymentPeriod({
      preset: url.searchParams.get("preset"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    });
    if (!period.ok) {
      return NextResponse.json({ error: period.error }, { status: 400 });
    }
    const overview = await getFinancialOverview({
      from: period.from,
      to: period.to,
      preset: period.preset,
    });
    return NextResponse.json({ overview });
  } catch (error) {
    return adminJsonError(error);
  }
}
