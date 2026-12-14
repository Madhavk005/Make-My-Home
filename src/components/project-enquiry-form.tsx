"use client";

import Link from "next/link";
import { useState, type ChangeEvent, type FormEvent } from "react";
import {
  CheckCircle2,
  FileUp,
  MessageCircle,
  Paperclip,
  Trash2,
} from "lucide-react";
import { buildWhatsAppUrl } from "@/lib/whatsapp";
import { useEnquiry } from "./enquiry-provider";

type ServiceOption = {
  slug: string;
  name: string;
  categoryName?: string | null;
};

type AttachmentDraft = {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
};

type Props = {
  services?: ServiceOption[];
  defaultServiceSlug?: string;
  defaultServiceName?: string;
  defaultCategorySlug?: string;
  whatsappNumber?: string | null;
  businessName?: string | null;
  includeCartItems?: boolean;
  title?: string;
  subtitle?: string;
};

const PROPERTY_TYPES = [
  "Independent House / Plot",
  "Apartment / Flat",
  "Villa / Duplex",
  "Commercial / Office",
  "Retail / Showroom",
];

const BUDGET_RANGES = [
  "Under ₹2 Lakhs",
  "₹2 – ₹5 Lakhs",
  "₹5 – ₹15 Lakhs",
  "₹15 – ₹40 Lakhs",
  "Above ₹40 Lakhs",
];

const TIMELINES = [
  "Immediate (within 2 weeks)",
  "1 – 3 months",
  "3 – 6 months",
  "6+ months / Planning stage",
];

const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
]);

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      resolve(result.includes(",") ? result.split(",")[1] : result);
    };
    reader.onerror = () => reject(new Error("Could not read file."));
    reader.readAsDataURL(file);
  });
}

