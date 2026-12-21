import "server-only";

import { cache } from "react";
import {
  faqsQuery,
  projectShowcasesQuery,
  serviceBySlugQuery,
  servicesQuery,
  testimonialsQuery,
} from "./queries";
import { isSanityConfigured, sanityFetch } from "./sanity";
import type {
  FaqItem,
  ProjectShowcaseItem,
  ServiceItem,
  TestimonialItem,
} from "./types";

const DEFAULT_SERVICES: ServiceItem[] = [
  {
    _id: "svc-complete-home-construction",
    name: "Complete Home Construction",
    slug: "complete-home-construction",
    category: { name: "Construction", slug: "construction" },
    subcategoryLabel: "Turnkey Residential Construction",
    shortDescription:
      "End-to-end residential home construction with structural engineering, transparent BOQ pricing, and milestone-based execution.",
    features: [
      "Architectural & structural planning support",
      "IS-standard steel, cement, and masonry execution",
      "Itemized quotation with stage-wise payment milestones",
      "Dedicated site supervision and progress updates",
    ],
    estimatedDuration: "6–12 months (depending on built-up area)",
    pricingMode: "quotation",
    basePrice: 1750,
    priceUnit: "sq.ft.",
    availability: "available",
    featured: true,
    order: 10,
  },
  {
    _id: "svc-structural-renovation",
    name: "Full Home & Structural Renovation",
    slug: "full-home-structural-renovation",
    category: { name: "Renovation", slug: "renovation" },
    subcategoryLabel: "Residential Remodelling & Extensions",
    shortDescription:
      "Transform existing residences with structural strengthening, layout reconfiguration, waterproofing, and modern finishes.",
    features: [
      "Site inspection & structural feasibility review",
      "Demolition, masonry, and beam/column retrofitting",
      "Plumbing, electrical, and waterproofing upgrades",
      "Transparent versioned quotation before work starts",
    ],
    estimatedDuration: "6–14 weeks",
    pricingMode: "quotation",
    basePrice: 950,
    priceUnit: "sq.ft.",
    availability: "available",
    featured: true,
    order: 20,
  },
  {
    _id: "svc-modular-kitchen-interiors",
    name: "Modular Kitchen & Wardrobe Interiors",
    slug: "modular-kitchen-wardrobe-interiors",
    category: { name: "Interior Design", slug: "interior-design" },
    subcategoryLabel: "Kitchen & Modular Furniture",
    shortDescription:
      "Custom BWP-grade modular kitchens, wardrobes, and storage units tailored for Indian homes with factory-finished precision.",
    features: [
      "3D layout consultation & material finish selection",
      "BWP marine ply / HDHMR carcass options with soft-close hardware",
      "Granite/quartz countertop & chimney ducting coordination",
      "Fixed milestone payment schedule",
    ],
    estimatedDuration: "3–6 weeks",
    pricingMode: "quotation",
    basePrice: 165000,
    priceUnit: "project",
    availability: "available",
    featured: true,
    order: 30,
  },
  {
    _id: "svc-living-bedroom-interiors",
    name: "Living Room & Bedroom Interior Design",
    slug: "living-bedroom-interior-design",
    category: { name: "Interior Design", slug: "interior-design" },
    subcategoryLabel: "Full Room Interiors",
    shortDescription:
      "Complete interior packages covering false ceilings, lighting, TV units, wall panelling, and bespoke carpentry.",
    features: [
      "False ceiling & concealed LED lighting design",
      "Custom TV consoles, study tables, and beds",
      "Wall texture, veneer, and laminate finishes",
      "Consolidated material & labour quotation",
    ],
    estimatedDuration: "4–8 weeks",
    pricingMode: "quotation",
    basePrice: 1200,
    priceUnit: "sq.ft.",
    availability: "available",
    featured: true,
    order: 40,
  },
  {
    _id: "svc-bathroom-waterproofing",
    name: "Bathroom Renovation & Waterproofing",
    slug: "bathroom-renovation-waterproofing",
    category: { name: "Plumbing Services", slug: "plumbing-services" },
    subcategoryLabel: "Bathroom & Wet-Area Remodelling",
    shortDescription:
      "Leak-proof bathroom remodelling including concealed plumbing, chemical waterproofing, tiling, and sanitaryware installation.",
    features: [
      "2-coat crystalline & elastomeric waterproofing",
      "CPVC/PPR concealed hot & cold piping",
      "Anti-skid floor & vitrified wall tiling",
      "Sanitaryware & CP fittings installation",
    ],
    estimatedDuration: "10–18 days per bathroom",
    pricingMode: "fixed",
    basePrice: 68000,
    priceUnit: "bathroom",
    availability: "available",
    featured: false,
    order: 50,
  },
  {
    _id: "svc-electrical-rewiring",
    name: "Complete Home Electrical & Smart Wiring",
    slug: "complete-home-electrical-wiring",
    category: { name: "Electrical Services", slug: "electrical-services" },
    subcategoryLabel: "Wiring, DB & Lighting",
    shortDescription:
      "IS-certified copper rewiring, MCB distribution board upgrades, inverter backup lines, and architectural lighting setup.",
    features: [
      "Flame-retardant copper cabling & earthing check",
      "MCB/RCCB load balancing & DB dressing",
      "Modular switchboard & fixture installation",
      "Post-installation safety testing",
    ],
    estimatedDuration: "5–12 days",
    pricingMode: "quotation",
    basePrice: 185,
    priceUnit: "sq.ft.",
    availability: "available",
    featured: false,
    order: 60,
  },
  {
    _id: "svc-interior-exterior-painting",
    name: "Interior & Exterior Painting Package",
    slug: "interior-exterior-painting",
    category: { name: "Painting", slug: "painting" },
    subcategoryLabel: "Putty, Primer & Emulsion",
    shortDescription:
      "Dust-managed wall preparation, 2-coat wall putty, primer, and washable interior/weatherproof exterior emulsions.",
    features: [
      "Crack filling, sanding, and dampness check",
      "2 coats acrylic putty + 1 coat primer + 2 coats finish",
      "Furniture masking and post-work cleanup",
      "Transparent per-sq.ft. estimation",
    ],
    estimatedDuration: "5–10 days",
    pricingMode: "fixed",
    basePrice: 28,
    priceUnit: "sq.ft.",
    availability: "available",
    featured: false,
    order: 70,
  },
  {
    _id: "svc-tile-granite-flooring",
    name: "Vitrified Tile & Stone Flooring",
    slug: "vitrified-tile-stone-flooring",
    category: { name: "Flooring", slug: "flooring" },
    subcategoryLabel: "Flooring & Skirting",
    shortDescription:
      "Precision laser-levelled vitrified tile, marble, and granite laying with epoxy grouting and skirting.",
    features: [
      "Zero-hollow adhesive / mortar bed laying",
      "Spacer-aligned joints & stain-resistant epoxy grout",
      "Granite staircase & kitchen platform fabrication",
      "Skirting & threshold finishing",
    ],
    estimatedDuration: "7–15 days",
    pricingMode: "fixed",
    basePrice: 75,
    priceUnit: "sq.ft.",
    availability: "available",
    featured: false,
    order: 80,
  },
];

