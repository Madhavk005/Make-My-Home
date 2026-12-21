import { NextResponse } from "next/server";
import { requireAdminPermissionApi } from "@/lib/admin-auth";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import {
  buildReportCsv,
  ReportError,
  resolveReportRange,
  type ReportExportType,
} from "@/lib/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: ReportExportType[] = ["payments", "orders", "categories", "funnel"];

export async function GET(request: Request) {
  const auth = await requireAdminPermissionApi("reports:export");
  if (!auth.context) {
    return NextResponse.json(
      { error: auth.status === 401 ? "Unauthorized" : "Forbidden" },
      { status: auth.status },
    );
  }

  const ip = getClientIp(request);
  if (!checkRateLimit(`admin-report-export:${ip}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many exports. Try again later." }, { status: 429 });
  }

  const url = new URL(request.url);
  const typeParam = url.searchParams.get("type") ?? "payments";
  if (!TYPES.includes(typeParam as ReportExportType)) {
    return NextResponse.json({ error: "Unknown report type." }, { status: 400 });
  }

  try {
    const range = resolveReportRange(
      url.searchParams.get("from"),
      url.searchParams.get("to"),
    );
    const file = await buildReportCsv({
      type: typeParam as ReportExportType,
      range,
    });
    return new NextResponse(file.content, {
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${file.filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    if (error instanceof ReportError) {
      return NextResponse.json({ error: error.message }, { status: error.httpStatus });
    }
    console.error("Report export failed:", error);
    return NextResponse.json({ error: "Could not build the report." }, { status: 500 });
  }
}
