import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError, readJsonObject } from "@/lib/admin/api";
import { DirectUpiError, verifyDirectUpiPayment } from "@/lib/direct-upi";
import { rupeesToPaise } from "@/lib/payment-core";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function parseCreditedAmountPaise(body: Record<string, unknown>): number {
  if (body.creditedAmountPaise !== undefined) {
    if (
      typeof body.creditedAmountPaise !== "number" ||
      !Number.isSafeInteger(body.creditedAmountPaise) ||
      body.creditedAmountPaise <= 0
    ) {
      throw new DirectUpiError(
        "Credited amount must be a positive integer in paise.",
        "INVALID_CREDITED_AMOUNT",
        400,
      );
    }
    return body.creditedAmountPaise;
  }
  if (body.creditedAmountRupees !== undefined) {
    const raw = body.creditedAmountRupees;
    if ((typeof raw !== "string" && typeof raw !== "number") || String(raw).trim() === "") {
      throw new DirectUpiError(
        "Enter the actual credited amount.",
        "INVALID_CREDITED_AMOUNT",
        400,
      );
    }
    try {
      return rupeesToPaise(String(raw));
    } catch {
      throw new DirectUpiError(
        "Credited amount must be a positive rupee value with at most two decimals.",
        "INVALID_CREDITED_AMOUNT",
        400,
      );
    }
  }
  throw new DirectUpiError(
    "Enter the actual credited amount.",
    "INVALID_CREDITED_AMOUNT",
    400,
  );
}

/**
 * Verifies a direct UPI payment against evidence from the receiving SBI bank
 * account. Requires `payments:verify` (finance_manager/super_admin by
 * default). One bank credit settles at most one payment/order.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await adminApiGuard(request, "payments:verify", {
    bucket: "admin-direct-upi-verify",
    limit: 60,
  });
  if (!guard.context) return guard.response;

  try {
    const body = await readJsonObject(request);
    const { id } = await params;

    const creditedAmountPaise = parseCreditedAmountPaise(body);
    const requiredText = (key: string, label: string): string => {
      const value = body[key];
      if (typeof value !== "string" || !value.trim()) {
        throw new DirectUpiError(`${label} is required.`, "MISSING_EVIDENCE", 400);
      }
      return value;
    };
    const optionalText = (key: string): string | null | undefined => {
      const value = body[key];
      if (value === undefined || value === null) return value;
      if (typeof value !== "string") {
        throw new DirectUpiError(`Invalid ${key}.`, "INVALID_EVIDENCE", 400);
      }
      return value;
    };

    const result = await verifyDirectUpiPayment({
      paymentId: id,
      actor: {
        email: guard.context.session.user.email ?? "",
        permissions: guard.context.permissions,
        isSuperAdmin: guard.context.isSuperAdmin,
      },
      utr: requiredText("utr", "UTR"),
      creditedAmountPaise,
      bankTransactionReference: requiredText(
        "bankTransactionReference",
        "SBI bank transaction reference",
      ),
      transactionDate: requiredText("transactionDate", "Transaction date"),
      statementReference: requiredText(
        "statementReference",
        "Bank statement or bank evidence reference",
      ),
      evidenceType: optionalText("evidenceType") ?? undefined,
      notes: optionalText("notes") ?? undefined,
    });

    return NextResponse.json({
      success: true,
      status: result.status,
      idempotent: result.idempotent,
      paymentId: result.paymentId,
      creditId: result.creditId,
    });
  } catch (error) {
    if (error instanceof DirectUpiError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.httpStatus },
      );
    }
    return adminJsonError(error);
  }
}
