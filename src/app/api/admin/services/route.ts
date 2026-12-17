import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { getCatalogueOverview } from "@/lib/admin/catalogue";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "services:read", { bucket: "admin-catalogue" });
  if (guard.response) return guard.response;
  try {
    return NextResponse.json(await getCatalogueOverview());
  } catch (error) {
    return adminJsonError(error);
  }
}
