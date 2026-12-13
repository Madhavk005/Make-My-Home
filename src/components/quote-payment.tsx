"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, Phone, ShieldCheck, TriangleAlert } from "lucide-react";
import { formatINR } from "@/lib/format";

type PaymentStatus = "pending" | "review" | "paid" | "failed" | "refunded";
type ScheduleStatus = "pending" | "paid" | "overdue" | "waived";

export type QuoteSchedule = {
  id: string;
  sequence: number;
  label: string;
  amount: number;
  amountPaise: number;
  status: ScheduleStatus;
  dueDate: string | null;
  /** Set only when the shop has opened this construction stage for payment. */
  enabledAt: string | null;
};

type QuoteStatusResponse = {
  quoteAmount: number | null;
  status: string;
  checkoutAvailable: boolean;
  paidAmount: number;
  outstandingAmount: number;
  nextScheduleId: string | null;
  schedules: QuoteSchedule[];
  payment: {
    status: PaymentStatus;
    amount: number;
    amountPaise: number;
    scheduleId: string | null;
    scheduleLabel: string | null;
    utr: string | null;
    confirmedAt: string | null;
  } | null;
};

const POLL_MS = 10_000;

function firstPayable(schedules: QuoteSchedule[]): QuoteSchedule | null {
  return (
    schedules.find(
      (schedule) =>
        (schedule.status === "pending" || schedule.status === "overdue") &&
        schedule.enabledAt !== null,
    ) ?? null
  );
}

