"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import {
  CheckCircle2,
  Clock,
  Copy,
  Phone,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  XCircle,
} from "lucide-react";
import { formatINR } from "@/lib/format";
import {
  detectUpiPlatform,
  shouldAutoOpenUpiApp,
  type DirectUpiAttemptView,
  type DirectUpiLogicalState,
  type UpiPlatform,
} from "@/lib/direct-upi-core";

type PaymentStatus = "pending" | "review" | "paid" | "failed" | "refunded";

function subscribeToPlatform(): () => void {
  return () => undefined;
}

function getClientUpiPlatform(): UpiPlatform {
  return typeof navigator === "undefined" ? "unknown" : detectUpiPlatform(navigator.userAgent);
}

function getServerUpiPlatform(): UpiPlatform {
  return "unknown";
}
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

type DirectUpiAttempt = DirectUpiAttemptView & {
  qrDataUrl?: string | null;
};

type PaymentSummary = {
  id: string;
  provider: string | null;
  providerPaymentId: string | null;
  amount: number;
  amountPaise: number;
  status: PaymentStatus;
  logicalState: DirectUpiLogicalState;
  method: string | null;
  utr: string | null;
  checkoutUrl: string | null;
  scheduleId: string | null;
  scheduleLabel: string | null;
  paymentReference: string | null;
  gatewayStatus: string | null;
  failureReason: string | null;
  cancelledAt: string | null;
  clarificationRequestedAt: string | null;
  clarificationNote: string | null;
  utrSubmittedAt: string | null;
  createdAt: string;
  confirmedAt: string | null;
  directUpi: DirectUpiAttempt | null;
};

