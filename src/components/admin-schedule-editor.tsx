"use client";

import { useCallback, useEffect, useState } from "react";
import { rupeesToPaise } from "@/lib/payment-core";

type Schedule = {
  id: string;
  sequence: number;
  label: string;
  amount: number;
  amountPaise: number;
  dueDate: string | null;
  status: "pending" | "paid" | "overdue" | "waived";
  /** Set only when this construction stage is open for payment. */
  enabledAt: string | null;
};

type Row = {
  label: string;
  amount: string;
  dueDate: string;
};

type Response = {
  quoteAmount: number | null;
  quoteAmountPaise: number;
  schedules: Schedule[];
  editable: boolean;
  error?: string;
};

function toRows(schedules: Schedule[], quoteAmount: number): Row[] {
  if (schedules.length > 0) {
    return schedules.map((schedule) => ({
      label: schedule.label,
      amount: (schedule.amountPaise / 100).toFixed(2),
      dueDate: schedule.dueDate ?? "",
    }));
  }
  return [
    {
      label: "Full quotation payment",
      amount: quoteAmount > 0 ? quoteAmount.toFixed(2) : "",
      dueDate: "",
    },
  ];
}

export function AdminScheduleEditor({
  enquiryId,
  quoteAmount,
}: {
  enquiryId: string;
  quoteAmount: number;
}) {
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [rows, setRows] = useState<Row[]>(() => toRows([], quoteAmount));
  const [editable, setEditable] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch(
        `/api/admin/schedules?enquiryId=${encodeURIComponent(enquiryId)}`,
        { cache: "no-store" },
      );
      const data = (await response.json()) as Response;
      if (!response.ok) throw new Error(data.error || "Could not load milestones.");
      setSchedules(data.schedules ?? []);
      setEditable(Boolean(data.editable));
      setRows(toRows(data.schedules ?? [], Number(data.quoteAmount ?? quoteAmount)));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not load milestones.");
    } finally {
      setLoading(false);
    }
  }, [enquiryId, quoteAmount]);

  useEffect(() => {
    const id = window.setTimeout(load, 0);
    return () => window.clearTimeout(id);
  }, [load]);

  function updateRow(index: number, patch: Partial<Row>) {
    setSaved(false);
    setRows((current) =>
      current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
    );
  }

  function addRow() {
    setSaved(false);
    setRows((current) => [...current, { label: "", amount: "", dueDate: "" }]);
  }

  function removeRow(index: number) {
    setSaved(false);
    setRows((current) => current.filter((_, rowIndex) => rowIndex !== index));
  }

  function totalPaise(): number {
    return rows.reduce((total, row) => {
      try {
        return total + rupeesToPaise(row.amount || "0");
      } catch {
        return total;
      }
    }, 0);
  }

  async function save() {
    setSaving(true);
    setError("");
    setSaved(false);

    try {
      const payload = rows.map((row) => {
        let amountPaise: number;
        try {
          amountPaise = rupeesToPaise(row.amount);
        } catch {
          throw new Error(`Enter a valid amount for "${row.label || "milestone"}".`);
        }
        return {
          label: row.label.trim(),
          amountPaise,
          dueDate: row.dueDate || null,
        };
      });

      const response = await fetch("/api/admin/schedules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enquiryId, schedules: payload }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        schedules?: Schedule[];
      };
      if (!response.ok) throw new Error(data.error || "Could not save milestones.");

      setSchedules(data.schedules ?? []);
      setRows(toRows(data.schedules ?? [], quoteAmount));
      setSaved(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save milestones.");
    } finally {
      setSaving(false);
    }
  }

  async function toggleEnabled(schedule: Schedule) {
    setTogglingId(schedule.id);
    setError("");
    setSaved(false);
    try {
      const response = await fetch(
        `/api/admin/schedules/${encodeURIComponent(schedule.id)}/enable`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enquiryId, enabled: schedule.enabledAt === null }),
        },
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        schedule?: Schedule;
      };
      if (!response.ok || !data.schedule) {
        throw new Error(data.error || "Could not update the payment stage.");
      }
      setSchedules((current) =>
        current.map((item) => (item.id === schedule.id ? (data.schedule as Schedule) : item)),
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the payment stage.");
    } finally {
      setTogglingId(null);
    }
  }

  function stageBadge(schedule: Schedule) {
    if (schedule.status === "paid") return <span className="badge bg-green-lt">Paid</span>;
    if (schedule.status === "waived") return <span className="badge bg-secondary-lt">Waived</span>;
    return schedule.enabledAt ? (
      <span className="badge bg-blue-lt">Open for payment</span>
    ) : (
      <span className="badge bg-warning-lt">Not opened</span>
    );
  }

  if (loading) {
    return (
      <div className="card mb-3">
        <div className="card-body text-secondary">Loading payment milestones…</div>
      </div>
    );
  }

  const quoteAmountPaise = Math.round(quoteAmount * 100);
  const total = totalPaise();
  const difference = quoteAmountPaise - total;

  return (
    <div className="card mb-3">
      <div className="card-body">
        <h3 className="card-title">Payment milestones</h3>
        <p className="text-secondary">
          Split the approved quotation into construction stages. The milestones must add up to
          the full approved amount.
        </p>

        {!editable ? (
          <p className="text-secondary mt-3 mb-0">
            The split is locked because a payment is open or settled. It cannot be changed while
            money is in flight. You can still open the next construction stage below.
          </p>
        ) : (
          <>
            <div className="table-responsive mt-3">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th style={{ width: 40 }}>#</th>
                    <th>Milestone</th>
                    <th style={{ width: 170 }}>Amount (₹)</th>
                    <th style={{ width: 170 }}>Due date</th>
                    <th style={{ width: 60 }} />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <tr key={index}>
                      <td>{index + 1}</td>
                      <td>
                        <input
                          className="form-control"
                          value={row.label}
                          onChange={(event) => updateRow(index, { label: event.target.value })}
                          placeholder="Booking advance"
                        />
                      </td>
                      <td>
                        <input
                          className="form-control"
                          inputMode="decimal"
                          value={row.amount}
                          onChange={(event) => updateRow(index, { amount: event.target.value })}
                          placeholder="50000.00"
                        />
                      </td>
                      <td>
                        <input
                          type="date"
                          className="form-control"
                          value={row.dueDate}
                          onChange={(event) => updateRow(index, { dueDate: event.target.value })}
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost-danger"
                          onClick={() => removeRow(index)}
                          disabled={rows.length === 1}
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="d-flex flex-wrap align-items-center gap-3 mt-3">
              <button type="button" className="btn btn-secondary" onClick={addRow}>
                Add milestone
              </button>
              <span className="text-secondary">
                Total: <strong>₹{(total / 100).toFixed(2)}</strong> of ₹{quoteAmount.toFixed(2)}
              </span>
              <span className={difference === 0 ? "text-success" : "text-danger"}>
                {difference === 0
                  ? "Matches the quotation"
                  : difference > 0
                    ? `₹${(difference / 100).toFixed(2)} unallocated`
                    : `₹${(Math.abs(difference) / 100).toFixed(2)} over the quotation`}
              </span>
            </div>

            <button
              type="button"
              className="btn btn-primary mt-3"
              onClick={save}
              disabled={saving || difference !== 0}
            >
              {saving ? "Saving…" : "Save milestones"}
            </button>
          </>
        )}

        {schedules.length > 0 ? (
          <div className="mt-4">
            <h4 className="card-title">Construction stages</h4>
            <p className="text-secondary">
              A customer can only pay a stage that is open. The first stage opens automatically;
              open each later stage when the work actually reaches it.
            </p>
            <div className="table-responsive">
              <table className="table table-sm">
                <thead>
                  <tr>
                    <th>#</th>
                    <th>Milestone</th>
                    <th className="text-end">Amount</th>
                    <th>Due</th>
                    <th>State</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((schedule) => {
                    const settled = schedule.status === "paid" || schedule.status === "waived";
                    return (
                      <tr key={schedule.id}>
                        <td>{schedule.sequence}</td>
                        <td>{schedule.label}</td>
                        <td className="text-end tabular-nums">₹{schedule.amount.toFixed(2)}</td>
                        <td>{schedule.dueDate ?? "—"}</td>
                        <td>{stageBadge(schedule)}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => toggleEnabled(schedule)}
                            disabled={settled || togglingId === schedule.id}
                          >
                            {togglingId === schedule.id
                              ? "Saving…"
                              : schedule.enabledAt
                                ? "Close stage"
                                : "Open stage"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {error ? <p role="alert" className="text-danger mt-3 mb-0">{error}</p> : null}
        {saved ? <p className="text-success mt-3 mb-0">Milestones saved.</p> : null}
      </div>
    </div>
  );
}