export function QuotePayment({
  token,
  amount,
  paidAmount: initialPaidAmount,
  outstandingAmount: initialOutstanding,
  schedules: initialSchedules,
  initialStatus,
  initialUtr,
  initialScheduleId,
  checkoutAvailable,
  locale,
  phoneHref,
}: {
  token: string;
  amount: number;
  paidAmount: number;
  outstandingAmount: number;
  schedules: QuoteSchedule[];
  initialStatus: PaymentStatus | null;
  initialUtr: string | null;
  initialScheduleId: string | null;
  checkoutAvailable: boolean;
  locale: "hi" | "en";
  phoneHref: string | null;
}) {
  const hi = locale === "hi";
  const [status, setStatus] = useState<PaymentStatus | null>(initialStatus);
  const [utr, setUtr] = useState<string | null>(initialUtr);
  const [schedules, setSchedules] = useState<QuoteSchedule[]>(initialSchedules);
  const [paidAmount, setPaidAmount] = useState(initialPaidAmount);
  const [outstanding, setOutstanding] = useState(initialOutstanding);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialScheduleId ?? firstPayable(initialSchedules)?.id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/quotes/${token}`, { cache: "no-store" });
      if (!response.ok) return;
      const data = (await response.json()) as QuoteStatusResponse;
      if (!mounted.current) return;
      setStatus(data.payment?.status ?? null);
      setUtr(data.payment?.utr ?? null);
      if (Array.isArray(data.schedules)) setSchedules(data.schedules);
      if (typeof data.paidAmount === "number") setPaidAmount(data.paidAmount);
      if (typeof data.outstandingAmount === "number") setOutstanding(data.outstandingAmount);
      setSelectedId((current) => {
        const stillPayable = data.schedules?.find(
          (schedule) =>
            schedule.id === current &&
            schedule.status !== "paid" &&
            schedule.enabledAt !== null,
        );
        return stillPayable?.id ?? data.nextScheduleId ?? null;
      });
    } catch {
      // Polling is a convenience; a network blip must not show an error.
    }
  }, [token]);

  const shouldPoll = status === "pending" || status === "review";

  useEffect(() => {
    if (!shouldPoll) return;
    const id = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh, shouldPoll]);

  async function startPayment() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/quotes/${token}/pay`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId: selectedId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        checkoutUrl?: string;
        error?: string;
      };

      if (!response.ok || !data.checkoutUrl) {
        setError(
          data.error ??
            (hi
              ? "ऑनलाइन भुगतान शुरू नहीं हो सका। कृपया दुकान को कॉल करें।"
              : "Could not start the online payment. Please call the shop."),
        );
        return;
      }

      window.location.assign(data.checkoutUrl);
    } catch {
      setError(
        hi
          ? "इंटरनेट कनेक्शन जाँचें और फिर कोशिश करें।"
          : "Check your internet connection and try again.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (
    amount > 0 &&
    (outstanding <= 0 ||
      (status === "paid" && schedules.every((schedule) => schedule.status === "paid")))
  ) {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-5">
        <p className="flex items-center gap-2 text-base font-bold text-emerald-900">
          <CheckCircle2 aria-hidden className="h-5 w-5" />
          {hi ? "भुगतान मिल गया" : "Payment received"}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-emerald-900">
          {hi
            ? `दुकान ने ${formatINR(amount)} का भुगतान जाँच कर पुष्टि कर दी है। अब डिलीवरी की बात दुकान से करें।`
            : `The shop has verified your ${formatINR(amount)} payment. Please coordinate delivery with the shop.`}
        </p>
        {phoneHref ? (
          <a href={phoneHref} className="btn btn-primary mt-4">
            <Phone aria-hidden className="h-4 w-4" />
            {hi ? "दुकान को कॉल करें" : "Call the shop"}
          </a>
        ) : null}
      </div>
    );
  }

  if (status === "review") {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
        <p className="flex items-center gap-2 text-base font-bold text-amber-950">
          <Clock aria-hidden className="h-5 w-5" />
          {hi ? "भुगतान जाँचा जा रहा है" : "Payment is being verified"}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-amber-950">
          {hi
            ? "आपका UPI रेफरेंस दुकान तक पहुँच गया है। दुकान बैंक खाते में पैसे देखकर पुष्टि करेगी।"
            : "Your UPI reference has reached the shop. The shop will confirm it after checking the bank account."}
        </p>
        {utr ? (
          <p className="mt-3 text-sm font-semibold text-amber-950">
            {hi ? "UPI रेफरेंस" : "UPI reference"}: <span className="font-mono">{utr}</span>
          </p>
        ) : null}
      </div>
    );
  }

  const payable = schedules.filter(
    (schedule) =>
      (schedule.status === "pending" || schedule.status === "overdue") &&
      schedule.enabledAt !== null,
  );
  const selected =
    schedules.find(
      (schedule) =>
        schedule.id === selectedId &&
        schedule.status !== "paid" &&
        schedule.enabledAt !== null,
    ) ??
    payable[0] ??
    null;
  const due = selected?.amount ?? outstanding;
  const closedStages = schedules.filter(
    (schedule) =>
      (schedule.status === "pending" || schedule.status === "overdue") &&
      schedule.enabledAt === null,
  );

  return (
    <div className="rounded-xl border border-line bg-white p-5">
      <p className="type-eyebrow">{hi ? "भुगतान" : "Payment"}</p>

      {schedules.length > 1 ? (
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {schedules.map((schedule) => {
            const isPaid = schedule.status === "paid";
            const isWaived = schedule.status === "waived";
            const isOpen = schedule.enabledAt !== null;
            const isPayable = !isPaid && !isWaived && isOpen;
            return (
              <li key={schedule.id} className="flex items-center gap-3 p-3">
                <input
                  type="radio"
                  name="milestone"
                  id={`milestone-${schedule.id}`}
                  checked={selected?.id === schedule.id}
                  onChange={() => setSelectedId(schedule.id)}
                  disabled={!isPayable}
                  className="form-check-input mt-0"
                />
                <label htmlFor={`milestone-${schedule.id}`} className="flex-1 cursor-pointer">
                  <span className="block text-sm font-semibold text-ink">{schedule.label}</span>
                  <span className="block text-xs text-ink-soft">
                    {isPaid
                      ? hi
                        ? "भुगतान हो गया"
                        : "Paid"
                      : isWaived
                        ? hi
                          ? "माफ किया गया"
                          : "Waived"
                        : !isOpen
                          ? hi
                            ? "चरण स्वीकृति की प्रतीक्षा"
                            : "Awaiting stage approval"
                          : schedule.dueDate
                            ? `${hi ? "देय" : "Due"} ${new Date(schedule.dueDate).toLocaleDateString(
                                hi ? "hi-IN" : "en-IN",
                                { day: "numeric", month: "short", year: "numeric" },
                              )}`
                            : hi
                              ? "देय"
                              : "Due"}
                  </span>
                </label>
                <span className="text-sm font-bold tabular-nums text-ink">
                  {formatINR(schedule.amount)}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}

      {closedStages.length > 0 ? (
        <p className="mt-3 rounded-lg border border-line bg-stone-50 p-3 text-xs leading-relaxed text-ink-soft">
          {hi
            ? "बाद के चरण निर्माण शुरू होने पर दुकान खोलती है। जब आपका चरण खुलेगा, आप यहाँ भुगतान कर सकेंगे।"
            : "Later construction stages open as the work reaches them. You can pay each stage here once the shop opens it."}
        </p>
      ) : null}

      <div className="mt-4 flex items-baseline justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-ink-soft">
            {selected ? selected.label : hi ? "देय राशि" : "Amount due"}
          </p>
          <p className="mt-1 text-3xl font-bold tabular-nums text-ink">{formatINR(due)}</p>
        </div>
        <div className="text-right text-xs text-ink-soft">
          <p>
            {hi ? "जमा" : "Paid"}: <span className="font-semibold text-ink">{formatINR(paidAmount)}</span>
          </p>
          <p>
            {hi ? "बाकी" : "Remaining"}:{" "}
            <span className="font-semibold text-ink">{formatINR(outstanding)}</span>
          </p>
        </div>
      </div>

      {status === "failed" ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-950">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {hi
            ? "पिछला भुगतान पूरा नहीं हुआ। आप फिर से कोशिश कर सकते हैं, या दुकान को कॉल करें।"
            : "The previous attempt did not complete. You can try again, or call the shop."}
        </p>
      ) : null}

      {checkoutAvailable && selected ? (
        <>
          <button
            type="button"
            onClick={startPayment}
            disabled={busy}
            className="btn btn-primary mt-4 w-full"
          >
            {busy
              ? hi
                ? "भुगतान खुल रहा है…"
                : "Opening payment…"
              : hi
                ? `${formatINR(due)} का भुगतान करें`
                : `Pay ${formatINR(due)}`}
          </button>
          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            {hi
              ? "UPI से भुगतान करें और UPI रेफरेंस दर्ज करें। दुकान बैंक खाते में पैसे देखकर भुगतान की पुष्टि करेगी।"
              : "Pay by UPI and enter the UPI reference. The shop confirms the payment after checking the bank account."}
          </p>
        </>
      ) : (
        <p className="mt-3 rounded-lg border border-line bg-stone-50 p-3 text-sm leading-relaxed text-ink-soft">
          {hi
            ? "ऑनलाइन भुगतान अभी उपलब्ध नहीं है। कृपया दुकान को कॉल करके भुगतान की बात करें।"
            : "Online payment is not available right now. Please call the shop to arrange payment."}
        </p>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-red-700">
          {error}
        </p>
      ) : null}
    </div>
  );
}