type QuoteStatusResponse = {
  quoteAmount: number | null;
  status: string;
  directUpiAvailable?: boolean;
  publicUpiConfig?: { vpa: string; payeeName: string } | null;
  paidAmount: number;
  outstandingAmount: number;
  nextScheduleId: string | null;
  schedules: QuoteSchedule[];
  payment: PaymentSummary | null;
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

function formatDateTime(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function QuotePayment({
  token,
  quoteReference,
  amount,
  paidAmount: initialPaidAmount,
  outstandingAmount: initialOutstanding,
  schedules: initialSchedules,
  initialPayment,
  initialQrDataUrl,
  initialScheduleId,
  directUpiAvailable: initialDirectUpiAvailable,
  publicUpiVpa: initialPublicUpiVpa,
  publicUpiPayeeName: initialPublicUpiPayeeName,
  locale,
  phoneHref,
}: {
  token: string;
  quoteReference: string;
  amount: number;
  paidAmount: number;
  outstandingAmount: number;
  schedules: QuoteSchedule[];
  initialPayment: PaymentSummary | null;
  initialQrDataUrl?: string | null;
  initialScheduleId: string | null;
  directUpiAvailable: boolean;
  publicUpiVpa: string | null;
  publicUpiPayeeName: string | null;
  locale: "hi" | "en";
  phoneHref: string | null;
}) {
  const hi = locale === "hi";
  const [payment, setPayment] = useState<PaymentSummary | null>(initialPayment);
  const [directAttempt, setDirectAttempt] = useState<DirectUpiAttempt | null>(
    initialPayment?.directUpi
      ? {
          ...initialPayment.directUpi,
          qrDataUrl:
            initialPayment.directUpi.paymentId === initialPayment.id
              ? initialQrDataUrl ?? null
              : null,
        }
      : null,
  );
  const [directUpiAvailable, setDirectUpiAvailable] = useState(initialDirectUpiAvailable);
  const [publicUpiVpa, setPublicUpiVpa] = useState(initialPublicUpiVpa);
  const [publicUpiPayeeName, setPublicUpiPayeeName] = useState(initialPublicUpiPayeeName);
  const [schedules, setSchedules] = useState<QuoteSchedule[]>(initialSchedules);
  const [paidAmount, setPaidAmount] = useState(initialPaidAmount);
  const [outstanding, setOutstanding] = useState(initialOutstanding);
  const [selectedId, setSelectedId] = useState<string | null>(
    initialScheduleId ?? firstPayable(initialSchedules)?.id ?? null,
  );
  const [busy, setBusy] = useState(false);
  const [utrBusy, setUtrBusy] = useState(false);
  const [cancelBusy, setCancelBusy] = useState(false);
  const [utrInput, setUtrInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [payLater, setPayLater] = useState(false);
  const [copied, setCopied] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const platform = useSyncExternalStore(
    subscribeToPlatform,
    getClientUpiPlatform,
    getServerUpiPlatform,
  );
  const [handoffInitiated, setHandoffInitiated] = useState(false);
  const [returnedFromUpi, setReturnedFromUpi] = useState(false);
  const mounted = useRef(true);

  const status = payment?.status ?? null;
  const logicalState = payment?.logicalState ?? null;
  const utr = payment?.utr ?? directAttempt?.utr ?? null;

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
      setPayment(data.payment ?? null);
      setDirectUpiAvailable(Boolean(data.directUpiAvailable));
      if (data.publicUpiConfig) {
        setPublicUpiVpa(data.publicUpiConfig.vpa);
        setPublicUpiPayeeName(data.publicUpiConfig.payeeName);
      }
      const nextAttempt = data.payment?.directUpi ?? null;
      setDirectAttempt((previous) =>
        nextAttempt
          ? {
              ...nextAttempt,
              qrDataUrl:
                previous && previous.paymentId === nextAttempt.paymentId
                  ? previous.qrDataUrl ?? null
                  : null,
            }
          : null,
      );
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

  useEffect(() => {
    if (!handoffInitiated) return;
    const onReturn = () => {
      if (document.visibilityState === "visible") {
        setReturnedFromUpi(true);
        void refresh();
      }
    };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [handoffInitiated, refresh]);

  const shouldPoll =
    status === "pending" ||
    status === "review" ||
    logicalState === "PENDING" ||
    logicalState === "PENDING_VERIFICATION";

  useEffect(() => {
    if (!shouldPoll) return;
    const id = window.setInterval(refresh, POLL_MS);
    return () => window.clearInterval(id);
  }, [refresh, shouldPoll]);

  const mergeAttemptIntoPayment = useCallback(
    (attempt: DirectUpiAttempt, scheduleLabel: string | null) => {
      setPayment((previous) => ({
        id: attempt.paymentId,
        provider: "direct_upi",
        providerPaymentId: attempt.providerPaymentId,
        amount: attempt.amount,
        amountPaise: attempt.amountPaise,
        status: attempt.rawStatus,
        logicalState: attempt.status,
        method: "UPI_INTENT",
        utr: attempt.utr,
        checkoutUrl: attempt.upiUri,
        scheduleId: attempt.scheduleId ?? previous?.scheduleId ?? selectedId,
        scheduleLabel: previous?.scheduleLabel ?? scheduleLabel ?? null,
        paymentReference: attempt.paymentReference,
        gatewayStatus: attempt.gatewayStatus,
        failureReason: attempt.failureReason,
        cancelledAt: attempt.cancelledAt,
        clarificationRequestedAt: attempt.clarificationRequestedAt,
        clarificationNote: attempt.clarificationNote,
        utrSubmittedAt: attempt.utrSubmittedAt,
        createdAt: attempt.createdAt,
        confirmedAt: attempt.confirmedAt,
        directUpi: attempt,
      }));
    },
    [selectedId],
  );

  async function startDirectUpi(options: { openApp?: boolean } = {}) {
    setBusy(true);
    setError(null);
    try {
      const selected = schedules.find((schedule) => schedule.id === selectedId) ?? null;
      const response = await fetch(`/api/quotes/${token}/direct-upi`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scheduleId: selectedId }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        directUpi?: DirectUpiAttempt;
        error?: string;
      };
      if (!response.ok || !data.directUpi) {
        setError(
          data.error ??
            (hi
              ? "UPI भुगतान शुरू नहीं हो सका। कृपया दुकान को कॉल करें।"
              : "Could not start the UPI payment. Please call the shop."),
        );
        return;
      }
      const attempt = data.directUpi;
      setDirectAttempt(attempt);
      mergeAttemptIntoPayment(attempt, selected?.label ?? null);
      setUtrInput("");
      setReturnedFromUpi(false);

      if (options.openApp && attempt.upiUri && shouldAutoOpenUpiApp(platform)) {
        setHandoffInitiated(true);
        // Let React render the pending attempt and fallbacks before handing
        // off to the OS/browser. This is still initiated by the Pay Now click
        // and uses the generic `upi://pay` URI — never an app-specific scheme.
        window.setTimeout(() => {
          window.location.assign(attempt.upiUri as string);
        }, 0);
      }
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

  async function submitUtr(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!directAttempt) return;
    if (!utrInput.trim()) {
      setError(
        hi
          ? "UPI ऐप से मिला रेफरेंस (UTR) दर्ज करें।"
          : "Enter the UPI reference (UTR) shown in your UPI app.",
      );
      return;
    }
    setUtrBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/quotes/${token}/direct-upi/${directAttempt.paymentId}/utr`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ utr: utrInput }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        directUpi?: DirectUpiAttempt;
        error?: string;
      };
      if (!response.ok || !data.directUpi) {
        setError(
          data.error ??
            (hi
              ? "UPI रेफरेंस सेव नहीं हो सका। कृपया फिर कोशिश करें।"
              : "Could not save the UPI reference. Please try again."),
        );
        return;
      }
      const attempt: DirectUpiAttempt = {
        ...data.directUpi,
        qrDataUrl: directAttempt.qrDataUrl ?? null,
      };
      setDirectAttempt(attempt);
      mergeAttemptIntoPayment(attempt, payment?.scheduleLabel ?? null);
      setUtrInput("");
    } catch {
      setError(
        hi
          ? "इंटरनेट कनेक्शन जाँचें और फिर कोशिश करें।"
          : "Check your internet connection and try again.",
      );
    } finally {
      setUtrBusy(false);
    }
  }

  async function cancelDirectUpi() {
    if (!directAttempt) return;
    setCancelBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/quotes/${token}/direct-upi/${directAttempt.paymentId}/cancel`,
        { method: "POST" },
      );
      const data = (await response.json().catch(() => ({}))) as {
        directUpi?: DirectUpiAttempt;
        error?: string;
      };
      if (!response.ok || !data.directUpi) {
        setError(
          data.error ??
            (hi
              ? "भुगतान रद्द नहीं हो सका। कृपया दुकान को कॉल करें।"
              : "Could not cancel this payment attempt. Please call the shop."),
        );
        return;
      }
      const attempt: DirectUpiAttempt = {
        ...data.directUpi,
        qrDataUrl: null,
      };
      setDirectAttempt(attempt);
      mergeAttemptIntoPayment(attempt, payment?.scheduleLabel ?? null);
    } catch {
      setError(
        hi
          ? "इंटरनेट कनेक्शन जाँचें और फिर कोशिश करें।"
          : "Check your internet connection and try again.",
      );
    } finally {
      setCancelBusy(false);
    }
  }

  async function copyUpiId(value: string | null) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedUpi(true);
      window.setTimeout(() => setCopiedUpi(false), 2500);
    } catch {
      setCopiedUpi(false);
      setError(
        hi
          ? "UPI आईडी कॉपी नहीं हो सकी। उसे मैन्युअली कॉपी करें।"
          : "Could not copy the UPI ID. Please copy it manually.",
      );
    }
  }

  async function copyPaymentLink() {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setCopied(false);
      setError(
        hi
          ? "लिंक कॉपी नहीं हो सका। ब्राउज़र के एड्रेस बार से लिंक कॉपी करें।"
          : "Could not copy the link. Copy it from the browser address bar.",
      );
    }
  }

  if (logicalState === "REFUND_PENDING") {
    return (
      <div className="rounded-lg border border-accent/40 bg-accent-soft p-5">
        <p className="flex items-center gap-2 text-base font-bold text-accent-dark">
          <Clock aria-hidden className="h-5 w-5" />
          {hi ? "रिफंड की समीक्षा हो रही है" : "Refund request is pending review"}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi
            ? "आपके रिफंड अनुरोध को दुकान देख रही है। रिफंड तभी पूरा माना जाएगा जब दुकान बैंक रेफरेंस दर्ज करेगी।"
            : "The shop is reviewing the refund request. The refund is not complete until the shop records the bank evidence."}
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

  if (
    amount > 0 &&
    (outstanding <= 0 ||
      (status === "paid" &&
        schedules.length > 0 &&
        schedules.every((schedule) => schedule.status === "paid")))
  ) {
    return (
      <div className="rounded-lg border border-whatsapp/30 bg-moss-soft p-5">
        <p className="flex items-center gap-2 text-base font-bold text-whatsapp-dark">
          <CheckCircle2 aria-hidden className="h-5 w-5" />
          {hi ? "भुगतान मिल गया" : "Payment received"}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi
            ? `दुकान ने ${formatINR(amount)} का भुगतान बैंक खाते में जाँच कर पुष्टि कर दी है। अब डिलीवरी की बात दुकान से करें।`
            : `The shop has verified your ${formatINR(amount)} payment in the bank account. Please coordinate delivery with the shop.`}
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
    const reviewAttempt =
      directAttempt && directAttempt.paymentId === payment?.id
        ? directAttempt
        : payment?.directUpi ?? null;
    const needsClarification = Boolean(reviewAttempt?.clarificationRequestedAt);
    return (
      <div className="rounded-lg border border-accent/40 bg-accent-soft p-5">
        <p className="flex items-center gap-2 text-base font-bold text-accent-dark">
          <Clock aria-hidden className="h-5 w-5" />
          {hi ? "भुगतान की बैंक जाँच हो रही है" : "Payment is awaiting bank verification"}
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi
            ? "आपका UPI रेफरेंस दुकान तक पहुँच गया है। भुगतान तभी पूरा माना जाएगा जब दुकान बैंक खाते में सही राशि देखकर पुष्टि करेगी।"
            : "Your UPI reference has reached the shop. The payment is marked paid only after the shop matches the actual amount in the bank account."}
        </p>

        {reviewAttempt ? (
          <dl className="mt-3 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "कोटेशन रेफरेंस" : "Quotation reference"}
              </dt>
              <dd className="break-all font-mono text-xs text-ink">{quoteReference}</dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "देय राशि" : "Amount"}
              </dt>
              <dd className="font-bold tabular-nums text-ink">
                {formatINR(reviewAttempt.amount)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "भुगतान रेफरेंस" : "Payment reference"}
              </dt>
              <dd className="break-all font-mono text-xs text-ink">
                {reviewAttempt.paymentReference ?? reviewAttempt.paymentId}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "UPI रेफरेंस (UTR)" : "UPI reference (UTR)"}
              </dt>
              <dd className="break-all font-mono text-xs text-ink">
                {reviewAttempt.utr ?? utr ?? "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "जमा करने का समय" : "Submitted"}
              </dt>
              <dd className="text-ink">
                {formatDateTime(reviewAttempt.utrSubmittedAt) ?? "—"}
              </dd>
            </div>
          </dl>
        ) : utr ? (
          <p className="mt-3 text-sm font-semibold text-accent-dark">
            {hi ? "UPI रेफरेंस" : "UPI reference"}: <span className="font-mono">{utr}</span>
          </p>
        ) : null}

        {needsClarification && reviewAttempt ? (
          <div className="mt-4 rounded-lg border border-warning/40 bg-warning-soft p-4">
            <p className="text-sm font-bold text-ink">
              {hi ? "दुकान को जानकारी चाहिए" : "The shop needs clarification"}
            </p>
            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-ink-soft">
              {reviewAttempt.clarificationNote}
            </p>
            <form onSubmit={submitUtr} className="mt-3 space-y-2">
              <label htmlFor="direct-upi-clarification-utr" className="form-label">
                {hi ? "सही UPI रेफरेंस (UTR / RRN) दर्ज करें" : "Submit the correct UPI reference (UTR / RRN)"}
              </label>
              <input
                id="direct-upi-clarification-utr"
                value={utrInput}
                onChange={(event) => setUtrInput(event.target.value.toUpperCase())}
                className="form-control font-mono"
                placeholder={hi ? "जैसे 402312345678" : "e.g. 402312345678"}
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                disabled={utrBusy}
              />
              <button type="submit" className="btn btn-primary" disabled={utrBusy}>
                {utrBusy
                  ? hi
                    ? "सेव हो रहा है…"
                    : "Saving…"
                  : hi
                    ? "सही UTR भेजें"
                    : "Submit corrected UTR"}
              </button>
              <p className="text-xs leading-relaxed text-ink-soft">
                {hi
                  ? "सिर्फ एक नया रेफरेंस भेजने से भुगतान पूरा नहीं होगा — दुकान फिर भी बैंक खाते में पुष्टि करेगी।"
                  : "Submitting another reference does not mark the payment paid — the shop still verifies it against the bank account."}
              </p>
            </form>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void refresh()}
              className="btn btn-secondary btn-sm"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              {hi ? "स्थिति रीफ्रेश करें" : "Refresh status"}
            </button>
            {phoneHref ? (
              <a href={phoneHref} className="btn btn-secondary btn-sm">
                <Phone className="h-3.5 w-3.5" aria-hidden="true" />
                {hi ? "दुकान को कॉल करें" : "Call the shop"}
              </a>
            ) : null}
          </div>
        )}

        {error ? (
          <p role="alert" className="mt-3 text-sm font-semibold text-danger">
            {error}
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

  const latestAttempt: DirectUpiAttempt | null =
    directAttempt ?? (payment?.provider === "direct_upi" ? payment.directUpi : null);
  const openDirectAttempt =
    latestAttempt &&
    selected &&
    latestAttempt.scheduleId === selected.id &&
    latestAttempt.status === "PENDING"
      ? latestAttempt
      : null;
  const merchantVpa = openDirectAttempt?.upiVpa ?? publicUpiVpa;
  const merchantPayee = openDirectAttempt?.payeeName ?? publicUpiPayeeName;
  const latestDirectState =
    latestAttempt &&
    (!selected || latestAttempt.scheduleId === selected.id) &&
    (latestAttempt.status === "FAILED" || latestAttempt.status === "CANCELLED")
      ? latestAttempt
      : null;

  return (
    <div className="surface p-5">
      <p className="type-eyebrow">{hi ? "भुगतान" : "Payment"}</p>

      {schedules.length > 1 ? (
        <ul className="mt-3 divide-y divide-line rounded-lg border border-line">
          {schedules.map((schedule) => {
            const isPaid = schedule.status === "paid";
            const isWaived = schedule.status === "waived";
            const isOpen = schedule.enabledAt !== null;
            const isPayable = !isPaid && !isWaived && isOpen;
            return (
              <li
                key={schedule.id}
                className={`flex items-center gap-3 p-3 ${
                  selected?.id === schedule.id ? "bg-sand/60" : ""
                }`}
              >
                <input
                  type="radio"
                  name="milestone"
                  id={`milestone-${schedule.id}`}
                  checked={selected?.id === schedule.id}
                  onChange={() => {
                    setSelectedId(schedule.id);
                    setError(null);
                    setUtrInput("");
                  }}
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
        <p className="mt-3 rounded-lg border border-line bg-canvas p-3 text-xs leading-relaxed text-ink-soft">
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

      <div className="mt-3 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-ink-soft">
        <span className="rounded-full border border-line bg-canvas px-2.5 py-1">
          {hi ? "कोटेशन" : "Quotation"}:{" "}
          <span className="font-mono text-ink">{quoteReference}</span>
        </span>
        <span className="rounded-full border border-line bg-canvas px-2.5 py-1">
          {hi ? "सीधा SBI UPI" : "Direct SBI UPI"}
        </span>
      </div>

      {logicalState === "REFUNDED" ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-line bg-canvas p-3 text-sm text-ink-soft">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {hi
            ? "यह भुगतान रिफंड हो चुका है। अगर यह चरण फिर खुला है, तो नया भुगतान नया प्रयास बनेगा।"
            : "This payment was refunded. If the milestone is open again, a new payment will be a new attempt."}
        </p>
      ) : latestDirectState ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft p-3 text-sm text-danger">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {latestDirectState.status === "CANCELLED"
            ? hi
              ? "आपका पिछला UPI प्रयास रद्द कर दिया गया था। आप नया भुगतान शुरू कर सकते हैं — नया रेफरेंस बनेगा।"
              : "Your previous UPI attempt was cancelled. You can start a new payment — it will get a new reference."
            : hi
              ? `पिछला UPI भुगतान सत्यापित नहीं हो सका${latestDirectState.failureReason ? `: ${latestDirectState.failureReason}` : ""}। आप नया UPI भुगतान शुरू कर सकते हैं या दुकान को कॉल करें।`
              : `The previous UPI payment could not be verified${latestDirectState.failureReason ? `: ${latestDirectState.failureReason}` : ""}. You can start a new UPI payment or call the shop.`}
        </p>
      ) : status === "failed" ? (
        <p className="mt-3 flex items-start gap-2 rounded-lg border border-danger/25 bg-danger-soft p-3 text-sm text-danger">
          <TriangleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
          {hi
            ? "पिछला भुगतान पूरा नहीं हुआ। आप फिर से कोशिश कर सकते हैं, या दुकान को कॉल करें।"
            : "The previous attempt did not complete. You can try again, or call the shop."}
        </p>
      ) : null}

      {openDirectAttempt ? (
        <div className="mt-4 rounded-lg border border-primary/25 bg-sand/40 p-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <p className="text-sm font-bold text-ink">
                {hi ? "सीधा SBI UPI भुगतान" : "Direct SBI UPI payment"}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">
                {platform === "android"
                  ? hi
                    ? "नीचे दिए बटन से Android/ब्राउज़र आपके फ़ोन में इंस्टॉल संगत UPI ऐप दिखा सकता है (जैसे Google Pay, PhonePe, Paytm, BHIM)। उपलब्ध ऐप फ़ोन पर निर्भर करते हैं। आप QR स्कैन या UPI आईडी कॉपी भी कर सकते हैं।"
                    : "Tap the button below so Android/browser can show compatible installed UPI apps (for example Google Pay, PhonePe, Paytm or BHIM). Available apps depend on what is installed. You can also scan the QR or copy the UPI ID."
                  : platform === "ios"
                    ? hi
                      ? "नीचे दिए बटन से संगत UPI ऐप में हैंडऑफ़ तब हो सकता है जब ऐप इंस्टॉल हो और ब्राउज़र UPI लिंक सपोर्ट करे। हर फ़ोन पर ऐप चुनने वाली सूची नहीं दिखेगी — QR स्कैन या UPI आईडी कॉपी भी उपलब्ध है।"
                      : "Tap the button below to hand off to a compatible UPI app if it is installed and your browser supports UPI links. Not every iPhone/browser shows an app chooser — scan the QR or copy the UPI ID as a fallback."
                    : hi
                      ? "फ़ोन पर बटन से संगत इंस्टॉल UPI ऐप (जैसे Google Pay, PhonePe, Paytm, BHIM) खुल सकता है, अगर आपका ब्राउज़र UPI लिंक सपोर्ट करे। उपलब्ध ऐप डिवाइस पर निर्भर करते हैं। कंप्यूटर पर नीचे दिया QR कोड फ़ोन के किसी भी UPI ऐप से स्कैन करें।"
                      : "On a phone, the button can hand off to a compatible installed UPI app (for example Google Pay, PhonePe, Paytm or BHIM) if your browser supports UPI links. Available apps depend on your device. On a computer, scan the QR code below with any UPI app on your phone."}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2.5 py-1 text-[11px] font-bold text-accent-dark">
              <Clock className="h-3 w-3" aria-hidden="true" />
              {hi ? "भुगतान की प्रतीक्षा" : "Awaiting payment"}
            </span>
          </div>

          {returnedFromUpi ? (
            <p
              role="status"
              className="mt-3 rounded-lg border border-accent/40 bg-accent-soft p-3 text-xs leading-relaxed text-accent-dark"
            >
              {hi
                ? "UPI ऐप से वापस आने पर: यदि भुगतान पूरा हुआ है, तो नीचे UTR/RRN दर्ज करें। भुगतान तब तक लंबित रहेगा जब तक दुकान बैंक खाते में पुष्टि न करे।"
                : "Back from your UPI app? If you completed the payment, enter the UTR/RRN below. It stays pending until the shop verifies the bank credit."}
            </p>
          ) : null}

          <dl className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-line bg-canvas p-3 text-sm sm:grid-cols-3">
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "देय राशि" : "Exact amount"}
              </dt>
              <dd className="text-lg font-bold tabular-nums text-ink">
                {formatINR(openDirectAttempt.amount)}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "भुगतान रेफरेंस" : "Payment reference"}
              </dt>
              <dd className="break-all font-mono text-xs text-ink">
                {openDirectAttempt.paymentReference ?? openDirectAttempt.paymentId}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-ink-soft">
                {hi ? "भुगतान प्राप्तकर्ता" : "Payee"}
              </dt>
              <dd className="text-xs font-semibold text-ink">
                {merchantPayee ?? "Make My Home"}
                {merchantVpa ? (
                  <span className="mt-0.5 block break-all font-mono font-normal text-ink-soft">
                    {merchantVpa}
                  </span>
                ) : null}
              </dd>
            </div>
          </dl>

          <div className="mt-3 flex flex-wrap gap-2">
            {openDirectAttempt.upiUri ? (
              <a
                href={openDirectAttempt.upiUri}
                data-upi-handoff="generic-intent"
                onClick={() => {
                  setHandoffInitiated(true);
                  setReturnedFromUpi(false);
                }}
                className="btn btn-primary"
              >
                <Smartphone aria-hidden className="h-4 w-4" />
                {hi ? "UPI ऐप खोलें और भुगतान करें" : "Open UPI app & pay"}
              </a>
            ) : null}
            {merchantVpa ? (
              <button
                type="button"
                onClick={() => void copyUpiId(merchantVpa)}
                className="btn btn-secondary"
              >
                <Copy aria-hidden className="h-4 w-4" />
                {copiedUpi
                  ? hi
                    ? "UPI आईडी कॉपी हो गई"
                    : "UPI ID copied"
                  : hi
                    ? "UPI आईडी कॉपी करें"
                    : "Copy UPI ID"}
              </button>
            ) : null}
            {!openDirectAttempt.qrDataUrl ? (
              <button
                type="button"
                onClick={() => void startDirectUpi({ openApp: false })}
                disabled={busy}
                className="btn btn-secondary"
              >
                <QrCode aria-hidden className="h-4 w-4" />
                {busy
                  ? hi
                    ? "QR बन रहा है…"
                    : "Loading QR…"
                  : hi
                    ? "QR कोड दिखाएँ"
                    : "Show QR code"}
              </button>
            ) : null}
          </div>

          {openDirectAttempt.qrDataUrl ? (
            <div className="mt-3 flex flex-col items-start gap-3 rounded-lg border border-line bg-white p-3 sm:flex-row sm:items-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={openDirectAttempt.qrDataUrl}
                alt={hi ? "UPI भुगतान QR कोड" : "UPI payment QR code"}
                width={180}
                height={180}
                className="h-[180px] w-[180px] shrink-0 rounded bg-white"
              />
              <div className="text-xs leading-relaxed text-ink-soft">
                <p className="text-sm font-bold text-ink">
                  {hi ? "कंप्यूटर पर हैं या UPI ऐप नहीं खुला?" : "On a computer, or UPI app did not open?"}
                </p>
                <p className="mt-1">
                  {hi
                    ? "फ़ोन के किसी भी संगत UPI ऐप से यह QR स्कैन करें। राशि, प्राप्तकर्ता और रेफरेंस जाँचने के बाद ही भुगतान करें।"
                    : "Scan this QR with any compatible UPI app on your phone. Check the amount, payee and reference before paying."}
                </p>
                <p className="mt-1">
                  {hi
                    ? "या ऊपर दी UPI आईडी कॉपी करके अपने UPI ऐप में उसी राशि और रेफरेंस के साथ भुगतान करें।"
                    : "Or copy the UPI ID above and pay the exact amount with the same reference in your UPI app."}
                </p>
              </div>
            </div>
          ) : null}

          <ol className="mt-3 space-y-1 pl-5 text-xs leading-relaxed text-ink-soft list-decimal">
            <li>
              {hi
                ? "UPI ऐप में दी गई राशि और प्राप्तकर्ता की पुष्टि करें, फिर भुगतान अधिकृत करें।"
                : "Verify the amount and payee in your UPI app, then authorize the payment."}
            </li>
            <li>
              {hi
                ? "भुगतान के बाद UPI ऐप या SMS में दिखा UTR / UPI रेफरेंस नीचे दर्ज करें।"
                : "After paying, enter the UTR / UPI reference shown in your UPI app or SMS below."}
            </li>
            <li>
              {hi
                ? "भुगतान तब तक लंबित रहेगा जब तक दुकान SBI बैंक खाते में सही क्रेडिट की पुष्टि नहीं करती।"
                : "The payment stays pending until the shop verifies the exact credit in the SBI bank account."}
            </li>
          </ol>

          <form onSubmit={submitUtr} className="mt-4 space-y-2 border-t border-line pt-3">
            <label htmlFor="direct-upi-utr" className="form-label">
              {hi ? "UPI रेफरेंस (UTR / RRN) दर्ज करें" : "Enter UPI reference (UTR / RRN)"}
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="direct-upi-utr"
                value={utrInput}
                onChange={(event) => setUtrInput(event.target.value.toUpperCase())}
                className="form-control font-mono"
                placeholder={hi ? "जैसे 402312345678" : "e.g. 402312345678"}
                autoComplete="off"
                spellCheck={false}
                maxLength={64}
                disabled={utrBusy}
              />
              <button type="submit" className="btn btn-primary shrink-0" disabled={utrBusy}>
                {utrBusy
                  ? hi
                    ? "सेव हो रहा है…"
                    : "Saving…"
                  : hi
                    ? "रेफरेंस भेजें"
                    : "Submit reference"}
              </button>
            </div>
            <p className="text-[11px] leading-relaxed text-ink-soft">
              {hi
                ? "सिर्फ UPI रेफरेंस भेजने से भुगतान पूरा नहीं माना जाएगा — दुकान बैंक खाते में पैसे देखकर पुष्टि करेगी।"
                : "Submitting a reference does not mark this payment paid — the shop confirms it only after checking the bank account."}
            </p>
          </form>

          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <button
              type="button"
              onClick={cancelDirectUpi}
              disabled={cancelBusy}
              className="btn btn-secondary btn-sm"
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              {cancelBusy
                ? hi
                  ? "रद्द हो रहा है…"
                  : "Cancelling…"
                : hi
                  ? "यह प्रयास रद्द करें"
                  : "Cancel this attempt"}
            </button>
            <span className="text-[11px] text-ink-soft">
              {hi
                ? "भुगतान नहीं किया? प्रयास रद्द करें और बाद में फिर शुरू करें।"
                : "Did not pay? Cancel the attempt and start again later."}
            </span>
          </div>
        </div>
      ) : directUpiAvailable && selected ? (
        <>
          <button
            type="button"
            onClick={() => void startDirectUpi({ openApp: true })}
            disabled={busy}
            className="btn btn-primary mt-4 w-full"
          >
            <Smartphone className="h-4 w-4" aria-hidden="true" />
            {busy
              ? hi
                ? "सुरक्षित UPI भुगतान खुल रहा है…"
                : "Starting secure UPI payment…"
              : hi
                ? "अभी भुगतान करें"
                : "Pay Now"}
          </button>
          <p className="mt-2 text-xs leading-relaxed text-ink-soft">
            {hi
              ? `सीधा SBI UPI भुगतान ${formatINR(due)} — कोई तीसरा पेमेंट गेटवे नहीं। मोबाइल पर आपके फ़ोन में इंस्टॉल संगत UPI ऐप दिख सकते हैं (जैसे Google Pay, PhonePe, Paytm, BHIM)। उपलब्ध ऐप फ़ोन पर निर्भर करते हैं। डेस्कटॉप पर QR कोड और UPI आईडी विकल्प दिखेंगे। भुगतान के बाद इसी पेज पर UTR/RRN दर्ज करें।`
              : `Direct SBI UPI payment of ${formatINR(due)} — no third-party payment gateway. On mobile, your phone can show compatible installed UPI apps (for example Google Pay, PhonePe, Paytm or BHIM). Available apps depend on what is installed. On desktop, a QR code and copy-UPI-ID options are shown after you press Pay Now. After paying, submit the UTR/RRN on this page.`}
          </p>
          {publicUpiVpa ? (
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-canvas p-3 text-xs">
              <span className="text-ink-soft">
                {hi ? "प्राप्तकर्ता UPI आईडी:" : "Merchant UPI ID:"}{" "}
                <span className="break-all font-mono font-semibold text-ink">{publicUpiVpa}</span>
              </span>
              <button
                type="button"
                onClick={() => void copyUpiId(publicUpiVpa)}
                className="btn btn-secondary btn-sm"
              >
                <Copy aria-hidden className="h-3.5 w-3.5" />
                {copiedUpi
                  ? hi
                    ? "UPI आईडी कॉपी हो गई"
                    : "UPI ID copied"
                  : hi
                    ? "UPI आईडी कॉपी करें"
                    : "Copy UPI ID"}
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={() => setPayLater((value) => !value)}
            aria-expanded={payLater}
            aria-controls="pay-later-panel"
            className="btn btn-secondary mt-2 w-full"
          >
            <Clock className="h-4 w-4" aria-hidden="true" />
            {payLater
              ? hi
                ? "भुगतान विकल्प छिपाएँ"
                : "Hide pay-later details"
              : hi
                ? "मैं बाद में भुगतान करूँगा"
                : "I’ll pay later"}
          </button>

          {payLater ? (
            <div
              id="pay-later-panel"
              className="mt-3 rounded-lg border border-line bg-canvas p-4"
            >
              <p className="text-sm font-bold text-ink">
                {hi ? "अभी कोई भुगतान नहीं लिया जाएगा।" : "No payment is taken now."}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-ink-soft">
                {hi
                  ? `आपका कोटेशन स्वीकृत रहेगा और यह चरण खुला रहेगा। इसी लिंक से कभी भी ${formatINR(due)} का भुगतान कर सकते हैं।`
                  : `Your quotation stays approved and this milestone stays open. Return to this link any time to pay ${formatINR(due)}.`}
              </p>
              <ul className="mt-3 space-y-1.5 text-xs text-ink-soft">
                <li className="flex items-start gap-2">
                  <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-whatsapp-dark" aria-hidden="true" />
                  {hi
                    ? "भुगतान से पहले दुकान आपकी मंज़ूरी का इंतज़ार करती है।"
                    : "The shop waits for your approval before any charge."}
                </li>
                <li className="flex items-start gap-2">
                  <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0 text-whatsapp-dark" aria-hidden="true" />
                  {hi
                    ? "बाद में इसी कोटेशन लिंक से सीधे UPI द्वारा सुरक्षित भुगतान करें।"
                    : "Pay later securely by direct UPI from this same quotation link."}
                </li>
              </ul>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copyPaymentLink}
                  className="btn btn-secondary btn-sm"
                >
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  {copied
                    ? hi
                      ? "लिंक कॉपी हो गया"
                      : "Link copied"
                    : hi
                      ? "भुगतान लिंक कॉपी करें"
                      : "Copy payment link"}
                </button>
                <Link href="/account" className="btn btn-secondary btn-sm">
                  {hi ? "मेरा खाता" : "My account"}
                </Link>
              </div>
              {copied ? (
                <p role="status" className="mt-2 text-xs font-semibold text-whatsapp-dark">
                  {hi
                    ? "लिंक कॉपी हो गया — बाद में इसी लिंक से भुगतान करें।"
                    : "Link copied — come back to it when you are ready to pay."}
                </p>
              ) : null}
            </div>
          ) : null}

          <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-ink-soft">
            <ShieldCheck aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />
            {hi
              ? "UPI से भुगतान करें और UPI रेफरेंस दर्ज करें। दुकान बैंक खाते में पैसे देखकर भुगतान की पुष्टि करेगी।"
              : "Pay by UPI and enter the UPI reference. The shop confirms the payment only after checking the bank account."}
          </p>
        </>
      ) : (
        <div className="mt-3 rounded-lg border border-line bg-canvas p-4">
          <p className="text-sm leading-relaxed text-ink-soft">
            {hi
              ? "ऑनलाइन भुगतान अभी उपलब्ध नहीं है। आप बाद में भी भुगतान कर सकते हैं — दुकान से संपर्क करें या यह लिंक सुरक्षित रखें।"
              : "Online payment is not available right now. You can still pay later — contact the shop or keep this link and return when it is enabled."}
          </p>
          <button
            type="button"
            onClick={copyPaymentLink}
            className="btn btn-secondary btn-sm mt-3"
          >
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            {copied
              ? hi
                ? "लिंक कॉपी हो गया"
                : "Link copied"
              : hi
                ? "भुगतान लिंक कॉपी करें"
                : "Copy payment link"}
          </button>
        </div>
      )}

      {error ? (
        <p role="alert" className="mt-3 text-sm font-semibold text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
