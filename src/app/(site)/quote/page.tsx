import type { Metadata } from "next";
import { getSiteSettings } from "@/lib/catalogue";
import { getServices } from "@/lib/services-catalogue";
import { getSettingWhatsAppNumber } from "@/lib/settings";
import { QuotationRequest } from "@/components/quotation-request";

export const metadata: Metadata = {
  title: "Request a quotation",
  robots: { index: false, follow: true },
};

export default async function QuotePage() {
  const [settings, services] = await Promise.all([
    getSiteSettings().catch(() => null),
    getServices().catch(() => []),
  ]);

  return (
    <div className="flex justify-center px-4 py-12">
      <QuotationRequest
        whatsappNumber={getSettingWhatsAppNumber(settings)}
        phone={settings?.phone?.trim() || null}
        businessName={settings?.businessName?.trim() || null}
        services={services.map((s) => ({ slug: s.slug, name: s.name }))}
      />
    </div>
  );
}