const DEFAULT_FAQS: FaqItem[] = [
  {
    _id: "faq-1",
    question: "How does Make My Home quotation pricing work?",
    answer:
      "Submit your project enquiry with property type, approximate area, and service or material requirements. Our team reviews your scope, prepares an itemized quotation with GST, discounts, and payment milestones, and sends you a secure review link.",
    category: "quotations",
  },
  {
    _id: "faq-2",
    question: "Can I review and approve or reject a quotation online?",
    answer:
      "Yes. Every quotation has a dedicated review page and appears in your customer dashboard. You can inspect every line item, GST calculation, and payment schedule, and formally approve or reject it before any checkout begins.",
    category: "quotations",
  },
  {
    _id: "faq-3",
    question: "How do milestone and UPI payments work?",
    answer:
      "Quotations can be billed in full or in construction milestones (such as Booking Advance, Structure/Material Stage, and Handover). Each unlocked milestone is paid by UPI to our SBI account with a server-generated payment reference, then verified against our bank statement before the receipt is issued.",
    category: "payments",
  },
  {
    _id: "faq-4",
    question: "What happens if my project scope changes after a quotation is sent?",
    answer:
      "Once a quotation is approved, it cannot be silently edited. If scope or quantities change, our team issues a new numbered quotation version while preserving prior versions for audit history, and requests your fresh approval.",
    category: "quotations",
  },
  {
    _id: "faq-5",
    question: "Can I order only construction materials without turnkey services?",
    answer:
      "Yes. You can browse our materials catalogue, add cement, steel, tiles, plumbing, or electrical items to your enquiry list, and request a consolidated project rate or direct site delivery.",
    category: "general",
  },
  {
    _id: "faq-6",
    question: "How do I track my project status after payment?",
    answer:
      "Once your initial payment is verified, an order and project record are activated automatically. Sign in to your Account Dashboard to view real-time project stages (Order Confirmed, Planning, In Progress, Completed), payment history, and invoices.",
    category: "execution",
  },
];

