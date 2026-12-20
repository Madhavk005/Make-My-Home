import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { exportFinancialCsv, type FinancialExportType } from "@/lib/admin/settlements";
import { resolvePaymentPeriod } from "@/lib/finance-security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: FinancialExportType[] = [
  "settlements",
  "settlement-lines",
  "bank-credits",
  "reconciliation",
  "exceptions",
];

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "finance:export", {
    bucket: "admin-finance-export",
    limit: 20,
  });
  if (!guard.context) return guard.response;
  try {
    const url = new URL(request.url);
    const typeParam = url.searchParams.get("type") ?? "settlements";
    if (!TYPES.includes(typeParam as FinancialExportType)) {
      return NextResponse.json({ error: "Unknown export type." }, { status: 400 });
    }
    const period = resolvePaymentPeriod({
      preset: url.searchParams.get("preset"),
      from: url.searchParams.get("from"),
      to: url.searchParams.get("to"),
    });
    if (!period.ok) {
      return NextResponse.json({ error: period.error }, { status: 400 });
    }
    const file = await exportFinancialCsv({
      type: typeParam as FinancialExportType,
      from: period.from,
      to: period.to,
      preset: period.preset,
      actorEmail: guard.context.session.user.email ?? "",
    });
    return new NextResponse(file.content, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return adminJsonError(error);
  }
}
