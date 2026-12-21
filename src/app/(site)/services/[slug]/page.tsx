import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  FileText,
  ListChecks,
  ShieldCheck,
  Sparkles,
  Tag,
} from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ProjectEnquiryForm } from "@/components/project-enquiry-form";
import { RichText } from "@/components/rich-text";
import { getSiteSettings } from "@/lib/catalogue";
import { formatINR } from "@/lib/format";
import { getLocale } from "@/lib/locale";
import { getServiceBySlug, getServices } from "@/lib/services-catalogue";
import { getSettingWhatsAppNumber } from "@/lib/settings";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const service = await getServiceBySlug(slug);
  if (!service) return { title: "Service not found" };
  return {
    title: service.seoTitle || service.name,
    description: service.seoDescription || service.shortDescription,
    alternates: { canonical: `/services/${service.slug}` },
  };
}

export default async function ServiceDetailPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const [service, allServices, settings, locale] = await Promise.all([
    getServiceBySlug(slug),
    getServices(),
    getSiteSettings().catch(() => null),
    getLocale(),
  ]);

  if (!service) notFound();

  const hi = locale === "hi";
  const related =
    service.relatedServices && service.relatedServices.length > 0
      ? service.relatedServices
      : allServices.filter((s) => s.slug !== service.slug).slice(0, 3);

  const serviceJsonLd = {
    "@context": "https://schema.org",
    "@type": "Service",
    name: service.name,
    description: service.shortDescription,
    provider: {
      "@type": "Organization",
      name: settings?.businessName || "Make My Home",
    },
    areaServed: "India",
  };

  const availabilityClass =
    service.availability === "available"
      ? "badge badge-whatsapp"
      : service.availability === "on_request"
        ? "badge badge-accent"
        : "badge border-danger/30 bg-danger-soft text-danger";

  return (
    <div className="bg-canvas">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(serviceJsonLd) }}
      />

      <section className="border-b border-line bg-sand/40">
        <div className="container pb-10 pt-4">
          <Breadcrumbs
            items={[
              { label: hi ? "सेवाएँ" : "Services", href: "/services" },
              { label: service.name },
            ]}
          />

          <div className="mt-5 flex flex-wrap items-center gap-2">
            {service.category?.name ? (
              <span className="badge badge-primary">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                {service.category.name}
              </span>
            ) : null}
            {service.subcategoryLabel ? (
              <span className="badge">{service.subcategoryLabel}</span>
            ) : null}
            <span className={availabilityClass}>
              {service.availability === "available"
                ? hi
                  ? "उपलब्ध"
                  : "Available"
                : service.availability === "on_request"
                  ? hi
                    ? "अनुरोध पर"
                    : "On request"
                  : hi
                    ? "अभी उपलब्ध नहीं"
                    : "Unavailable"}
            </span>
          </div>

          <h1 className="type-h1 mt-4 max-w-3xl text-ink">{service.name}</h1>
          <p className="type-lead mt-3 max-w-2xl">{service.shortDescription}</p>

          <dl className="mt-6 flex flex-wrap gap-2.5 text-sm">
            <div className="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 font-semibold text-ink">
              <Tag className="h-4 w-4 text-primary-deep" aria-hidden="true" />
              <dt className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-soft">
                {service.pricingMode === "fixed"
                  ? hi
                    ? "शुरुआती दर"
                    : "Fixed rate"
                  : hi
                    ? "अनुमानित"
                    : "Estimate"}
              </dt>
              <dd>
                {typeof service.basePrice === "number" && service.basePrice > 0
                  ? `${formatINR(service.basePrice)}${service.priceUnit ? ` / ${service.priceUnit}` : ""}`
                  : hi
                    ? "समीक्षा के बाद कोटेशन"
                    : "Quote after review"}
              </dd>
            </div>
            {service.estimatedDuration ? (
              <div className="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-ink">
                <Clock className="h-4 w-4 text-primary-deep" aria-hidden="true" />
                <dt className="text-xs font-semibold uppercase tracking-[0.06em] text-ink-soft">
                  {hi ? "अवधि" : "Duration"}
                </dt>
                <dd className="font-semibold">{service.estimatedDuration}</dd>
              </div>
            ) : null}
            <div className="inline-flex items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-ink">
              <ShieldCheck className="h-4 w-4 text-whatsapp-dark" aria-hidden="true" />
              <dd className="text-sm font-semibold">
                {hi ? "कोटेशन स्वीकृति तक कोई भुगतान नहीं" : "No payment until you approve"}
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="#enquiry" className="btn btn-primary btn-lg w-full sm:w-auto">
              {hi ? "इस सेवा के लिए पूछताछ करें" : "Enquire for this service"}
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link href="/services" className="btn btn-secondary btn-lg w-full sm:w-auto">
              {hi ? "सभी सेवाएँ" : "All services"}
            </Link>
          </div>
        </div>
      </section>

      <div className="container section-sm">
        <div className="grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
          <div className="space-y-6">
            <section className="surface p-6">
              <h2 className="type-h3 flex items-center gap-2 text-ink">
                <span className="grid h-8 w-8 place-items-center rounded-md bg-primary-soft text-primary-deep">
                  <ListChecks className="h-4 w-4" aria-hidden="true" />
                </span>
                {hi ? "मुख्य काम और डिलीवरेबल" : "Key features & deliverables"}
              </h2>
              {service.features?.length ? (
                <ul className="mt-4 space-y-3 text-sm text-ink">
                  {service.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-whatsapp-dark"
                        aria-hidden="true"
                      />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              ) : null}

              {service.description && service.description.length > 0 ? (
                <div className="mt-6 border-t border-line pt-5">
                  <RichText value={service.description} />
                </div>
              ) : null}
            </section>

            <section className="rounded-lg border border-whatsapp/25 bg-moss-soft p-6">
              <h3 className="flex items-center gap-2 text-base font-bold text-whatsapp-dark">
                <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                {hi
                  ? "पारदर्शी कोटेशन और सुरक्षित भुगतान"
                  : "Transparent quotation & milestone protection"}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                {hi
                  ? "पूछताछ के बाद आपको GST विवरण और भुगतान चरणों सहित आइटम-वार कोटेशन मिलेगा। कोटेशन देखकर स्वीकृत करने तक कोई भुगतान नहीं माँगा जाता।"
                  : "After submitting this enquiry, you will receive an itemized quotation with GST breakdown and payment milestones. No payment is requested until you review and approve the quotation."}
              </p>
              <div className="mt-4 flex flex-wrap gap-3">
                <Link
                  href="/how-it-works"
                  className="inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-whatsapp-dark hover:underline"
                >
                  {hi ? "कोटेशन प्रक्रिया समझें" : "See how the quotation workflow works"}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  href="/quote"
                  className="inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-whatsapp-dark hover:underline"
                >
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  {hi ? "कोटेशन अनुरोध" : "Request quotation"}
                </Link>
              </div>
            </section>

            {related.length > 0 ? (
              <section>
                <h2 className="type-h3 text-ink">{hi ? "संबंधित सेवाएँ" : "Related services"}</h2>
                <div className="mt-4 grid gap-3 sm:grid-cols-2">
                  {related.map((item) => (
                    <Link
                      key={item._id}
                      href={`/services/${encodeURIComponent(item.slug)}`}
                      className="surface group p-4 transition-colors hover:border-primary/40 hover:shadow-[var(--shadow-card)]"
                    >
                      <p className="badge badge-primary">
                        {item.category?.name || (hi ? "सेवा" : "Service")}
                      </p>
                      <p className="mt-2 font-bold text-ink transition-colors group-hover:text-primary-deep">
                        {item.name}
                      </p>
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-ink-soft">
                        {item.shortDescription}
                      </p>
                      <span className="mt-3 inline-flex items-center gap-1 text-xs font-bold text-link">
                        {hi ? "विवरण देखें" : "View details"}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </span>
                    </Link>
                  ))}
                </div>
              </section>
            ) : null}

            <Link href="/services" className="link-quiet inline-flex items-center gap-2">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              {hi ? "सभी सेवाओं पर वापस जाएँ" : "Back to all services"}
            </Link>
          </div>

          <div id="enquiry" className="scroll-mt-40">
            <ProjectEnquiryForm
              services={allServices.map((s) => ({ slug: s.slug, name: s.name }))}
              defaultServiceSlug={service.slug}
              defaultServiceName={service.name}
              defaultCategorySlug={service.category?.slug || ""}
              whatsappNumber={getSettingWhatsAppNumber(settings)}
              businessName={settings?.businessName}
              title={hi ? `${service.name} के लिए पूछताछ` : `Enquire for ${service.name}`}
              subtitle={
                hi
                  ? "अपना काम, क्षेत्रफल और साइट ड्रॉइंग भेजें — आइटम-वार कोटेशन पाएँ।"
                  : "Submit your project scope, area, and site drawings to receive an itemized quotation."
              }
            />
          </div>
        </div>
      </div>
    </div>
  );
}
