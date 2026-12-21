import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { getGatewaySettlement } from "@/lib/admin/settlements";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "settlements:view");
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const settlement = await getGatewaySettlement(id);
    if (!settlement) {
      return NextResponse.json({ error: "Settlement not found." }, { status: 404 });
    }
    return NextResponse.json({ settlement });
  } catch (error) {
    return adminJsonError(error);
  }
}
