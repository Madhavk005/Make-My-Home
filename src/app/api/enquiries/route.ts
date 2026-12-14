import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth";
import { pool } from "@/lib/db";
import { checkRateLimit, getClientIp } from "@/lib/rate-limit";
import { getProductBySlug } from "@/lib/catalogue";
import { validateAttachments } from "@/lib/enquiry-core";
import { createNotification } from "@/lib/notifications";

export const runtime = "nodejs";

type EnquiryItemInput = {
  productId?: string | null;
  key?: string;
  slug?: string;
  name: string;
  brand?: string | null;
  sku?: string | null;
  variantLabel?: string | null;
  attributes?: Record<string, unknown> | null;
  price?: number | string | null;
  priceStatus?: string | null;
  availability?: string | null;
  quantity: number;
  unit?: string;
  notes?: string | null;
  imageUrl?: string | null;
};

export async function POST(request: NextRequest) {
  const ip = getClientIp(request);
  if (!checkRateLimit(`enquiry:${ip}`, 10, 60_000)) {
    return NextResponse.json({ error: "Too many requests. Please try again later." }, { status: 429 });
  }

  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > 14_000_000) {
    return NextResponse.json({ error: "Request body too large." }, { status: 413 });
  }

  const session = await auth.api
    .getSession({ headers: request.headers })
    .catch(() => null);
  const authenticatedUserId = session?.user?.id ?? null;

  const client = await pool.connect();

  try {
    const body = await request.json();

    if (body?.website) {
      return NextResponse.json({ error: "Spam detected." }, { status: 400 });
    }

    const rawCustomer =
      body?.customer && typeof body.customer === "object" ? body.customer : null;
    const items = Array.isArray(body?.items) ? (body.items as EnquiryItemInput[]) : [];

    // Accept both the canonical `customer` object and flat fields so older and
    // newer clients share one DB persistence endpoint.
    const name = String(rawCustomer?.name ?? body?.customerName ?? session?.user?.name ?? "").trim();
    const phone = String(rawCustomer?.phone ?? body?.customerMobile ?? body?.phone ?? "")
      .replace(/\D/g, "");
    const location = String(rawCustomer?.location ?? body?.deliveryLocation ?? body?.location ?? "").trim();
    const email = String(rawCustomer?.email ?? body?.customerEmail ?? body?.email ?? session?.user?.email ?? "").trim();

    const enquiryTypeRaw = String(body?.enquiryType ?? "").trim().toLowerCase();
    const serviceSlug = typeof body?.serviceSlug === "string" ? body.serviceSlug.trim().slice(0, 140) : null;
    const serviceName = typeof body?.serviceName === "string" ? body.serviceName.trim().slice(0, 200) : null;
    const categorySlug = typeof body?.categorySlug === "string" ? body.categorySlug.trim().slice(0, 140) : null;
    const propertyType = typeof body?.propertyType === "string" ? body.propertyType.trim().slice(0, 60) : null;
    const projectArea = typeof body?.projectArea === "string" ? body.projectArea.trim().slice(0, 80) : null;
    const expectedBudget = typeof body?.expectedBudget === "string" ? body.expectedBudget.trim().slice(0, 80) : null;
    const expectedTimeline = typeof body?.expectedTimeline === "string" ? body.expectedTimeline.trim().slice(0, 80) : null;
    const customerNote = String(body?.customerNote ?? body?.projectDescription ?? "").trim().slice(0, 3000);

    const isServiceOrProject =
      enquiryTypeRaw === "service" ||
      enquiryTypeRaw === "project" ||
      Boolean(serviceSlug || serviceName || propertyType || projectArea);
    const enquiryType = isServiceOrProject
      ? enquiryTypeRaw === "project"
        ? "project"
        : "service"
      : "material";
    const source =
      typeof body?.source === "string" && body.source.trim()
        ? body.source.trim().slice(0, 30)
        : isServiceOrProject
          ? "web_project_form"
          : "whatsapp_click";

    if (name.length < 2 || name.length > 120) {
      return NextResponse.json(
        { error: "Please enter a valid customer name." },
        { status: 400 },
      );
    }

    if (phone.length < 10 || phone.length > 15) {
      return NextResponse.json(
        { error: "Please enter a valid mobile number." },
        { status: 400 },
      );
    }

    if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200)) {
      return NextResponse.json(
        { error: "Please enter a valid email address." },
        { status: 400 },
      );
    }

    if (!isServiceOrProject && (items.length === 0 || items.length > 50)) {
      return NextResponse.json(
        { error: "Please add between 1 and 50 products." },
        { status: 400 },
      );
    }

    if (isServiceOrProject && items.length === 0 && !customerNote && !serviceName) {
      return NextResponse.json(
        { error: "Please describe your project requirements or choose a service." },
        { status: 400 },
      );
    }

    for (const item of items) {
      if (
        typeof item.name !== "string" ||
        !item.name.trim() ||
        !Number.isFinite(Number(item.quantity)) ||
        Number(item.quantity) <= 0 ||
        Number(item.quantity) > 100000
      ) {
        return NextResponse.json(
          { error: "One or more product details are invalid." },
          { status: 400 },
        );
      }
    }

    const attachmentCheck = validateAttachments(body?.attachments);
    if (!attachmentCheck.ok) {
      return NextResponse.json({ error: attachmentCheck.error }, { status: 400 });
    }

    await client.query("BEGIN");

    const customerResult = await client.query(
      `INSERT INTO customers (name, phone, email, location, user_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (phone)
       DO UPDATE SET
         name = EXCLUDED.name,
         email = COALESCE(EXCLUDED.email, customers.email),
         location = COALESCE(EXCLUDED.location, customers.location),
         user_id = COALESCE(customers.user_id, EXCLUDED.user_id),
         updated_at = NOW()
       RETURNING id`,
      [name, phone, email || null, location || null, authenticatedUserId],
    );

    const customerId = customerResult.rows[0].id as string;

    const initialStatus = isServiceOrProject ? "submitted" : "new";

    const enquiryResult = await client.query(
      `INSERT INTO enquiries (
        customer_id,
        user_id,
        customer_name,
        customer_phone,
        customer_email,
        customer_location,
        customer_note,
        language,
        status,
        source,
        enquiry_type,
        service_slug,
        service_name,
        category_slug,
        property_type,
        project_area,
        expected_budget,
        expected_timeline
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
      RETURNING id, reference`,
      [
        customerId,
        authenticatedUserId,
        name,
        phone,
        email || null,
        location || null,
        customerNote || null,
        body.language === "en" ? "en" : "hi",
        initialStatus,
        source,
        enquiryType,
        serviceSlug,
        serviceName,
        categorySlug,
        propertyType,
        projectArea,
        expectedBudget,
        expectedTimeline,
      ],
    );

    const enquiry = enquiryResult.rows[0];

    for (const item of items) {
      // Treat browser-submitted prices as untrusted: prefer server-side catalogue data.
      let resolvedName = item.name.trim();
      let resolvedBrand = item.brand ?? null;
      let resolvedSku = item.sku ?? null;
      let resolvedPrice: number | null = null;
      let resolvedPriceStatus = item.priceStatus ?? null;
      let resolvedAvailability = item.availability ?? null;

      if (item.slug) {
        const product = await getProductBySlug(item.slug);
        if (product) {
          resolvedName = product.name;
          resolvedBrand = product.brand?.name ?? resolvedBrand;
          resolvedSku = product.sku ?? resolvedSku;
          resolvedPrice = typeof product.price === "number" ? product.price : null;
          resolvedPriceStatus = product.priceStatus ?? resolvedPriceStatus;
          resolvedAvailability = product.availability ?? resolvedAvailability;
        }
      }

      const rawPrice = resolvedPrice !== null ? resolvedPrice : item.price;
      const price =
        rawPrice === null || rawPrice === undefined || rawPrice === ""
          ? null
          : Number(rawPrice);

      if (price !== null && (!Number.isFinite(price) || price < 0)) {
        throw new Error("Invalid product price.");
      }

      await client.query(
        `INSERT INTO enquiry_items (
          enquiry_id,
          product_id,
          product_slug,
          product_name,
          brand,
          sku,
          variant_label,
          attributes,
          price,
          price_status,
          availability,
          quantity,
          unit,
          notes,
          image_url
        )
        VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8,
          $9, $10, $11, $12, $13, $14, $15
        )`,
        [
          enquiry.id,
          item.productId ?? null,
          item.slug ?? null,
          resolvedName,
          resolvedBrand,
          resolvedSku,
          item.variantLabel ?? null,
          JSON.stringify(item.attributes ?? {}),
          price,
          resolvedPriceStatus,
          resolvedAvailability,
          Number(item.quantity),
          item.unit ?? "piece",
          item.notes ?? null,
          item.imageUrl ?? null,
        ],
      );
    }

    for (const attachment of attachmentCheck.attachments) {
      await client.query(
        `INSERT INTO enquiry_attachments (enquiry_id, file_name, mime_type, size_bytes, data_base64)
         VALUES ($1, $2, $3, $4, $5)`,
        [
          enquiry.id,
          attachment.fileName,
          attachment.mimeType,
          attachment.sizeBytes,
          attachment.dataBase64,
        ],
      );
    }

    await client.query("COMMIT");

    await createNotification({
      userId: authenticatedUserId,
      customerId,
      recipientEmail: email || null,
      eventType: "enquiry_submitted",
      title: `Enquiry ${enquiry.reference} submitted`,
      message: `We received your ${serviceName || "project"} enquiry (${enquiry.reference}). Our team will review it and prepare a quotation.`,
      link: "/account",
      metadata: { enquiryId: enquiry.id, reference: enquiry.reference },
    });

    return NextResponse.json(
      {
        success: true,
        id: enquiry.id,
        reference: enquiry.reference,
      },
      { status: 201 },
    );
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);

    console.error("Enquiry creation failed:", error);

    return NextResponse.json(
      { error: "Unable to save your enquiry. Please try again." },
      { status: 500 },
    );
  } finally {
    client.release();
  }
}
