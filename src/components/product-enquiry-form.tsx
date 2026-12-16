"use client";

import Link from "next/link";
import { useState } from "react";
import { CheckCircle2, MessageCircle } from "lucide-react";
import { buildWhatsAppUrl } from "@/lib/whatsapp";
import { useLocale } from "./locale-provider";

type CategoryOption = { id: string; name: string };

type Props = {
  whatsappNumber: string | null;
  businessName: string;
  categories: CategoryOption[];
};

export function ProductEnquiryForm({ whatsappNumber, businessName, categories }: Props) {
  const { locale } = useLocale();
  const hi = locale === "hi";
  const [customerName, setCustomerName] = useState("");
  const [customerMobile, setCustomerMobile] = useState("");
  const [deliveryLocation, setDeliveryLocation] = useState("");
  const [productName, setProductName] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [brand, setBrand] = useState("");
  const [spec, setSpec] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("");
  const [requirements, setRequirements] = useState("");
  const [status, setStatus] = useState<"idle" | "error" | "submitting" | "saved">("idle");
  const [error, setError] = useState("");
  const [reference, setReference] = useState<string | null>(null);
  const [errorField, setErrorField] = useState<
    "name" | "phone" | "location" | "product" | "quantity" | null
  >(null);

  const categoryName =
    categories.find((category) => category.id === categoryId)?.name ?? "";

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError("");
    setErrorField(null);

    if (customerName.trim().length < 2) {
      setStatus("error");
      setErrorField("name");
      setError(hi ? "कृपया अपना नाम लिखें।" : "Please enter your name.");
      return;
    }
    const digits = customerMobile.replace(/\D/g, "");
    if (digits.length < 10) {
      setStatus("error");
      setErrorField("phone");
      setError(hi ? "कृपया सही मोबाइल नंबर लिखें।" : "Please enter a valid 10-digit mobile number.");
      return;
    }
    if (deliveryLocation.trim().length < 2) {
      setStatus("error");
      setErrorField("location");
      setError(hi ? "कृपया डिलीवरी स्थान भरें।" : "Please enter the delivery location.");
      return;
    }
    if (!productName.trim()) {
      setStatus("error");
      setErrorField("product");
      setError(hi ? "कृपया सामान का नाम लिखें।" : "Please enter the product name.");
      return;
    }
    const qty = Number(quantity);
    if (!Number.isFinite(qty) || qty <= 0) {
      setStatus("error");
      setErrorField("quantity");
      setError(hi ? "कृपया सही मात्रा लिखें।" : "Please enter a valid quantity.");
      return;
    }

    setStatus("submitting");
    try {
      const response = await fetch("/api/enquiries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          enquiryType: "material",
          source: "home_enquiry_form",
          customer: {
            name: customerName.trim(),
            phone: digits,
            location: deliveryLocation.trim(),
          },
          categorySlug: categoryName || undefined,
          customerNote: requirements.trim() || null,
          language: locale,
          items: [
            {
              name: productName.trim(),
              brand: brand.trim() || null,
              variantLabel: spec.trim() || null,
              quantity: qty,
              unit: unit.trim() || "piece",
              notes: requirements.trim() || null,
            },
          ],
        }),
      });

      const data = (await response.json().catch(() => ({}))) as {
        reference?: string;
        error?: string;
      };
      if (!response.ok || !data.reference) {
        throw new Error(data.error || "Could not save your enquiry.");
      }

      setReference(data.reference);
      setStatus("saved");
    } catch (caught) {
      setStatus("error");
      setError(caught instanceof Error ? caught.message : "Could not save your enquiry.");
    }
  }

  const whatsappUrl = reference
    ? buildWhatsAppUrl(
        whatsappNumber,
        [
          hi
            ? `नमस्ते ${businessName}, मेरी पूछताछ संदर्भ संख्या ${reference} है:`
            : `Hello ${businessName}, my enquiry reference is ${reference}:`,
          `${hi ? "सामान" : "Product"}: ${productName.trim()}`,
          categoryName ? `${hi ? "श्रेणी" : "Category"}: ${categoryName}` : "",
          brand.trim() ? `${hi ? "ब्रांड" : "Brand"}: ${brand.trim()}` : "",
          spec.trim() ? `${hi ? "साइज़" : "Spec"}: ${spec.trim()}` : "",
          `${hi ? "मात्रा" : "Quantity"}: ${quantity}${unit.trim() ? ` ${unit.trim()}` : ""}`,
        ]
          .filter(Boolean)
          .join("\n"),
      )
    : null;

  const inputClass =
    "w-full rounded-lg border border-line bg-white px-3 py-2.5 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/15";

  if (status === "saved" && reference) {
    return (
      <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700" aria-hidden="true" />
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-emerald-800">
              {hi ? "पूछताछ दर्ज हो गई" : "Enquiry saved"}
            </p>
            <h3 className="mt-1 text-lg font-bold text-ink">
              {hi ? "संदर्भ संख्या:" : "Reference:"} <span className="font-mono">{reference}</span>
            </h3>
            <p className="mt-1.5 text-sm text-ink-soft">
              {hi
                ? "आपकी पूछताछ हमारे सिस्टम में सुरक्षित है। जल्द ही कोटेशन भेजा जाएगा।"
                : "Your enquiry is saved in our system. Our team will review and share a quotation."}
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Link href="/account" className="btn btn-primary">
                {hi ? "खाता देखें" : "Track in Account"}
              </Link>
              {whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn-secondary inline-flex items-center gap-2"
                >
                  <MessageCircle className="h-4 w-4" aria-hidden="true" />
                  {hi ? "WhatsApp पर भी भेजें" : "Also share on WhatsApp"}
                </a>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  setStatus("idle");
                  setReference(null);
                  setProductName("");
                  setRequirements("");
                }}
                className="btn btn-secondary"
              >
                {hi ? "नई पूछताछ" : "New enquiry"}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-2xl border border-line bg-white p-5 shadow-sm sm:p-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label htmlFor="enquiry-customer-name" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "आपका नाम" : "Your name"} <span className="text-danger">*</span>
          </label>
          <input
            id="enquiry-customer-name"
            value={customerName}
            onChange={(event) => setCustomerName(event.target.value)}
            placeholder={hi ? "जैसे: राजेश शर्मा" : "e.g. Rajesh Sharma"}
            aria-invalid={errorField === "name" || undefined}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="enquiry-customer-phone" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "मोबाइल नंबर" : "Mobile number"} <span className="text-danger">*</span>
          </label>
          <input
            id="enquiry-customer-phone"
            type="tel"
            value={customerMobile}
            onChange={(event) => setCustomerMobile(event.target.value)}
            placeholder={hi ? "10 अंकों का नंबर" : "10-digit mobile number"}
            aria-invalid={errorField === "phone" || undefined}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="enquiry-customer-location" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "शहर / डिलीवरी स्थान" : "City / delivery location"}{" "}
            <span className="text-danger">*</span>
          </label>
          <input
            id="enquiry-customer-location"
            value={deliveryLocation}
            onChange={(event) => setDeliveryLocation(event.target.value)}
            placeholder={hi ? "जैसे: गुरुग्राम, सेक्टर 45" : "e.g. Gurugram, Sector 45"}
            autoComplete="street-address"
            required
            aria-required="true"
            aria-invalid={errorField === "location" || undefined}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="enquiry-product" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "सामान या सेवा का नाम" : "Product or service name"} <span className="text-danger">*</span>
          </label>
          <input
            id="enquiry-product"
            value={productName}
            onChange={(event) => setProductName(event.target.value)}
            placeholder={hi ? "जैसे: सीमेंट, PVC पाइप, किचन इंटीरियर" : "e.g. Cement, PVC pipe, Kitchen interiors"}
            aria-invalid={errorField === "product" || undefined}
            aria-describedby={status === "error" && error ? "enquiry-form-error" : undefined}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="enquiry-category" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "श्रेणी" : "Category"}
          </label>
          <select id="enquiry-category" value={categoryId} onChange={(event) => setCategoryId(event.target.value)} className={inputClass}>
            <option value="">{hi ? "श्रेणी चुनें (ज़रूरी नहीं)" : "Choose category (optional)"}</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="enquiry-brand" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "ब्रांड" : "Brand"}
          </label>
          <input
            id="enquiry-brand"
            value={brand}
            onChange={(event) => setBrand(event.target.value)}
            placeholder={hi ? "जैसे: UltraTech" : "e.g. UltraTech"}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="enquiry-spec" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "साइज़ / रंग / डाइमेंशन" : "Size / Colour / Dimensions"}
          </label>
          <input
            id="enquiry-spec"
            value={spec}
            onChange={(event) => setSpec(event.target.value)}
            placeholder={hi ? "जैसे: 50kg, 4 inch" : "e.g. 50kg, 4 inch"}
            className={inputClass}
          />
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="enquiry-quantity" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "मात्रा" : "Quantity"} <span className="text-danger">*</span>
          </label>
          <input
            id="enquiry-quantity"
            type="number"
            min="1"
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            aria-invalid={errorField === "quantity" || undefined}
            aria-describedby={status === "error" && error ? "enquiry-form-error" : undefined}
            className={inputClass}
          />
        </div>
        <div>
          <label htmlFor="enquiry-unit" className="mb-1.5 block text-sm font-semibold text-ink">
            {hi ? "इकाई" : "Unit"}
          </label>
          <input
            id="enquiry-unit"
            value={unit}
            onChange={(event) => setUnit(event.target.value)}
            placeholder={hi ? "जैसे: बोरी, मीटर, sq.ft." : "e.g. bag, metre, sq.ft."}
            className={inputClass}
          />
        </div>
      </div>

      <div>
        <label htmlFor="enquiry-requirements" className="mb-1.5 block text-sm font-semibold text-ink">
          {hi ? "अतिरिक्त जानकारी" : "Additional requirements"}
        </label>
        <textarea
          id="enquiry-requirements"
          value={requirements}
          onChange={(event) => setRequirements(event.target.value)}
          rows={3}
          placeholder={hi ? "डिलीवरी, ब्रांड या प्रोजेक्ट जानकारी..." : "Delivery, brand or project details..."}
          className={inputClass}
        />
      </div>

      {status === "error" && error ? (
        <p
          id="enquiry-form-error"
          role="alert"
          className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger"
        >
          {error}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={status === "submitting"}
        className="inline-flex min-h-12 items-center justify-center gap-2 rounded-lg bg-primary px-5 text-sm font-bold text-white transition-colors hover:bg-primary-deep disabled:opacity-60"
      >
        {status === "submitting"
          ? hi
            ? "दर्ज हो रहा है..."
            : "Submitting..."
          : hi
            ? "पूछताछ भेजें"
            : "Submit Enquiry"}
      </button>
    </form>
  );
}
