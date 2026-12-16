"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, XCircle } from "lucide-react";

type Props = {
  token: string;
  quotationNumber: string;
  versionNumber: number;
  disabled?: boolean;
};

export function QuoteReviewActions({
  token,
  quotationNumber,
  versionNumber,
  disabled = false,
}: Props) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submitDecision(decision: "approved" | "rejected") {
    if (decision === "rejected" && !note.trim()) {
      setError("Please share a brief reason so our team can revise the quotation.");
      return;
    }

    setSubmitting(true);
    setError("");
    try {
      const response = await fetch(`/api/quotes/${token}/decision`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          note: note.trim() || undefined,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        throw new Error(data.error || "Could not record your decision.");
      }
      router.refresh();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not record your decision.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="rounded-xl border border-amber-300 bg-amber-50/70 p-5">
      <h2 className="text-base font-bold text-ink">
        Review & approve quotation {quotationNumber} (v{versionNumber})
      </h2>
      <p className="mt-1 text-sm text-ink-soft">
        Verify the itemized scope, GST, discounts, and payment schedule above. Online checkout
        unlocks immediately after your approval.
      </p>

      <div className="mt-4">
        <label htmlFor="quote-decision-note" className="mb-1 block text-xs font-semibold text-ink">
          Comments or revision request (required if declining)
        </label>
        <textarea
          id="quote-decision-note"
          rows={2}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Optional approval note or requested changes..."
          className="w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {error ? (
        <p role="alert" className="mt-3 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
          {error}
        </p>
      ) : null}

      <div className="mt-4 flex flex-wrap gap-3">
        <button
          type="button"
          onClick={() => submitDecision("approved")}
          disabled={submitting || disabled}
          className="btn btn-primary inline-flex min-h-11 items-center gap-2 disabled:opacity-60"
        >
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {submitting ? "Submitting..." : "Approve Quotation"}
        </button>
        <button
          type="button"
          onClick={() => submitDecision("rejected")}
          disabled={submitting || disabled}
          className="btn btn-secondary inline-flex min-h-11 items-center gap-2 text-danger disabled:opacity-60"
        >
          <XCircle className="h-4 w-4" aria-hidden="true" />
          Request Revision / Decline
        </button>
      </div>
    </section>
  );
}
