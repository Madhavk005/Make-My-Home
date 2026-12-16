"use client";

import { useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import type { QuotationRecord } from "@/lib/quotations";

type LineDraft = {
  itemType: "service" | "material" | "labour" | "other";
  description: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  taxRatePercent: string;
};

type QuotationDefaults = {
  defaultGstPercent: number;
  defaultValidityDays: number;
  defaultTerms: string;
};

type Props = {
  enquiryId: string;
  quotation: QuotationRecord | null;
  defaultReply?: string | null;
  defaults?: QuotationDefaults;
  onSaved: () => Promise<void> | void;
};

function formatINR(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

function defaultValidityDate(days = 15): string {
  const date = new Date();
  date.setDate(date.getDate() + Math.max(1, Math.round(days)));
  return date.toISOString().slice(0, 10);
}

function percentLabel(value: number): string {
  return String(value).replace(/\.00$/, "");
}

export function AdminQuotationBuilder({
  enquiryId,
  quotation,
  defaultReply,
  defaults,
  onSaved,
}: Props) {
  const defaultGstPercent = defaults?.defaultGstPercent ?? 18;
  const defaultValidityDays = defaults?.defaultValidityDays ?? 15;
  const initialLines: LineDraft[] = quotation?.currentVersion?.items.length
    ? quotation.currentVersion.items.map((item) => ({
        itemType: item.itemType,
        description: item.description,
        quantity: String(item.quantity),
        unit: item.unit,
        unitPrice: (item.unitPricePaise / 100).toFixed(2),
        taxRatePercent: (item.taxRateBps / 100).toFixed(2).replace(/\.00$/, ""),
      }))
    : [
        {
          itemType: "service",
          description: "",
          quantity: "1",
          unit: "project",
          unitPrice: "",
          taxRatePercent: percentLabel(defaultGstPercent),
        },
      ];

  const [lines, setLines] = useState<LineDraft[]>(initialLines);
  const [discountRupees, setDiscountRupees] = useState(
    quotation?.currentVersion
      ? (quotation.currentVersion.discountPaise / 100).toFixed(2)
      : "0",
  );
  const [additionalRupees, setAdditionalRupees] = useState(
    quotation?.currentVersion
      ? (quotation.currentVersion.additionalChargesPaise / 100).toFixed(2)
      : "0",
  );
  const [validUntil, setValidUntil] = useState(
    quotation?.validUntil ??
      (quotation ? "" : defaultValidityDate(defaultValidityDays)),
  );
  const [noExpiry, setNoExpiry] = useState(Boolean(quotation && !quotation.validUntil));
  const [customerMessage, setCustomerMessage] = useState(
    quotation?.currentVersion?.customerMessage ?? defaultReply ?? "",
  );
  const [paymentTerms, setPaymentTerms] = useState(
    quotation?.currentVersion?.paymentTerms ??
      "Milestone-based payment via YOUPI UPI or full advance upon approval.",
  );
  const [termsAndConditions, setTermsAndConditions] = useState(
    quotation?.currentVersion?.termsAndConditions ??
      defaults?.defaultTerms ??
      "1. Quotation is valid until the stated validity date.\n2. Work begins after initial milestone confirmation.",
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const preview = useMemo(() => {
    let subtotalPaise = 0;
    let taxPaise = 0;

    for (const line of lines) {
      const qty = Number(line.quantity) || 0;
      const unitPaise = Math.round((Number(line.unitPrice) || 0) * 100);
      const bps = Math.round((Number(line.taxRatePercent) || 0) * 100);
      const lineSub = Math.max(0, Math.round(qty * unitPaise));
      const lineTax = Math.max(0, Math.round((lineSub * bps) / 10000));
      subtotalPaise += lineSub;
      taxPaise += lineTax;
    }

    const discountPaise = Math.max(0, Math.round((Number(discountRupees) || 0) * 100));
    const additionalPaise = Math.max(0, Math.round((Number(additionalRupees) || 0) * 100));
    const totalPaise = Math.max(0, subtotalPaise + taxPaise + additionalPaise - discountPaise);

    return { subtotalPaise, taxPaise, discountPaise, additionalPaise, totalPaise };
  }, [lines, discountRupees, additionalRupees]);

  function addLine() {
    setLines((prev) => [
      ...prev,
      {
        itemType: "service",
        description: "",
        quantity: "1",
        unit: "unit",
        unitPrice: "",
        taxRatePercent: percentLabel(defaultGstPercent),
      },
    ]);
  }

  function updateLine(index: number, patch: Partial<LineDraft>) {
    setLines((prev) =>
      prev.map((row, i) => (i === index ? { ...row, ...patch } : row)),
    );
  }

  function removeLine(index: number) {
    if (lines.length <= 1) return;
    setLines((prev) => prev.filter((_, i) => i !== index));
  }

  async function submitQuotation() {
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const response = await fetch(`/api/admin/enquiries/${enquiryId}/quotation`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: lines.map((line) => ({
            itemType: line.itemType,
            description: line.description,
            quantity: Number(line.quantity),
            unit: line.unit,
            unitPrice: line.unitPrice || 0,
            taxRatePercent: Number(line.taxRatePercent || 0),
          })),
          discountRupees: discountRupees || 0,
          additionalChargesRupees: additionalRupees || 0,
          validUntil: noExpiry
            ? null
            : validUntil || defaultValidityDate(defaultValidityDays),
          customerMessage,
          paymentTerms,
          termsAndConditions,
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        quotation?: QuotationRecord;
        error?: string;
      };
      if (!response.ok) {
        throw new Error(data.error || "Could not save quotation version.");
      }

      setSuccess(
        `Saved ${data.quotation?.quotationNumber ?? "quotation"} (v${
          data.quotation?.currentVersion?.versionNumber ?? 1
        }) and sent to customer.`,
      );
      await onSaved();
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not save quotation version.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="card mb-3">
      <div className="card-body">
        <div className="d-flex flex-wrap justify-content-between align-items-center gap-2 mb-3">
          <div>
            <h3 className="card-title mb-0">
              Itemized Quotation Builder{" "}
              {quotation ? `· ${quotation.quotationNumber}` : ""}
            </h3>
            {quotation ? (
              <p className="text-secondary mb-0 mt-1">
                Status: <strong>{quotation.status}</strong>
                {quotation.currentVersion
                  ? ` · Current: v${quotation.currentVersion.versionNumber}`
                  : ""}
                {quotation.customerDecision
                  ? ` · Customer ${quotation.customerDecision}`
                  : ""}
              </p>
            ) : null}
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={addLine}>
            <Plus size={14} className="me-1" /> Add line item
          </button>
        </div>

        <div className="table-responsive mb-3">
          <table className="table table-sm align-middle">
            <thead>
              <tr>
                <th>Type</th>
                <th>Description</th>
                <th style={{ width: 90 }}>Qty</th>
                <th style={{ width: 90 }}>Unit</th>
                <th style={{ width: 120 }}>Unit Price (₹)</th>
                <th style={{ width: 90 }}>GST %</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.map((line, index) => (
                <tr key={index}>
                  <td>
                    <select
                      className="form-select form-select-sm"
                      value={line.itemType}
                      onChange={(e) =>
                        updateLine(index, {
                          itemType: e.target.value as LineDraft["itemType"],
                        })
                      }
                    >
                      <option value="service">Service</option>
                      <option value="material">Material</option>
                      <option value="labour">Labour</option>
                      <option value="other">Other</option>
                    </select>
                  </td>
                  <td>
                    <input
                      className="form-control form-control-sm"
                      value={line.description}
                      onChange={(e) => updateLine(index, { description: e.target.value })}
                      placeholder="Scope or material item..."
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0.001"
                      step="any"
                      className="form-control form-control-sm"
                      value={line.quantity}
                      onChange={(e) => updateLine(index, { quantity: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      className="form-control form-control-sm"
                      value={line.unit}
                      onChange={(e) => updateLine(index, { unit: e.target.value })}
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      className="form-control form-control-sm"
                      value={line.unitPrice}
                      onChange={(e) => updateLine(index, { unitPrice: e.target.value })}
                      placeholder="0.00"
                    />
                  </td>
                  <td>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      className="form-control form-control-sm"
                      value={line.taxRatePercent}
                      onChange={(e) =>
                        updateLine(index, { taxRatePercent: e.target.value })
                      }
                    />
                  </td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-sm btn-ghost-danger"
                      onClick={() => removeLine(index)}
                      disabled={lines.length <= 1}
                      aria-label="Remove item"
                    >
                      <Trash2 size={14} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="row g-3 mb-3">
          <div className="col-sm-4">
            <label className="form-label">Discount (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="form-control"
              value={discountRupees}
              onChange={(e) => setDiscountRupees(e.target.value)}
            />
          </div>
          <div className="col-sm-4">
            <label className="form-label">Additional Charges (₹)</label>
            <input
              type="number"
              min="0"
              step="0.01"
              className="form-control"
              value={additionalRupees}
              onChange={(e) => setAdditionalRupees(e.target.value)}
            />
          </div>
          <div className="col-sm-4">
            <label className="form-label">Valid Until</label>
            <input
              type="date"
              className="form-control"
              value={validUntil}
              disabled={noExpiry}
              onChange={(e) => setValidUntil(e.target.value)}
            />
            <label className="form-check mt-2">
              <input
                type="checkbox"
                className="form-check-input"
                checked={noExpiry}
                onChange={(e) => setNoExpiry(e.target.checked)}
              />
              <span className="form-check-label">No expiry</span>
            </label>
            {!validUntil && !noExpiry ? (
              <p className="form-hint mb-0">
                Defaults to {defaultValidityDays} days after issue.
              </p>
            ) : null}
          </div>
        </div>

        <div className="row g-3 mb-3">
          <div className="col-md-6">
            <label className="form-label">Customer Message</label>
            <textarea
              rows={2}
              className="form-control"
              value={customerMessage}
              onChange={(e) => setCustomerMessage(e.target.value)}
              placeholder="Summary message shown at top of quotation..."
            />
          </div>
          <div className="col-md-6">
            <label className="form-label">Payment Terms</label>
            <textarea
              rows={2}
              className="form-control"
              value={paymentTerms}
              onChange={(e) => setPaymentTerms(e.target.value)}
            />
          </div>
        </div>

        <div className="mb-3">
          <label className="form-label">Terms & Conditions</label>
          <textarea
            rows={2}
            className="form-control"
            value={termsAndConditions}
            onChange={(e) => setTermsAndConditions(e.target.value)}
          />
        </div>

        <div className="card bg-light mb-3">
          <div className="card-body py-2 px-3 d-flex flex-wrap justify-content-between gap-3">
            <span>Subtotal: <strong>{formatINR(preview.subtotalPaise)}</strong></span>
            <span>GST: <strong>{formatINR(preview.taxPaise)}</strong></span>
            <span>Charges: <strong>{formatINR(preview.additionalPaise)}</strong></span>
            <span>Discount: <strong>−{formatINR(preview.discountPaise)}</strong></span>
            <span className="h4 mb-0">
              Total Payable: <strong>{formatINR(preview.totalPaise)}</strong>
            </span>
          </div>
        </div>

        {error ? <p role="alert" className="text-danger mb-2">{error}</p> : null}
        {success ? <p role="status" className="text-success mb-2">{success}</p> : null}

        <button
          type="button"
          onClick={submitQuotation}
          disabled={saving}
          className="btn btn-primary"
        >
          {saving
            ? "Saving version…"
            : quotation
              ? "Issue Revised Quotation Version"
              : "Create & Send Quotation"}
        </button>

        {quotation && quotation.versions.length > 0 ? (
          <div className="mt-4 pt-3 border-top">
            <h4 className="h5 mb-2">Version Audit History</h4>
            <ul className="list-unstyled mb-0 small text-secondary">
              {quotation.versions.map((ver) => (
                <li key={ver.id} className="mb-1">
                  <strong>v{ver.versionNumber}</strong> · {formatINR(ver.totalPaise)} ·{" "}
                  <span>{ver.status}</span> · {new Date(ver.createdAt).toLocaleString()}
                  {ver.createdBy ? ` · by ${ver.createdBy}` : ""}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}
