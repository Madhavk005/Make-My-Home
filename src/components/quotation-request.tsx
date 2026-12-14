"use client";

import { ProjectEnquiryForm } from "./project-enquiry-form";

type QuotationRequestProps = {
  whatsappNumber: string | null;
  phone: string | null;
  businessName: string | null;
  services?: Array<{ slug: string; name: string }>;
};

export function QuotationRequest({
  whatsappNumber,
  businessName,
  services = [],
}: QuotationRequestProps) {
  return (
    <div className="w-full max-w-2xl">
      <ProjectEnquiryForm
        services={services}
        whatsappNumber={whatsappNumber}
        businessName={businessName}
        includeCartItems
        title="Request a project quotation"
        subtitle="Submit your construction, renovation, interior, or bulk material requirements directly into our system. You will receive a tracking reference immediately."
      />
    </div>
  );
}
