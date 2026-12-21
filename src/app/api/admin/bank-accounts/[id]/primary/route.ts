import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { changePrimaryBankAccount } from "@/lib/admin/bank-accounts";
import { financeActorFromContext } from "@/lib/admin/finance-actor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "bank_accounts:change_primary", {
    bucket: "admin-bank-primary",
    limit: 20,
  });
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const account = await changePrimaryBankAccount(
      id,
      body,
      financeActorFromContext(guard.context),
    );
    return NextResponse.json({ account });
  } catch (error) {
    return adminJsonError(error);
  }
}
