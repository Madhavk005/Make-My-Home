"use client";

import { useState } from "react";

type SettingsProps = {
  allowPublicSignUp: boolean;
  envValue: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
  quotationDefaults: {
    defaultGstPercent: number;
    defaultValidityDays: number;
    defaultTerms: string;
  };
};

export function AdminSettings(initial: SettingsProps) {
  const [allowPublicSignUp, setAllowPublicSignUp] = useState(initial.allowPublicSignUp);
  const [gstPercent, setGstPercent] = useState(String(initial.quotationDefaults.defaultGstPercent));
  const [validityDays, setValidityDays] = useState(
    String(initial.quotationDefaults.defaultValidityDays),
  );
  const [terms, setTerms] = useState(initial.quotationDefaults.defaultTerms);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [meta, setMeta] = useState({
    updatedBy: initial.updatedBy,
    updatedAt: initial.updatedAt,
  });

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allowPublicSignUp,
          quotationDefaults: {
            defaultGstPercent: Number(gstPercent),
            defaultValidityDays: Number(validityDays),
            defaultTerms: terms,
          },
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        registration?: {
          allowPublicSignUp: boolean;
          updatedBy: string | null;
          updatedAt: string | null;
        };
        quotationDefaults?: SettingsProps["quotationDefaults"];
      };
      if (!response.ok) throw new Error(data.error || "Could not save settings.");
      if (data.registration) {
        setAllowPublicSignUp(data.registration.allowPublicSignUp);
        setMeta({
          updatedBy: data.registration.updatedBy,
          updatedAt: data.registration.updatedAt,
        });
      }
      if (data.quotationDefaults) {
        setGstPercent(String(data.quotationDefaults.defaultGstPercent));
        setValidityDays(String(data.quotationDefaults.defaultValidityDays));
        setTerms(data.quotationDefaults.defaultTerms);
      }
      setNotice("Settings saved.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save settings.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={save} className="card mb-3">
      <div className="card-header">
        <h3 className="card-title">Platform settings</h3>
      </div>
      <div className="card-body">
        <div className="mb-4">
          <label className="form-check form-switch">
            <input
              className="form-check-input"
              type="checkbox"
              checked={allowPublicSignUp}
              onChange={(event) => setAllowPublicSignUp(event.target.checked)}
            />
            <span className="form-check-label">Allow public customer sign-up</span>
          </label>
          <p className="text-secondary small mt-1 mb-0">
            On by default so customers can create their own accounts. When off, new
            self-registration is paused while existing customers and admins can still sign in.
            Environment default: <code>{initial.envValue ?? "not set"}</code>.
          </p>
        </div>

        <h4 className="mb-2">Quotation defaults</h4>
        <div className="row g-3">
          <div className="col-md-3">
            <label htmlFor="settings-gst" className="form-label">
              Default GST %
            </label>
            <input
              id="settings-gst"
              type="number"
              min={0}
              max={100}
              step="0.01"
              className="form-control"
              value={gstPercent}
              onChange={(event) => setGstPercent(event.target.value)}
              required
            />
          </div>
          <div className="col-md-3">
            <label htmlFor="settings-validity" className="form-label">
              Default validity (days)
            </label>
            <input
              id="settings-validity"
              type="number"
              min={1}
              max={365}
              step="1"
              className="form-control"
              value={validityDays}
              onChange={(event) => setValidityDays(event.target.value)}
              required
            />
          </div>
          <div className="col-12">
            <label htmlFor="settings-terms" className="form-label">
              Default quotation terms & conditions
            </label>
            <textarea
              id="settings-terms"
              className="form-control"
              rows={4}
              value={terms}
              onChange={(event) => setTerms(event.target.value)}
              required
            />
          </div>
        </div>

        {error ? <p role="alert" className="text-danger mt-3 mb-0">{error}</p> : null}
        {notice ? <p role="status" className="text-success mt-3 mb-0">{notice}</p> : null}
        <div className="d-flex flex-wrap items-center gap-3 mt-4">
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? "Saving…" : "Save settings"}
          </button>
          {meta.updatedAt ? (
            <span className="text-secondary small">
              Last updated {new Date(meta.updatedAt).toLocaleString("en-IN")}
              {meta.updatedBy ? ` by ${meta.updatedBy}` : ""}
            </span>
          ) : null}
        </div>
      </div>
    </form>
  );
}
