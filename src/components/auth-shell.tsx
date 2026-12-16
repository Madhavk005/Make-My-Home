import Link from "next/link";
import { ClipboardCheck, MessageCircle, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { getLocale } from "@/lib/locale";

/**
 * Shared frame for the customer account pages (sign in, sign up, password
 * reset). Gives the forms a branded, trustworthy backdrop on desktop while
 * staying a single readable column on phones.
 */
export async function AuthShell({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  const hi = locale === "hi";

  const benefits = [
    {
      icon: ClipboardCheck,
      title: hi ? "पूछताछ और कोटेशन एक जगह" : "Enquiries and quotations in one place",
      body: hi
        ? "अपनी हर सूची, कोटेशन और स्थिति को खाते में ट्रैक करें।"
        : "Track every list, quotation and status from your account.",
    },
    {
      icon: ShieldCheck,
      title: hi ? "भुगतान और रसीदें सुरक्षित" : "Payments and receipts, kept safe",
      body: hi
        ? "सत्यापित भुगतान की रसीदें कभी भी देखें या प्रिंट करें।"
        : "View or print receipts for every verified payment.",
    },
    {
      icon: MessageCircle,
      title: hi ? "WhatsApp पर तेज़ फ़ॉलो-अप" : "Faster follow-up on WhatsApp",
      body: hi
        ? "दुकानदार आपकी पूछताछ के नए अपडेट सीधे भेज सकता है।"
        : "The shop can send updates on your enquiry directly.",
    },
  ];

  return (
    <section className="paper-texture border-b border-line">
      <div className="container section-sm">
        <div className="mx-auto grid max-w-4xl overflow-hidden rounded-lg border border-line bg-surface shadow-[var(--shadow-lift)] lg:grid-cols-[0.85fr_1.15fr]">
          <aside className="relative hidden flex-col justify-between gap-8 overflow-hidden bg-charcoal p-8 text-surface lg:flex">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-primary/30 blur-2xl"
            />
            <div className="relative">
              <Link href="/" className="inline-flex items-center gap-2.5">
                <span className="grid h-9 w-9 place-items-center rounded-md bg-primary text-white">
                  <svg
                    viewBox="0 0 24 24"
                    className="h-5 w-5"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M3 10.5 12 3l9 7.5" />
                    <path d="M5 9.5V21h14V9.5" />
                    <path d="M9 21v-6h6v6" />
                  </svg>
                </span>
                <span className="text-base font-extrabold tracking-tight">Make My Home</span>
              </Link>
              <p className="type-eyebrow mt-8 text-accent">{hi ? "ग्राहक खाता" : "Customer account"}</p>
              <h2 className="mt-3 font-display text-2xl font-medium leading-tight tracking-tight">
                {hi ? "आपका घर, आपका हिसाब — एक जगह।" : "Your home, your records — in one place."}
              </h2>
            </div>

            <ul className="relative space-y-4">
              {benefits.map((benefit) => (
                <li key={benefit.title} className="flex gap-3">
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-surface/10 text-accent">
                    <benefit.icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div>
                    <p className="text-sm font-bold text-surface">{benefit.title}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-surface/65">{benefit.body}</p>
                  </div>
                </li>
              ))}
            </ul>

            <p className="relative text-xs text-surface/60">
              {hi ? "सवाल है? " : "Questions? "}
              <Link href="/contact" className="font-semibold text-surface underline underline-offset-4">
                {hi ? "संपर्क करें" : "Contact us"}
              </Link>
            </p>
          </aside>

          <div className="p-6 sm:p-9">{children}</div>
        </div>
      </div>
    </section>
  );
}
