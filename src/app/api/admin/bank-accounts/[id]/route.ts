import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import {
  getBankAccount,
  getBankAccountHistory,
  setBankAccountEnabled,
  updateBankAccount,
} from "@/lib/admin/bank-accounts";
import { financeActorFromContext } from "@/lib/admin/finance-actor";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "bank_accounts:view");
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const account = await getBankAccount(id);
    if (!account) {
      return NextResponse.json({ error: "Bank account not found." }, { status: 404 });
    }
    const history = await getBankAccountHistory(id);
    return NextResponse.json({ account, ...history });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function PATCH(request: Request, context: RouteContext) {
  const guard = await adminApiGuard(request, "bank_accounts:edit", {
    bucket: "admin-bank-account",
    limit: 40,
  });
  if (!guard.context) return guard.response;
  try {
    const { id } = await context.params;
    const body = await readJsonObject(request);
    const actor = financeActorFromContext(guard.context);
    let account;
    if (typeof body.enabled === "boolean" && Object.keys(body).length === 1) {
      account = await setBankAccountEnabled(id, body.enabled, actor);
    } else {
      account = await updateBankAccount(id, body, actor);
    }
    return NextResponse.json({ account });
  } catch (error) {
    return adminJsonError(error);
  }
}
