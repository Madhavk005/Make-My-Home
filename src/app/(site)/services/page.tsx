import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BadgeCheck, CheckCircle2, Clock, ShieldCheck, Sparkles } from "lucide-react";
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

  const steps = [
    { step: "01", title: hi ? "स्कोप भेजें" : "Share your scope", text: hi ? "काम का विवरण, क्षेत्रफल और फ़ोटो भेजें।" : "Send the work scope, area and site photos." },
    { step: "02", title: hi ? "कोटेशन पाएँ" : "Get an itemized quote", text: hi ? "GST सहित आइटम-वार कोटेशन ऑनलाइन।" : "Itemized rates with GST, reviewed by our team." },
    { step: "03", title: hi ? "स्वीकृत करें" : "Approve online", text: hi ? "कोटेशन स्वीकृत करें, फिर चरण-वार भुगतान करें।" : "Approve the quote, then pay milestones as work starts." },
    { step: "04", title: hi ? "प्रगति देखें" : "Track execution", text: hi ? "स्टेज अपडेट और रसीदें खाते में देखें।" : "Follow stage updates and receipts from your account." },
  ];

  return (
    <div className="bg-canvas">
      <section className="border-b border-line bg-sand/40">
        <div className="container pb-10 sm:pb-12">
          <Breadcrumbs
            items={[{ label: hi ? "हमारी सेवाएँ" : "Our Services" }]}
            className="pt-2"
          />

          <div className="grid gap-8 pt-5 lg:grid-cols-[1.12fr_0.88fr] lg:items-center lg:gap-12">
            <div>
              <p className="type-eyebrow">
                {hi ? "निर्माण, नवीनीकरण और इंटीरियर" : "Construction, renovation & interiors"}
              </p>
              <h1 className="type-h1 mt-3 max-w-[24ch] text-ink">
                {hi
                  ? "अपने घर के हर काम के लिए भरोसेमंद सेवाएँ"
                  : "Structured services for every stage of your home"}
              </h1>
              <p className="type-lead mt-4 max-w-2xl">
                {hi
                  ? "परियोजना की ज़रूरत भेजें, आइटम-वार कोटेशन पाएँ, ऑनलाइन स्वीकृत करें और सुरक्षित चरण-वार भुगतान से काम शुरू कराएँ।"
                  : "Submit your project requirements, review itemized quotations online, approve milestones, and track execution from confirmation to handover."}
              </p>

              <div className="mt-7 flex flex-wrap gap-3">
                <Link href="/quote" className="btn btn-primary btn-lg w-full sm:w-auto">
                  {hi ? "कोटेशन माँगें" : "Request a quotation"}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link href="/categories" className="btn btn-secondary btn-lg w-full sm:w-auto">
                  {hi ? "निर्माण सामग्री देखें" : "Browse materials"}
                </Link>
              </div>

              <ul className="mt-7 flex flex-wrap gap-x-5 gap-y-2.5 text-xs font-semibold text-ink-soft">
                <li className="inline-flex items-center gap-1.5">
                  <ShieldCheck className="h-4 w-4 text-whatsapp-dark" aria-hidden="true" />
                  {hi ? "सत्यापित पेशेवर" : "Verified professionals"}
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <BadgeCheck className="h-4 w-4 text-whatsapp-dark" aria-hidden="true" />
                  {hi ? "GST सहित पारदर्शी कोटेशन" : "Transparent GST quotes"}
                </li>
                <li className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 text-whatsapp-dark" aria-hidden="true" />
                  {hi ? "चरण-वार भुगतान" : "Milestone payments"}
                </li>
              </ul>
            </div>

            <aside className="surface p-5 sm:p-6">
              <p className="type-eyebrow no-rule">
                {hi ? "सेवा कैसे शुरू होती है" : "How your project starts"}
              </p>
              <ol className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
                {steps.map((item) => (
                  <li
                    key={item.step}
                    className="flex gap-3 rounded-lg border border-line bg-canvas/70 p-3"
                  >
                    <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary-soft font-mono text-[11px] font-bold text-primary-deep">
                      {item.step}
                    </span>
                    <div>
                      <p className="text-sm font-bold text-ink">{item.title}</p>
                      <p className="mt-0.5 text-xs leading-relaxed text-ink-soft">{item.text}</p>
                    </div>
                  </li>
                ))}
              </ol>
              <Link
                href="/how-it-works"
                className="mt-4 inline-flex min-h-10 items-center gap-1.5 text-sm font-bold text-link hover:text-link-hover hover:underline"
              >
                {hi ? "पूरी प्रक्रिया देखें" : "See the full workflow"}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </aside>
          </div>
        </div>
      </section>

      <div className="container section-sm">
        {/* Category & pricing filters */}
        <div className="surface flex flex-col gap-4 p-3.5 sm:p-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0">
            <Link href="/services" className={`chip shrink-0 ${!selectedCategory ? "chip-active" : ""}`}>
              {hi ? "सभी" : "All"}
              <span className="font-mono text-[10px] opacity-80">{services.length}</span>
            </Link>
            {categoryList.map((cat) => {
              const active = selectedCategory?.toLowerCase() === cat.toLowerCase();
              return (
                <Link
                  key={cat}
                  href={`/services?category=${encodeURIComponent(cat)}`}
                  className={`chip shrink-0 ${active ? "chip-active" : ""}`}
                >
                  {cat}
                </Link>
              );
            })}
          </div>

          <div className="flex shrink-0 items-center gap-2 text-xs">
            <Link
              href={
                selectedCategory
                  ? `/services?category=${encodeURIComponent(selectedCategory)}&pricing=quotation`
                  : "/services?pricing=quotation"
              }
              className={`chip shrink-0 !min-h-9 ${selectedPricing === "quotation" ? "chip-active" : ""}`}
            >
              {hi ? "कोटेशन आधारित" : "Quotation-based"}
            </Link>
            <Link
              href={
                selectedCategory
                  ? `/services?category=${encodeURIComponent(selectedCategory)}&pricing=fixed`
                  : "/services?pricing=fixed"
              }
              className={`chip shrink-0 !min-h-9 ${selectedPricing === "fixed" ? "chip-active" : ""}`}
            >
              {hi ? "निश्चित दर" : "Fixed rate"}
            </Link>
          </div>
        </div>

        <p className="mb-5 mt-6 text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">
          {hi
            ? `${filtered.length} सेवाएँ उपलब्ध`
            : `${filtered.length} ${filtered.length === 1 ? "service" : "services"} available`}
        </p>

        {filtered.length === 0 ? (
          <div className="surface p-8 text-center">
            <p className="font-display text-xl text-ink">
              {hi ? "इस फ़िल्टर में कोई सेवा नहीं मिली।" : "No services match this filter."}
            </p>
            <Link href="/services" className="btn btn-secondary mt-4">
              {hi ? "सभी सेवाएँ देखें" : "Show all services"}
            </Link>
          </div>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-3">
            {filtered.map((service) => (
              <article
                key={service._id}
                className="surface flex flex-col overflow-hidden transition-colors hover:border-primary/40 hover:shadow-[var(--shadow-card)]"
              >
                <div className="flex-1 p-5 sm:p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="badge badge-primary">
                      <Sparkles className="h-3 w-3" aria-hidden="true" />
                      {service.category?.name || (hi ? "सेवा" : "Service")}
                    </span>
                    <span className={`badge ${service.pricingMode === "fixed" ? "badge-whatsapp" : "badge-accent"}`}>
                      {service.pricingMode === "fixed"
                        ? hi
                          ? "निश्चित दर"
                          : "Fixed pricing"
                        : hi
                          ? "कोटेशन आधारित"
                          : "Quotation-based"}
                    </span>
                  </div>

                  <h2 className="mt-4 font-display text-xl font-medium leading-snug tracking-[-0.01em] text-ink">
                    <Link
                      href={`/services/${encodeURIComponent(service.slug)}`}
                      className="transition-colors hover:text-primary-deep"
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
                            className="mt-0.5 h-3.5 w-3.5 shrink-0 text-whatsapp-dark"
                            aria-hidden="true"
                          />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>

                <div className="border-t border-line bg-canvas px-5 py-4 sm:px-6">
                  <div className="flex flex-col gap-1.5 sm:flex-row sm:items-baseline sm:justify-between">
                    {typeof service.basePrice === "number" && service.basePrice > 0 ? (
                      <p className="text-sm font-bold text-ink">
                        {hi ? "शुरू" : "From"} {formatINR(service.basePrice)}
                        {service.priceUnit ? (
                          <span className="text-xs font-normal text-ink-soft">
                            {" "}
                            / {service.priceUnit}
                          </span>
                        ) : null}
                      </p>
                    ) : (
                      <p className="text-sm font-semibold text-ink-soft">
                        {hi ? "विवरण के बाद कोटेशन" : "Quotation after review"}
                      </p>
                    )}
                    {service.estimatedDuration ? (
                      <p className="inline-flex items-center gap-1 text-xs text-ink-soft">
                        <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                        {service.estimatedDuration}
                      </p>
                    ) : null}
                  </div>
                  <Link
                    href={`/services/${encodeURIComponent(service.slug)}`}
                    className="btn btn-secondary btn-sm mt-3 w-full"
                  >
                    {hi ? "विवरण देखें व पूछताछ करें" : "View details & enquire"}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
