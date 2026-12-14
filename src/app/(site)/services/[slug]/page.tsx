import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, CheckCircle2, Clock, ShieldCheck, Tag } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { ProjectEnquiryForm } from "@/components/project-enquiry-form";
import { RichText } from "@/components/rich-text";
import { getSiteSettings } from "@/lib/catalogue";
import { formatINR } from "@/lib/format";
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
  const [service, allServices, settings] = await Promise.all([
    getServiceBySlug(slug),
    getServices(),
    getSiteSettings().catch(() => null),
  ]);

  if (!service) notFound();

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
              { label: "Home", href: "/" },
              { label: "Services", href: "/services" },
              { label: service.name },
            ]}
          />
          <div className="mt-5 flex flex-wrap items-center gap-2">
            {service.category?.name ? (
              <span className="rounded-full bg-white px-3 py-1 text-xs font-bold uppercase tracking-wider text-primary-deep border border-line">
                {service.category.name}
              </span>
            ) : null}
            {service.subcategoryLabel ? (
              <span className="rounded-full bg-white px-3 py-1 text-xs font-semibold text-ink-soft border border-line">
                {service.subcategoryLabel}
              </span>
            ) : null}
            <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800">
              {service.availability === "available"
                ? "Available"
                : service.availability === "on_request"
                  ? "On request"
                  : "Unavailable"}
            </span>
          </div>

          <h1 className="type-h1 mt-4 max-w-3xl text-ink">{service.name}</h1>
          <p className="type-lead mt-3 max-w-2xl">{service.shortDescription}</p>

          <div className="mt-6 flex flex-wrap gap-6 text-sm">
            <div className="flex items-center gap-2 font-semibold text-ink">
              <Tag className="h-4 w-4 text-primary-deep" aria-hidden="true" />
              {service.pricingMode === "fixed" ? "Fixed starting rate:" : "Indicative estimate:"}{" "}
              {typeof service.basePrice === "number" && service.basePrice > 0
                ? `${formatINR(service.basePrice)}${service.priceUnit ? ` / ${service.priceUnit}` : ""}`
                : "Custom quotation after review"}
            </div>
            {service.estimatedDuration ? (
              <div className="flex items-center gap-2 text-ink-soft">
                <Clock className="h-4 w-4 text-primary-deep" aria-hidden="true" />
                Estimated duration: <strong className="text-ink">{service.estimatedDuration}</strong>
              </div>
            ) : null}
          </div>
        </div>
      </section>

      <div className="container section-sm">
        <div className="grid gap-10 lg:grid-cols-[1.05fr_0.95fr] lg:items-start">
          <div className="space-y-8">
            <div className="rounded-2xl border border-line bg-white p-6 shadow-sm">
              <h2 className="text-lg font-bold text-ink">Key features & deliverables</h2>
              {service.features?.length ? (
                <ul className="mt-4 space-y-3 text-sm text-ink">
                  {service.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5">
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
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
            </div>

            <div className="rounded-2xl border border-line bg-sand/50 p-6">
              <h3 className="flex items-center gap-2 text-base font-bold text-ink">
                <ShieldCheck className="h-5 w-5 text-emerald-700" aria-hidden="true" />
                Transparent Quotation & Milestone Protection
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                After submitting this enquiry, you will receive an itemized quotation with GST
                breakdown and payment milestones. No payment is requested until you review and
                approve the quotation.
              </p>
              <Link href="/how-it-works" className="mt-3 inline-block text-sm font-bold text-link hover:underline">
                See how the quotation workflow works →
              </Link>
            </div>

            {related.length > 0 ? (
              <div>
                <h2 className="text-lg font-bold text-ink">Related services</h2>
                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                  {related.map((item) => (
                    <Link
                      key={item._id}
                      href={`/services/${encodeURIComponent(item.slug)}`}
                      className="rounded-xl border border-line bg-white p-4 transition-colors hover:border-primary"
                    >
                      <p className="text-xs font-semibold text-primary-deep">
                        {item.category?.name || "Service"}
                      </p>
                      <p className="mt-1 font-bold text-ink">{item.name}</p>
                      <p className="mt-1 line-clamp-2 text-xs text-ink-soft">
                        {item.shortDescription}
                      </p>
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}

            <Link href="/services" className="link-quiet inline-flex items-center gap-2">
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              Back to all services
            </Link>
          </div>

          <div>
            <ProjectEnquiryForm
              services={allServices.map((s) => ({ slug: s.slug, name: s.name }))}
              defaultServiceSlug={service.slug}
              defaultServiceName={service.name}
              defaultCategorySlug={service.category?.slug || ""}
              whatsappNumber={getSettingWhatsAppNumber(settings)}
              businessName={settings?.businessName}
              title={`Enquire for ${service.name}`}
              subtitle="Submit your project scope, area, and site drawings to receive an itemized quotation."
            />
          </div>
        </div>
      </div>
    </div>
  );
}
