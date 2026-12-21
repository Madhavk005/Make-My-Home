import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { createBankAccount, listBankAccounts } from "@/lib/admin/bank-accounts";
import { financeActorFromContext } from "@/lib/admin/finance-actor";
import { getProductionActivationGate } from "@/lib/server-encryption";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const permission = "bank_accounts:view" as const;
  const guard = await adminApiGuard(request, permission);
  if (!guard.context) return guard.response;
  try {
    const accounts = await listBankAccounts();
    const gate = getProductionActivationGate();
    return NextResponse.json({
      accounts,
      activationGate: {
        activationAllowed: gate.activationAllowed,
        production: process.env.NODE_ENV === "production",
      },
    });
  } catch (error) {
    return adminJsonError(error);
  }
}

export async function POST(request: Request) {
  const guard = await adminApiGuard(request, "bank_accounts:add", {
    bucket: "admin-bank-account",
    limit: 30,
  });
  if (!guard.context) return guard.response;
  try {
    const body = await readJsonObject(request);
    const account = await createBankAccount(body, financeActorFromContext(guard.context));
    return NextResponse.json({ account }, { status: 201 });
  } catch (error) {
    return adminJsonError(error);
  }
}
