import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  CreditCard,
  FileText,
  Hammer,
  Search,
  ShieldCheck,
} from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";

export const metadata: Metadata = {
  title: "How It Works — Make My Home",
  description:
    "Discover how Make My Home simplifies home construction, renovation, and interiors from project enquiry and itemized quotation to milestone payment and completion.",
  alternates: { canonical: "/how-it-works" },
};

const STEPS = [
  {
    step: "01",
    icon: Search,
    title: "Discover Services & Materials",
    body: "Explore turnkey construction, renovation, interior design services, or browse verified building materials by category and brand.",
  },
  {
    step: "02",
    icon: ClipboardList,
    title: "Submit Project Enquiry",
    body: "Share your property type, approximate area, expected budget, timeline, and supporting floor plans or site photos to receive a tracking reference.",
  },
  {
    step: "03",
    icon: FileText,
    title: "Receive Itemized Quotation",
    body: "Our sales & engineering team prepares a transparent itemized quotation with quantities, unit prices, GST, discounts, and milestone schedules.",
  },
  {
    step: "04",
    icon: ShieldCheck,
    title: "Review & Approve Online",
    body: "Inspect every line item and version in your review portal. Approve or request revisions before any payment checkout is unlocked.",
  },
  {
    step: "05",
    icon: CreditCard,
    title: "Pay Securely via UPI",
    body: "Complete full or milestone payments by direct SBI UPI with server-side verification against the bank account and official receipts.",
  },
  {
    step: "06",
    icon: Hammer,
    title: "Order Execution & Completion",
    body: "Track your order and project milestones (Order Confirmed → Planning → In Progress → Completed) directly from your customer dashboard.",
  },
];

export default function HowItWorksPage() {
  return (
    <div className="bg-canvas">
      <section className="border-b border-line bg-sand/40">
        <div className="container pb-10 pt-4">
          <Breadcrumbs items={[{ label: "Home", href: "/" }, { label: "How It Works" }]} />
          <p className="type-eyebrow mt-4">End-to-End Operating Model</p>
          <h1 className="type-h1 mt-3 max-w-2xl text-ink">
            Discover → Enquire → Quote → Approve → Pay → Complete
          </h1>
          <p className="type-lead mt-3 max-w-2xl">
            Every project follows a structured, auditable digital workflow so homeowners and
            property managers enjoy full price clarity and milestone accountability.
          </p>
        </div>
      </section>

      <div className="container section-sm">
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {STEPS.map((item) => {
            const Icon = item.icon;
            return (
              <article
                key={item.step}
                className="rounded-2xl border border-line bg-white p-6 shadow-sm"
              >
                <div className="flex items-center justify-between">
                  <span className="grid h-11 w-11 place-items-center rounded-lg bg-sand text-primary-deep">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span className="font-mono text-xs font-bold tracking-widest text-ink-soft">
                    STEP {item.step}
                  </span>
                </div>
                <h2 className="mt-4 text-lg font-bold text-ink">{item.title}</h2>
                <p className="mt-2 text-sm leading-relaxed text-ink-soft">{item.body}</p>
              </article>
            );
          })}
        </div>

        <section className="mt-12 rounded-2xl border border-line bg-white p-8 shadow-sm sm:flex sm:items-center sm:justify-between sm:gap-8">
          <div>
            <h2 className="flex items-center gap-2 text-xl font-bold text-ink">
              <CheckCircle2 className="h-5 w-5 text-emerald-700" aria-hidden="true" />
              Ready to plan your home project?
            </h2>
            <p className="mt-1.5 text-sm text-ink-soft">
              Submit your project requirements now or explore our construction & interior services.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap gap-3 sm:mt-0">
            <Link href="/quote" className="btn-primary inline-flex min-h-11 items-center gap-2">
              Submit Project Enquiry
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
            <Link href="/services" className="btn-secondary inline-flex min-h-11 items-center">
              Explore Services
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
