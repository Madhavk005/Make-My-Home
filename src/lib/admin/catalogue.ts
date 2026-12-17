import "server-only";

import { getAllBrands, getCatalogue } from "@/lib/catalogue";
import {
  getProjectShowcases,
  getServices,
} from "@/lib/services-catalogue";
import { getSanityWriteClient, isSanityWriteConfigured } from "@/lib/sanity-write";
import { writeAuditLog } from "@/lib/admin/audit";
import { AdminError } from "@/lib/admin/api";
import { isOneOf } from "@/lib/admin/core";

export const SERVICE_AVAILABILITY = ["available", "on_request", "unavailable"] as const;

export async function getCatalogueOverview() {
  const [catalogue, brands, services, showcases] = await Promise.all([
    getCatalogue(),
    getAllBrands(),
    getServices(),
    getProjectShowcases(),
  ]);
  return {
    sanityWriteConfigured: isSanityWriteConfigured,
    productCount: catalogue.totalProducts,
    categoryCount: catalogue.categories.length,
    brandCount: brands.length,
    serviceCount: services.length,
    showcaseCount: showcases.length,
    services: services.map((service) => ({
      id: service._id,
      name: service.name,
      slug: service.slug,
      categoryName: service.category?.name ?? null,
      categorySlug: service.category?.slug ?? null,
      subcategoryLabel: service.subcategoryLabel ?? null,
      shortDescription: service.shortDescription,
      pricingMode: service.pricingMode ?? "quotation",
      basePrice: service.basePrice ?? null,
      priceUnit: service.priceUnit ?? null,
      availability: service.availability ?? "available",
      featured: Boolean(service.featured),
      order: service.order ?? 0,
    })),
    showcases: showcases.map((showcase) => ({
      id: showcase._id,
      title: showcase.title,
      location: showcase.location,
      categoryLabel: showcase.categoryLabel,
      area: showcase.area,
      duration: showcase.duration,
      summary: showcase.summary,
    })),
  };
}

export async function updateService(input: {
  serviceId: unknown;
  name?: unknown;
  shortDescription?: unknown;
  basePrice?: unknown;
  priceUnit?: unknown;
  availability?: unknown;
  featured?: unknown;
  order?: unknown;
  actorEmail: string;
}) {
  if (!isSanityWriteConfigured) {
    throw new AdminError(
      "Catalogue writes are disabled because SANITY_API_WRITE_TOKEN is not configured. Use Sanity Studio to edit services.",
      409,
      "SANITY_WRITE_DISABLED",
    );
  }
  if (typeof input.serviceId !== "string" || !input.serviceId.trim()) {
    throw new AdminError("Service id is required.", 400);
  }
  const serviceId = input.serviceId.trim();
  const set: Record<string, unknown> = {};
  if (input.name !== undefined) {
    if (typeof input.name !== "string" || input.name.trim().length < 2 || input.name.trim().length > 120) {
      throw new AdminError("Service name must be between 2 and 120 characters.", 400);
    }
    set.name = input.name.trim();
  }
  if (input.shortDescription !== undefined) {
    if (
      typeof input.shortDescription !== "string" ||
      input.shortDescription.trim().length < 10 ||
      input.shortDescription.trim().length > 600
    ) {
      throw new AdminError("Short description must be between 10 and 600 characters.", 400);
    }
    set.shortDescription = input.shortDescription.trim();
  }
  if (input.basePrice !== undefined && input.basePrice !== null && input.basePrice !== "") {
    const price = Number(input.basePrice);
    if (!Number.isFinite(price) || price < 0) {
      throw new AdminError("Base price must be a positive number.", 400);
    }
    set.basePrice = Math.round(price * 100) / 100;
  }
  if (input.priceUnit !== undefined && input.priceUnit !== null && input.priceUnit !== "") {
    if (typeof input.priceUnit !== "string" || input.priceUnit.trim().length > 40) {
      throw new AdminError("Price unit is invalid.", 400);
    }
    set.priceUnit = input.priceUnit.trim();
  }
  if (input.availability !== undefined) {
    if (!isOneOf(input.availability, SERVICE_AVAILABILITY)) {
      throw new AdminError("Invalid service availability.", 400);
    }
    set.availability = input.availability;
  }
  if (input.featured !== undefined) set.featured = input.featured === true;
  if (input.order !== undefined) {
    const order = Number(input.order);
    if (!Number.isFinite(order)) throw new AdminError("Order must be a number.", 400);
    set.order = Math.round(order);
  }
  if (Object.keys(set).length === 0) {
    throw new AdminError("Nothing to update.", 400);
  }

  // Guard: only allow patching existing documents that are services.
  const exists = await getSanityWriteClient().getDocument(serviceId);
  if (!exists) throw new AdminError("Service not found in Sanity.", 404, "NOT_FOUND");
  await getSanityWriteClient().patch(serviceId).set(set).commit();
  await writeAuditLog({
    actorEmail: input.actorEmail,
    action: "update_service",
    entityType: "service",
    entityId: serviceId,
    details: { changedFields: Object.keys(set) },
  });
  return { id: serviceId };
}
