import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Clock, Sparkles } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { formatINR } from "@/lib/format";
import { getLocale } from "@/lib/locale";
import { getServices } from "@/lib/services-catalogue";

export const metadata: Metadata = {
  title: "Our Services — Home Construction, Renovation & Interiors",
  description:
    "Explore end-to-end home construction, structural renovation, interior design, electrical, plumbing, painting, and flooring services by Make My Home.",
  alternates: { canonical: "/services" },
};

export default async function ServicesPage({
  searchParams,
}: {
  searchParams: Promise<{ category?: string; pricing?: string }>;
}) {
  const [{ category: selectedCategory, pricing: selectedPricing }, services, locale] =
    await Promise.all([searchParams, getServices(), getLocale()]);

  const hi = locale === "hi";
  const categoryList = Array.from(
    new Set(
      services
        .map((s) => s.category?.name)
        .filter((name): name is string => Boolean(name)),
    ),
  );

  const filtered = services.filter((service) => {
    if (
      selectedCategory &&
      service.category?.name?.toLowerCase() !== selectedCategory.toLowerCase() &&
      service.category?.slug?.toLowerCase() !== selectedCategory.toLowerCase()
    ) {
      return false;
    }
    if (selectedPricing && service.pricingMode !== selectedPricing) {
      return false;
    }
    return true;
  });

  return (
    <div className="bg-canvas">
      <section className="border-b border-line bg-sand/40">
        <div className="container">
          <Breadcrumbs
            items={[
              { label: hi ? "होम" : "Home", href: "/" },
              { label: hi ? "हमारी सेवाएँ" : "Our Services" },
            ]}
            className="pt-2"
          />
          <div className="grid gap-6 pb-10 pt-5 lg:grid-cols-[1.15fr_auto] lg:items-end">
            <div>
              <p className="type-eyebrow">
                {hi ? "निर्माण, नवीनीकरण और इंटीरियर" : "Construction, Renovation & Interiors"}
              </p>
              <h1 className="type-h1 mt-3 max-w-[22ch] text-ink">
                {hi
                  ? "अपने घर के हर काम के लिए विश्वसनीय सेवाएँ"
                  : "Structured services for every stage of your home"}
              </h1>
              <p className="type-lead mt-3 max-w-2xl">
                {hi
                  ? "परियोजना की ज़रूरत भेजें, आइटम-वार कोटेशन पाएँ, ऑनलाइन स्वीकृत करें और सुरक्षित माइलस्टोन भुगतान से काम शुरू कराएँ।"
                  : "Submit your project requirements, review itemized quotations online, approve milestones, and track execution from confirmation to handover."}
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <Link href="/quote" className="btn-primary inline-flex min-h-12 items-center gap-2">
                {hi ? "कोटेशन माँगें" : "Request a Quotation"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link href="/categories" className="btn-secondary inline-flex min-h-12 items-center">
                {hi ? "निर्माण सामग्री देखें" : "Browse Materials"}
              </Link>
            </div>
          </div>
        </div>
      </section>

      <div className="container section-sm">
        {/* Category & pricing filters */}
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-xl border border-line bg-white p-4">
          <div className="flex flex-wrap gap-2">
            <Link
              href="/services"
              className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                !selectedCategory
                  ? "bg-primary text-white"
                  : "border border-line bg-canvas text-ink-soft hover:text-ink"
              }`}
            >
              All ({services.length})
            </Link>
            {categoryList.map((cat) => {
              const active = selectedCategory?.toLowerCase() === cat.toLowerCase();
              return (
                <Link
                  key={cat}
                  href={`/services?category=${encodeURIComponent(cat)}`}
                  className={`rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
                    active
                      ? "bg-primary text-white"
                      : "border border-line bg-canvas text-ink-soft hover:text-ink"
                  }`}
                >
                  {cat}
                </Link>
              );
            })}
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Link
              href={selectedCategory ? `/services?category=${encodeURIComponent(selectedCategory)}&pricing=quotation` : "/services?pricing=quotation"}
              className={`rounded-md px-2.5 py-1 font-semibold ${
                selectedPricing === "quotation" ? "bg-charcoal text-white" : "bg-sand text-ink"
              }`}
            >
              Quotation-based
            </Link>
            <Link
              href={selectedCategory ? `/services?category=${encodeURIComponent(selectedCategory)}&pricing=fixed` : "/services?pricing=fixed"}
              className={`rounded-md px-2.5 py-1 font-semibold ${
                selectedPricing === "fixed" ? "bg-charcoal text-white" : "bg-sand text-ink"
              }`}
            >
              Fixed starting rate
            </Link>
          </div>
        </div>

        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {filtered.map((service) => (
            <article
              key={service._id}
              className="flex flex-col justify-between rounded-2xl border border-line bg-white p-6 shadow-sm transition-colors hover:border-primary/40"
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-sand px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider text-primary-deep">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {service.category?.name || "Service"}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      service.pricingMode === "fixed"
                        ? "bg-emerald-50 text-emerald-800"
                        : "bg-amber-50 text-amber-900"
                    }`}
                  >
                    {service.pricingMode === "fixed" ? "Fixed pricing" : "Quotation-based"}
                  </span>
                </div>

                <h2 className="mt-4 text-xl font-bold tracking-tight text-ink">
                  <Link
                    href={`/services/${encodeURIComponent(service.slug)}`}
                    className="hover:text-primary-deep hover:underline"
                  >
                    {service.name}
                  </Link>
                </h2>
                {service.subcategoryLabel ? (
                  <p className="mt-1 text-xs font-semibold text-ink-soft">
                    {service.subcategoryLabel}
                  </p>
                ) : null}
                <p className="mt-3 text-sm leading-relaxed text-ink-soft">
                  {service.shortDescription}
                </p>

                {service.features?.length ? (
                  <ul className="mt-4 space-y-1.5 text-xs text-ink">
                    {service.features.slice(0, 3).map((feat) => (
                      <li key={feat} className="flex items-start gap-2">
                        <CheckCircle2
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-700"
                          aria-hidden="true"
                        />
                        <span>{feat}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
              </div>

              <div className="mt-6 border-t border-line pt-4">
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <div>
                    {typeof service.basePrice === "number" && service.basePrice > 0 ? (
                      <p className="font-bold text-ink">
                        From {formatINR(service.basePrice)}
                        {service.priceUnit ? (
                          <span className="text-xs font-normal text-ink-soft">
                            {" "}
                            / {service.priceUnit}
                          </span>
                        ) : null}
                      </p>
                    ) : (
                      <p className="font-semibold text-ink-soft">Custom BOQ quotation</p>
                    )}
                  </div>
                  {service.estimatedDuration ? (
                    <p className="inline-flex items-center gap-1 text-xs text-ink-soft">
                      <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                      {service.estimatedDuration}
                    </p>
                  ) : null}
                </div>
                <div className="mt-4 flex gap-2">
                  <Link
                    href={`/services/${encodeURIComponent(service.slug)}`}
                    className="btn-primary inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 text-xs"
                  >
                    View details & enquire
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}