const DEFAULT_TESTIMONIALS: TestimonialItem[] = [
  {
    _id: "tst-1",
    customerName: "Rajesh & Neha Sharma",
    city: "Gurugram",
    projectType: "Complete Home Renovation (1,850 sq.ft.)",
    quote:
      "Having an itemized quotation with clear GST and stage-wise milestones took all the guesswork out of our renovation. Every payment had a receipt and the team stayed on schedule.",
    rating: 5,
  },
  {
    _id: "tst-2",
    customerName: "Amit Verma",
    city: "Noida",
    projectType: "Modular Kitchen & Wardrobe Interiors",
    quote:
      "We compared finishes, approved the revised quote online, and tracked each stage from planning to installation directly from our dashboard.",
    rating: 5,
  },
  {
    _id: "tst-3",
    customerName: "Priya Nair",
    city: "Bengaluru",
    projectType: "Structural & Material Supply",
    quote:
      "Consolidated material pricing for cement, TMT bars, and electricals saved us multiple vendor follow-ups. Transparent billing from start to handover.",
    rating: 5,
  },
];

const DEFAULT_SHOWCASES: ProjectShowcaseItem[] = [
  {
    _id: "prj-show-1",
    title: "3BHK Turnkey Interior & Modular Kitchen",
    location: "Sector 56, Gurugram",
    categoryLabel: "Interior Design",
    area: "1,650 sq.ft.",
    duration: "7 weeks",
    summary:
      "Full modular kitchen, false ceiling, wardrobe carpentry, and washable emulsion painting delivered in three verified milestones.",
  },
  {
    _id: "prj-show-2",
    title: "Independent G+2 Residential Construction",
    location: "Indirapuram, Ghaziabad",
    categoryLabel: "Construction",
    area: "3,400 sq.ft.",
    duration: "9 months",
    summary:
      "Complete structural execution, waterproofing, concealed plumbing & electricals, and vitrified flooring under unified BOQ management.",
  },
  {
    _id: "prj-show-3",
    title: "Duplex Waterproofing, Bath & Flooring Upgrade",
    location: "Whitefield, Bengaluru",
    categoryLabel: "Renovation",
    area: "2,100 sq.ft.",
    duration: "5 weeks",
    summary:
      "Three-bathroom wet-area waterproofing overhaul with concealed diverters, anti-skid tiling, and epoxy-grouted Italian-finish tiles.",
  },
];

export const getServices = cache(async (): Promise<ServiceItem[]> => {
  if (isSanityConfigured) {
    try {
      const docs = await sanityFetch<ServiceItem[]>({
        query: servicesQuery,
        tags: ["services"],
        revalidate: 120,
      });
      if (docs && docs.length > 0) return docs;
    } catch {
      // Fall back to curated defaults if Sanity has no service docs yet.
    }
  }
  return DEFAULT_SERVICES;
});

export const getServiceBySlug = cache(async (slug: string): Promise<ServiceItem | null> => {
  if (isSanityConfigured) {
    try {
      const doc = await sanityFetch<ServiceItem | null>({
        query: serviceBySlugQuery,
        params: { slug },
        tags: ["services"],
        revalidate: 120,
      });
      if (doc) return doc;
    } catch {
      // Fall back below.
    }
  }
  const found = DEFAULT_SERVICES.find((item) => item.slug === slug);
  if (!found) return null;
  const related = DEFAULT_SERVICES.filter(
    (item) =>
      item.slug !== slug &&
      (item.category?.slug === found.category?.slug || item.featured),
  ).slice(0, 3);
  return { ...found, relatedServices: related };
});

export const getFaqs = cache(async (): Promise<FaqItem[]> => {
  if (isSanityConfigured) {
    try {
      const docs = await sanityFetch<FaqItem[]>({
        query: faqsQuery,
        tags: ["faqs"],
        revalidate: 300,
      });
      if (docs && docs.length > 0) return docs;
    } catch {
      // Fall back below.
    }
  }
  return DEFAULT_FAQS;
});

export const getTestimonials = cache(async (): Promise<TestimonialItem[]> => {
  if (isSanityConfigured) {
    try {
      const docs = await sanityFetch<TestimonialItem[]>({
        query: testimonialsQuery,
        tags: ["testimonials"],
        revalidate: 300,
      });
      if (docs && docs.length > 0) return docs;
    } catch {
      // Fall back below.
    }
  }
  return DEFAULT_TESTIMONIALS;
});

export const getProjectShowcases = cache(async (): Promise<ProjectShowcaseItem[]> => {
  if (isSanityConfigured) {
    try {
      const docs = await sanityFetch<ProjectShowcaseItem[]>({
        query: projectShowcasesQuery,
        tags: ["projectShowcases"],
        revalidate: 300,
      });
      if (docs && docs.length > 0) return docs;
    } catch {
      // Fall back below.
    }
  }
  return DEFAULT_SHOWCASES;
});