export function ProjectEnquiryForm({
  services = [],
  defaultServiceSlug = "",
  defaultServiceName = "",
  defaultCategorySlug = "",
  whatsappNumber = null,
  businessName = "Make My Home",
  includeCartItems = false,
  title = "Submit project enquiry",
  subtitle = "Share your project details and supporting drawings or photos to receive an itemized quotation.",
}: Props) {
  const { items } = useEnquiry();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [location, setLocation] = useState("");
  const [propertyType, setPropertyType] = useState("");
  const [serviceSlug, setServiceSlug] = useState(defaultServiceSlug);
  const [projectArea, setProjectArea] = useState("");
  const [expectedBudget, setExpectedBudget] = useState("");
  const [expectedTimeline, setExpectedTimeline] = useState("");
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState<AttachmentDraft[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [submittedRef, setSubmittedRef] = useState<string | null>(null);

  const selectedService = services.find((s) => s.slug === serviceSlug);
  const resolvedServiceName = selectedService?.name || defaultServiceName || "";

  async function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError("");
    const files = Array.from(event.target.files ?? []);
    if (attachments.length + files.length > 5) {
      setError("You can attach up to 5 files.");
      return;
    }

    const added: AttachmentDraft[] = [];
    for (const file of files) {
      if (!ALLOWED_TYPES.has(file.type)) {
        setError("Only JPG, PNG, WebP images and PDF files are supported.");
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        setError(`${file.name} exceeds the 2 MB per-file limit.`);
        return;
      }
      const dataBase64 = await readFileAsBase64(file);
      added.push({
        fileName: file.name,
        mimeType: file.type,
        sizeBytes: file.size,
        dataBase64,
      });
    }

    setAttachments((prev) => [...prev, ...added]);
    event.target.value = "";
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setSubmitting(true);

    try {
      const response = await fetch("/api/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enquiryType: "project",
          source: "web_project_form",
          customer: {
            name: name.trim(),
            phone: phone.trim(),
            email: email.trim() || undefined,
            location: location.trim() || undefined,
          },
          serviceSlug: serviceSlug || undefined,
          serviceName: resolvedServiceName || undefined,
          categorySlug: defaultCategorySlug || undefined,
          propertyType: propertyType || undefined,
          projectArea: projectArea.trim() || undefined,
          expectedBudget: expectedBudget || undefined,
          expectedTimeline: expectedTimeline || undefined,
          customerNote: description.trim(),
          items: includeCartItems ? items : [],
          attachments,
          language: "en",
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        reference?: string;
        error?: string;
      };

      if (!response.ok || !data.reference) {
        throw new Error(data.error || "Could not submit your enquiry.");
      }

      setSubmittedRef(data.reference);
    } catch (caught) {
      setError(
        caught instanceof Error ? caught.message : "Could not submit your enquiry.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const whatsappUrl =
    submittedRef && whatsappNumber
      ? buildWhatsAppUrl(
          whatsappNumber,
          [
            `Hello ${businessName || "Make My Home"}, I submitted project enquiry ${submittedRef}.`,
            resolvedServiceName ? `Service: ${resolvedServiceName}` : "",
            location ? `Location: ${location}` : "",
            projectArea ? `Area: ${projectArea}` : "",
          ]
            .filter(Boolean)
            .join("\n"),
        )
      : null;

  if (submittedRef) {
    return (
      <section className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-6 shadow-sm sm:p-8">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" aria-hidden="true" />
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-emerald-800">
              Enquiry Submitted
            </p>
            <h3 className="mt-1 text-xl font-bold text-ink">
              Reference: <span className="font-mono">{submittedRef}</span>
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-ink-soft">
              Your project requirement has been saved. Our team will review the scope and prepare a
              detailed quotation. You can track its status from your Account Dashboard.
            </p>
            <div className="mt-5 flex flex-wrap gap-3">
              <Link href="/account" className="btn-primary inline-flex min-h-11 items-center">
                View in My Account
              </Link>
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-secondary inline-flex min-h-11 items-center gap-2"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  Share on WhatsApp
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setSubmittedRef(null);
                  setDescription("");
                  setAttachments([]);
                }}
                className="btn-secondary inline-flex min-h-11 items-center"
              >
                Submit another enquiry
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const fieldClass =
    "min-h-11 w-full rounded-lg border border-line bg-white px-3 py-2 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/15";

  return (
    <section className="rounded-2xl border border-line bg-white p-6 shadow-sm sm:p-8">
      <h2 className="text-xl font-bold tracking-tight text-ink sm:text-2xl">{title}</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-ink-soft">{subtitle}</p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="prj-name" className="mb-1 block text-sm font-semibold text-ink">
              Full name <span className="text-danger">*</span>
            </label>
            <input
              id="prj-name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Ankit Sharma"
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="prj-phone" className="mb-1 block text-sm font-semibold text-ink">
              Mobile number <span className="text-danger">*</span>
            </label>
            <input
              id="prj-phone"
              type="tel"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="10-digit mobile number"
              className={fieldClass}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="prj-email" className="mb-1 block text-sm font-semibold text-ink">
              Email address
            </label>
            <input
              id="prj-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="prj-location" className="mb-1 block text-sm font-semibold text-ink">
              Project city / site address <span className="text-danger">*</span>
            </label>
            <input
              id="prj-location"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="e.g. Sector 56, Gurugram"
              className={fieldClass}
            />
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="prj-property" className="mb-1 block text-sm font-semibold text-ink">
              Property type
            </label>
            <select
              id="prj-property"
              value={propertyType}
              onChange={(e) => setPropertyType(e.target.value)}
              className={fieldClass}
            >
              <option value="">Select property type</option>
              {PROPERTY_TYPES.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="prj-service" className="mb-1 block text-sm font-semibold text-ink">
              Required service
            </label>
            {services.length > 0 ? (
              <select
                id="prj-service"
                value={serviceSlug}
                onChange={(e) => setServiceSlug(e.target.value)}
                className={fieldClass}
              >
                <option value="">General construction / multiple services</option>
                {services.map((svc) => (
                  <option key={svc.slug} value={svc.slug}>
                    {svc.name}
                  </option>
                ))}
              </select>
            ) : (
              <input
                id="prj-service"
                readOnly
                value={resolvedServiceName || "Custom project"}
                className={fieldClass}
              />
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          <div>
            <label htmlFor="prj-area" className="mb-1 block text-sm font-semibold text-ink">
              Approximate area
            </label>
            <input
              id="prj-area"
              value={projectArea}
              onChange={(e) => setProjectArea(e.target.value)}
              placeholder="e.g. 1,600 sq.ft."
              className={fieldClass}
            />
          </div>
          <div>
            <label htmlFor="prj-budget" className="mb-1 block text-sm font-semibold text-ink">
              Expected budget
            </label>
            <select
              id="prj-budget"
              value={expectedBudget}
              onChange={(e) => setExpectedBudget(e.target.value)}
              className={fieldClass}
            >
              <option value="">Select budget range</option>
              {BUDGET_RANGES.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="prj-timeline" className="mb-1 block text-sm font-semibold text-ink">
              Expected timeline
            </label>
            <select
              id="prj-timeline"
              value={expectedTimeline}
              onChange={(e) => setExpectedTimeline(e.target.value)}
              className={fieldClass}
            >
              <option value="">Select timeline</option>
              {TIMELINES.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="prj-desc" className="mb-1 block text-sm font-semibold text-ink">
            Project description & requirements <span className="text-danger">*</span>
          </label>
          <textarea
            id="prj-desc"
            required
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe rooms, scope of work, preferred material grade, or site conditions..."
            className="w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/15"
          />
        </div>

        <div>
          <label
            htmlFor="prj-files"
            className="mb-1.5 flex items-center gap-2 text-sm font-semibold text-ink"
          >
            <FileUp className="h-4 w-4 text-primary-deep" aria-hidden="true" />
            Supporting floor plans, drawings, or site photos (optional)
          </label>
          <input
            id="prj-files"
            type="file"
            multiple
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={handleFileChange}
            className="block w-full text-sm text-ink-soft file:mr-3 file:rounded-lg file:border file:border-line file:bg-sand file:px-3 file:py-2 file:text-xs file:font-semibold file:text-ink hover:file:bg-canvas"
          />
          <p className="mt-1 text-xs text-ink-soft">
            Up to 5 files (JPG, PNG, WebP, or PDF), max 2 MB each.
          </p>
          {attachments.length > 0 ? (
            <ul className="mt-2 space-y-1.5">
              {attachments.map((file, idx) => (
                <li
                  key={`${file.fileName}-${idx}`}
                  className="flex items-center justify-between rounded-lg border border-line bg-canvas px-3 py-1.5 text-xs"
                >
                  <span className="flex items-center gap-2 truncate">
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-ink-soft" aria-hidden="true" />
                    <span className="truncate font-medium text-ink">{file.fileName}</span>
                    <span className="text-ink-soft">
                      ({Math.max(1, Math.round(file.sizeBytes / 1024))} KB)
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((_, index) => index !== idx))
                    }
                    className="ml-2 text-ink-soft hover:text-danger"
                    aria-label={`Remove ${file.fileName}`}
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>

        {includeCartItems && items.length > 0 ? (
          <p className="rounded-lg border border-line bg-sand/60 px-3 py-2 text-xs text-ink">
            <strong>{items.length}</strong> material item(s) from your enquiry list will be
            attached to this project enquiry.
          </p>
        ) : null}

        {error ? (
          <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          className="btn-primary inline-flex min-h-12 w-full items-center justify-center disabled:opacity-60"
        >
          {submitting ? "Submitting enquiry..." : "Submit project enquiry"}
        </button>
      </form>
    </section>
  );
}
