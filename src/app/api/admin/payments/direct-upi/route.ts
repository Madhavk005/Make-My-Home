import { NextResponse } from "next/server";
import { adminApiGuard, adminJsonError } from "@/lib/admin/api";
import { loadDirectUpiQueue, type DirectUpiQueueFilter } from "@/lib/direct-upi";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const FILTERS: DirectUpiQueueFilter[] = [
  "awaiting_verification",
  "pending",
  "paid",
  "rejected",
  "cancelled",
  "refunded",
  "all",
];

/** Admin queue of direct SBI UPI payments awaiting bank-credit verification. */
export async function GET(request: Request) {
  const guard = await adminApiGuard(request, "payments:read", {
    bucket: "admin-direct-upi-queue",
    limit: 120,
  });
  if (!guard.context) return guard.response;

  try {
    const url = new URL(request.url);
    const requested = (url.searchParams.get("status") ?? "awaiting_verification") as DirectUpiQueueFilter;
    const status = FILTERS.includes(requested) ? requested : "awaiting_verification";
    const payments = await loadDirectUpiQueue({ status });
    return NextResponse.json({ payments });
  } catch (error) {
    return adminJsonError(error);
  }
}
