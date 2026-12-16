import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, HelpCircle } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { getFaqs } from "@/lib/services-catalogue";

export const metadata: Metadata = {
  title: "Frequently Asked Questions — Make My Home",
  description:
    "Answers to common questions about home construction quotations, GST billing, YOUPI milestone payments, and project tracking on Make My Home.",
  alternates: { canonical: "/faq" },
};

export default async function FaqPage() {
  const faqs = await getFaqs();

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: faqs.map((faq) => ({
      "@type": "Question",
      name: faq.question,
      acceptedAnswer: {
        "@type": "Answer",
        text: faq.answer,
      },
    })),
  };

  return (
    <div className="bg-canvas">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <section className="border-b border-line bg-sand/40">
        <div className="container pb-10 pt-4">
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "FAQ" }]} />
          <p className="type-eyebrow mt-4">Support & Answers</p>
          <h1 className="type-h1 mt-3 text-ink">Frequently Asked Questions</h1>
          <p className="type-lead mt-3 max-w-2xl">
            Everything you need to know about submitting enquiries, reviewing versioned quotations,
            milestone payments, and project execution.
          </p>
        </div>
      </section>

      <div className="container section-sm">
        <div className="mx-auto max-w-3xl space-y-4">
          {faqs.map((faq) => (
            <details
              key={faq._id}
              className="group rounded-2xl border border-line bg-white p-5 shadow-sm open:border-primary/40"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-bold text-ink">
                <span className="flex items-center gap-2.5">
                  <HelpCircle className="h-4 w-4 shrink-0 text-primary-deep" aria-hidden="true" />
                  {faq.question}
                </span>
                <span className="text-xs font-semibold text-ink-soft group-open:hidden">+</span>
                <span className="hidden text-xs font-semibold text-ink-soft group-open:inline">−</span>
              </summary>
              <p className="mt-3 border-t border-line pt-3 text-sm leading-relaxed text-ink-soft">
                {faq.answer}
              </p>
            </details>
          ))}

          <div className="mt-8 rounded-2xl border border-line bg-sand/60 p-6 text-center">
            <h2 className="text-lg font-bold text-ink">Still have questions?</h2>
            <p className="mt-1 text-sm text-ink-soft">
              Reach out to our team or submit your project details directly.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <Link href="/contact" className="btn-secondary inline-flex min-h-11 items-center">
                Contact Us
              </Link>
              <Link href="/quote" className="btn-primary inline-flex min-h-11 items-center gap-2">
                Request a Quotation
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
