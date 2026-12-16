import Link from "next/link";
import {
  ArrowRight,
  Clock,
  CreditCard,
  Headset,
  Landmark,
  Mail,
  MapPin,
  MessageCircle,
  Phone,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { getSiteSettings, getTopLevelCategories } from "@/lib/catalogue";
import { categoryHref } from "@/lib/categories";
import { getLocale } from "@/lib/locale";
import { getSettingWhatsAppNumber, localizedSetting } from "@/lib/settings";
import { buildWhatsAppUrl } from "@/lib/whatsapp";
import { LanguageSwitch } from "./language-switch";
import { ContactActions } from "./contact-actions";

export async function SiteFooter() {
  const [settings, categories, locale] = await Promise.all([
    getSiteSettings().catch(() => null),
    getTopLevelCategories().catch(() => []),
    getLocale(),
  ]);

  const hi = locale === "hi";
  const businessName = settings?.businessName?.trim() || "Make My Home";
  const year = new Date().getFullYear();
  const phone = settings?.phone?.trim() || null;
  const whatsappNumber = getSettingWhatsAppNumber(settings);
  const whatsappHelpUrl = buildWhatsAppUrl(
    whatsappNumber,
    hi
      ? `नमस्ते ${businessName}, मुझे सामग्री चुनने में मदद चाहिए।`
      : `Hello ${businessName}, I need help choosing materials.`,
  );
  const footerNote = localizedSetting(settings, "footerNote", locale);
  const serviceArea = localizedSetting(settings, "serviceArea", locale);
  const address = localizedSetting(settings, "address", locale);
  const openingHours = localizedSetting(settings, "openingHours", locale);

  const filteredCategories = categories.filter((category) => {
    const slug = category.slug?.toLowerCase() ?? "";
    const name = category.name?.toLowerCase() ?? "";
    return slug !== "material" && name !== "material" && name !== "सामग्री";
  });

  const serviceLinks = [
    { label: hi ? "सभी सेवाएँ" : "All Services", href: "/services" },
    { label: hi ? "घर निर्माण" : "Home Construction", href: "/services/complete-home-construction" },
    { label: hi ? "पूर्ण नवीनीकरण" : "Home Renovation", href: "/services/full-home-structural-renovation" },
    { label: hi ? "मॉड्यूलर किचन" : "Modular Kitchen", href: "/services/modular-kitchen-wardrobe-interiors" },
    { label: hi ? "इंटीरियर डिज़ाइन" : "Interior Design", href: "/services/living-bedroom-interior-design" },
    { label: hi ? "कोटेशन माँगें" : "Request Quotation", href: "/quote" },
  ];

  const supportLinks = [
    { label: hi ? "कस्टमर केयर" : "Customer Care", href: "/#customer-care" },
    ...(phone ? [{ label: hi ? "कॉल करें" : "Call Us", href: `tel:${phone.replace(/[^\d+]/g, "")}` }] : []),
    ...(whatsappHelpUrl
      ? [{ label: hi ? "WhatsApp करें" : "WhatsApp Us", href: whatsappHelpUrl }]
      : []),
    { label: hi ? "सामान सूची" : "Enquiry List", href: "/enquiry" },
    { label: hi ? "संपर्क" : "Contact Us", href: "/contact" },
    { label: hi ? "सेवा क्षेत्र" : "Delivery & Service Area", href: "/delivery" },
  ];

  const companyLinks = [
    { label: hi ? "हमारे बारे में" : "About Us", href: "/about" },
    { label: hi ? "कैसे काम करता है" : "How It Works", href: "/how-it-works" },
    { label: hi ? "सामान्य प्रश्न" : "Frequently Asked Questions", href: "/faq" },
    { label: hi ? "मेरा खाता" : "Customer Dashboard", href: "/account" },
    { label: hi ? "नियम व शर्तें" : "Terms & Conditions", href: "/terms" },
    { label: hi ? "गोपनीयता नीति" : "Privacy Policy", href: "/privacy" },
  ];

  const paymentMethods = [
    { label: "UPI", icon: Smartphone },
    { label: hi ? "कार्ड" : "Cards", icon: CreditCard },
    { label: hi ? "नेटबैंकिंग" : "Netbanking", icon: Landmark },
    { label: hi ? "दुकान पर भुगतान" : "Pay at store", icon: ShieldCheck },
  ];

  return (
    <footer className="no-print mt-auto bg-charcoal text-surface">
      {/* Customer care CTA */}
      <div className="relative overflow-hidden border-b border-surface/10 bg-primary">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-10 -top-16 h-48 w-48 rounded-full bg-white/10 blur-2xl"
        />
        <div className="container relative flex flex-col gap-5 py-7 sm:flex-row sm:items-center sm:justify-between sm:py-8">
          <div className="flex items-start gap-3">
            <span className="hidden h-11 w-11 shrink-0 place-items-center rounded-lg bg-white/15 text-white sm:grid">
              <Headset className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-white/75">
                {hi ? "हमारी टीम आपके साथ" : "We are here to help"}
              </p>
              <h2 className="mt-1 text-lg font-bold text-white sm:text-xl">
                {hi ? "सही सामग्री चुनने में मदद चाहिए?" : "Need help finding the right material?"}
              </h2>
              <p className="mt-1 text-sm text-white/80">
                {hi
                  ? "सामग्री, कीमत, डिलीवरी या सेवा — सीधे बात करें।"
                  : "Talk to our team about materials, prices, delivery or services."}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-3">
            {phone ? (
              <a
                href={`tel:${phone.replace(/[^\d+]/g, "")}`}
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-white px-5 text-sm font-bold text-primary-deep transition-colors hover:bg-canvas"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                {hi ? "कस्टमर केयर कॉल करें" : "Call Customer Care"}
              </a>
            ) : null}
            {whatsappHelpUrl ? (
              <a
                href={whatsappHelpUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-moss-soft px-5 text-sm font-bold text-whatsapp-dark transition-colors hover:bg-white"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                {hi ? "WhatsApp पूछताछ" : "WhatsApp Enquiry"}
              </a>
            ) : null}
          </div>
        </div>
      </div>

      <div className="container">
        <div className="grid gap-8 py-10 sm:grid-cols-2 lg:grid-cols-[1.35fr_1fr_1fr_1fr_1fr] lg:gap-8 lg:py-14">
          {/* Brand */}
          <div className="sm:col-span-2 lg:col-span-1">
            <Link href="/" className="inline-flex items-center gap-3" aria-label={businessName}>
              <span
                aria-hidden="true"
                className="grid h-11 w-11 place-items-center rounded-md bg-surface text-primary-deep shadow-[inset_0_-3px_0_var(--color-accent)]"
              >
                <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M3 10.5 12 3l9 7.5" />
                  <path d="M5 9.5V21h14V9.5" />
                  <path d="M9 21v-6h6v6" stroke="var(--color-accent)" />
                </svg>
              </span>
              <span className="font-display text-2xl font-medium tracking-[-0.02em] text-surface">
                {businessName}
              </span>
            </Link>
            <p className="mt-1 text-[11px] font-bold uppercase tracking-[0.16em] text-accent">
              Build Better. Live Better.
            </p>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-surface/70">
              {footerNote ||
                (hi
                  ? "निर्माण सामग्री, घर बनाने के उत्पाद और पेशेवर सेवाओं के लिए आपका भरोसेमंद ठिकाना।"
                  : "Your trusted destination for construction materials, home-building products and professional services.")}
            </p>

            <div className="mt-5">
              <ContactActions
                phone={phone}
                whatsappNumber={whatsappNumber}
                businessName={businessName}
                className="[&_a]:!min-h-10 [&_a]:!rounded-md [&_a]:!px-4 [&_a]:!text-xs"
              />
            </div>

            {settings?.instagram || settings?.facebook ? (
              <div className="mt-5 flex flex-wrap gap-2">
                {settings?.instagram ? (
                  <a
                    href={settings.instagram}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center rounded-full border border-surface/20 px-3 text-[11px] font-bold uppercase tracking-[0.1em] text-surface/70 transition-colors hover:border-surface/40 hover:text-surface"
                  >
                    Instagram
                  </a>
                ) : null}
                {settings?.facebook ? (
                  <a
                    href={settings.facebook}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex min-h-9 items-center rounded-full border border-surface/20 px-3 text-[11px] font-bold uppercase tracking-[0.1em] text-surface/70 transition-colors hover:border-surface/40 hover:text-surface"
                  >
                    Facebook
                  </a>
                ) : null}
              </div>
            ) : null}

            <div className="mt-6">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-accent">
                {hi ? "भाषा" : "Language"}
              </p>
              <LanguageSwitch tone="dark" />
            </div>
          </div>

          {/* Shop by category */}
          <details className="group" open>
            <summary className="flex cursor-pointer list-none items-center justify-between border-b border-surface/10 pb-3 text-sm font-bold uppercase tracking-[0.12em] text-accent sm:cursor-default sm:border-0 sm:pb-0 [&::-webkit-details-marker]:hidden">
              {hi ? "श्रेणी से खरीदें" : "Shop by category"}
              <span className="text-surface/60 transition-transform group-open:rotate-180 sm:hidden">▾</span>
            </summary>
            <ul className="mt-4 space-y-2">
              {filteredCategories.slice(0, 6).map((category) => (
                <li key={category._id}>
                  <Link
                    href={categoryHref(category.path)}
                    className="flex min-h-9 items-center text-sm text-surface/70 transition-colors hover:text-surface"
                  >
                    {category.name}
                  </Link>
                </li>
              ))}
              <li>
                <Link
                  href="/categories"
                  className="inline-flex min-h-9 items-center gap-1.5 text-sm font-bold text-accent transition-colors hover:text-surface"
                >
                  {hi ? "सभी श्रेणियाँ" : "All categories"}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              </li>
            </ul>
          </details>

          {/* Professional services */}
          <details className="group" open>
            <summary className="flex cursor-pointer list-none items-center justify-between border-b border-surface/10 pb-3 text-sm font-bold uppercase tracking-[0.12em] text-accent sm:cursor-default sm:border-0 sm:pb-0 [&::-webkit-details-marker]:hidden">
              {hi ? "पेशेवर सेवाएँ" : "Professional services"}
              <span className="text-surface/60 transition-transform group-open:rotate-180 sm:hidden">▾</span>
            </summary>
            <ul className="mt-4 space-y-2">
              {serviceLinks.map((link) => (
                <li key={link.label}>
                  <Link
                    href={link.href}
                    className="flex min-h-9 items-center text-sm text-surface/70 transition-colors hover:text-surface"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>

          {/* Support */}
          <details className="group" open>
            <summary className="flex cursor-pointer list-none items-center justify-between border-b border-surface/10 pb-3 text-sm font-bold uppercase tracking-[0.12em] text-accent sm:cursor-default sm:border-0 sm:pb-0 [&::-webkit-details-marker]:hidden">
              {hi ? "सहायता" : "Support"}
              <span className="text-surface/60 transition-transform group-open:rotate-180 sm:hidden">▾</span>
            </summary>
            <ul className="mt-4 space-y-2">
              {supportLinks.map((link) => (
                <li key={link.label}>
                  <Link
                    href={link.href}
                    className="flex min-h-9 items-center text-sm text-surface/70 transition-colors hover:text-surface"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>

          {/* Company */}
          <details className="group" open>
            <summary className="flex cursor-pointer list-none items-center justify-between border-b border-surface/10 pb-3 text-sm font-bold uppercase tracking-[0.12em] text-accent sm:cursor-default sm:border-0 sm:pb-0 [&::-webkit-details-marker]:hidden">
              {hi ? "कंपनी" : "Company"}
              <span className="text-surface/60 transition-transform group-open:rotate-180 sm:hidden">▾</span>
            </summary>
            <ul className="mt-4 space-y-2">
              {companyLinks.map((link) => (
                <li key={link.label}>
                  <Link
                    href={link.href}
                    className="flex min-h-9 items-center text-sm text-surface/70 transition-colors hover:text-surface"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </details>
        </div>

        {/* Verified contact details */}
        {(phone || settings?.email || address || openingHours || serviceArea) ? (
          <div className="border-t border-surface/10 py-6">
            <div className="grid gap-3 text-sm text-surface/70 sm:grid-cols-2 lg:grid-cols-4">
              {phone ? (
                <a href={`tel:${phone.replace(/[^\d+]/g, "")}`} className="flex min-h-9 items-center gap-2 transition-colors hover:text-surface">
                  <Phone className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  {phone}
                </a>
              ) : null}
              {settings?.email ? (
                <a href={`mailto:${settings.email}`} className="flex min-h-9 items-center gap-2 break-all transition-colors hover:text-surface">
                  <Mail className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  {settings.email}
                </a>
              ) : null}
              {openingHours ? (
                <div className="flex items-start gap-2">
                  <Clock className="mt-1 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <span className="leading-relaxed">{openingHours}</span>
                </div>
              ) : null}
              {address ? (
                <div className="flex items-start gap-2">
                  <MapPin className="mt-1 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <span className="leading-relaxed">{address}</span>
                </div>
              ) : null}
              {serviceArea ? (
                <p className="flex items-start gap-2 sm:col-span-2 lg:col-span-4">
                  <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                  <span>
                    {hi ? "सेवा क्षेत्र: " : "Service area: "}
                    {serviceArea}
                  </span>
                </p>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Payments */}
        <div className="border-t border-surface/10 py-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {paymentMethods.map((method) => (
                <span
                  key={method.label}
                  className="inline-flex min-h-8 items-center gap-1.5 rounded-full border border-surface/15 bg-surface/5 px-3 text-[11px] font-bold text-surface/80"
                >
                  <method.icon className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                  {method.label}
                </span>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-surface/55">
              {hi
                ? "ऑनलाइन भुगतान केवल स्वीकृत कोटेशन पर सुरक्षित गेटवे से।"
                : "Online payment on approved quotations only, via a secure gateway."}
            </p>
          </div>
        </div>
      </div>

      {/* Bottom strip */}
      <div className="border-t border-surface/10">
        <div className="container flex flex-col gap-3 py-5 text-[11px] text-surface/60 lg:flex-row lg:items-center lg:justify-between">
          <p>© {year} {businessName}. {hi ? "जानकारी बदल सकती है।" : "Information may change."}</p>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/terms" className="transition-colors hover:text-surface">
              {hi ? "नियम व शर्तें" : "Terms"}
            </Link>
            <Link href="/privacy" className="transition-colors hover:text-surface">
              {hi ? "गोपनीयता नीति" : "Privacy"}
            </Link>
            <p className="max-w-xl sm:text-right">
              {hi
                ? "दिखाई गई कीमतें सिर्फ़ अनुमान हैं। पक्की कीमत, स्टॉक और डिलीवरी दुकानदार से पूछें।"
                : "Prices shown are indicative. Confirm final price, stock and delivery with the shop."}
            </p>
          </div>
        </div>
      </div>
    </footer>
  );
}
