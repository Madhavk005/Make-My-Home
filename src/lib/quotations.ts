import "server-only";

import { pool } from "@/lib/db";
import { isVerifiedEnquiryOwner } from "@/lib/enquiry-attachment-access-core";
import { createNotification } from "@/lib/notifications";
import { paiseToRupees } from "@/lib/payment-core";
import {
  calculateQuotationTotals,
  isQuotationExpired,
  type QuotationItemInput,
  type QuotationItemType,
  type QuotationStatus,
} from "@/lib/quotation-core";

export type QuotationItemRecord = {
  id: string;
  sortOrder: number;
  itemType: QuotationItemType;
  description: string;
  quantity: number;
  unit: string;
  unitPricePaise: number;
  taxRateBps: number;
  lineSubtotalPaise: number;
  lineTaxPaise: number;
  lineTotalPaise: number;
};

export type QuotationVersionRecord = {
  id: string;
  versionNumber: number;
  status: string;
  subtotalPaise: number;
  taxPaise: number;
  discountPaise: number;
  additionalChargesPaise: number;
  totalPaise: number;
  currency: string;
  customerMessage: string | null;
  termsAndConditions: string | null;
  paymentTerms: string | null;
  validUntil: string | null;
  createdBy: string | null;
  createdAt: string;
  items: QuotationItemRecord[];
};

export type QuotationRecord = {
  id: string;
  quotationNumber: string;
  enquiryId: string;
  status: QuotationStatus;
  customerDecision: "approved" | "rejected" | null;
  customerDecisionNote: string | null;
  decidedAt: string | null;
  validUntil: string | null;
  viewedAt: string | null;
  expired: boolean;
  currentVersion: QuotationVersionRecord | null;
  versions: QuotationVersionRecord[];
};

export class QuotationError extends Error {
  readonly code: string;
  readonly httpStatus: number;

  constructor(message: string, code: string, httpStatus: number) {
    super(message);
    this.name = "QuotationError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export async function getQuotationByEnquiryId(
  enquiryId: string,
): Promise<QuotationRecord | null> {
  const qRes = await pool.query<{
    id: string;
    quotation_number: string;
    enquiry_id: string;
    current_version_id: string | null;
    status: QuotationStatus;
    customer_decision: "approved" | "rejected" | null;
    customer_decision_note: string | null;
    decided_at: string | null;
    valid_until: string | null;
    viewed_at: string | null;
  }>(
    `SELECT id, quotation_number, enquiry_id, current_version_id, status,
            customer_decision, customer_decision_note, decided_at,
            valid_until::text AS valid_until, viewed_at
       FROM quotations
      WHERE enquiry_id = $1
      LIMIT 1`,
    [enquiryId],
  );

  if (!qRes.rowCount) return null;
  const q = qRes.rows[0];

  const vRes = await pool.query<{
    id: string;
    version_number: number;
    status: string;
    subtotal_paise: string | number;
    tax_paise: string | number;
    discount_paise: string | number;
    additional_charges_paise: string | number;
    total_paise: string | number;
    currency: string;
    customer_message: string | null;
    terms_and_conditions: string | null;
    payment_terms: string | null;
    valid_until: string | null;
    created_by: string | null;
    created_at: string;
  }>(
    `SELECT id, version_number, status, subtotal_paise, tax_paise, discount_paise,
            additional_charges_paise, total_paise, currency, customer_message,
            terms_and_conditions, payment_terms, valid_until::text AS valid_until,
            created_by, created_at
       FROM quotation_versions
      WHERE quotation_id = $1
      ORDER BY version_number DESC`,
    [q.id],
  );

  const versionIds = vRes.rows.map((v) => v.id);
  const itemsByVersion = new Map<string, QuotationItemRecord[]>();

  if (versionIds.length > 0) {
    const iRes = await pool.query<{
      id: string;
      quotation_version_id: string;
      sort_order: number;
      item_type: QuotationItemType;
      description: string;
      quantity: string | number;
      unit: string;
      unit_price_paise: string | number;
      tax_rate_bps: number;
      line_subtotal_paise: string | number;
      line_tax_paise: string | number;
      line_total_paise: string | number;
    }>(
      `SELECT id, quotation_version_id, sort_order, item_type, description,
              quantity, unit, unit_price_paise, tax_rate_bps,
              line_subtotal_paise, line_tax_paise, line_total_paise
         FROM quotation_items
        WHERE quotation_version_id = ANY($1::uuid[])
        ORDER BY sort_order ASC`,
      [versionIds],
    );

    for (const row of iRes.rows) {
      const list = itemsByVersion.get(row.quotation_version_id) ?? [];
      list.push({
        id: row.id,
        sortOrder: Number(row.sort_order),
        itemType: row.item_type,
        description: row.description,
        quantity: Number(row.quantity),
        unit: row.unit,
        unitPricePaise: Number(row.unit_price_paise),
        taxRateBps: Number(row.tax_rate_bps),
        lineSubtotalPaise: Number(row.line_subtotal_paise),
        lineTaxPaise: Number(row.line_tax_paise),
        lineTotalPaise: Number(row.line_total_paise),
      });
      itemsByVersion.set(row.quotation_version_id, list);
    }
  }

  const versions: QuotationVersionRecord[] = vRes.rows.map((v) => ({
    id: v.id,
    versionNumber: Number(v.version_number),
    status: v.status,
    subtotalPaise: Number(v.subtotal_paise),
    taxPaise: Number(v.tax_paise),
    discountPaise: Number(v.discount_paise),
    additionalChargesPaise: Number(v.additional_charges_paise),
    totalPaise: Number(v.total_paise),
    currency: v.currency,
    customerMessage: v.customer_message,
    termsAndConditions: v.terms_and_conditions,
    paymentTerms: v.payment_terms,
    validUntil: v.valid_until,
    createdBy: v.created_by,
    createdAt: new Date(v.created_at).toISOString(),
    items: itemsByVersion.get(v.id) ?? [],
  }));

  const currentVersion =
    versions.find((v) => v.id === q.current_version_id) ?? versions[0] ?? null;

  const effectiveValidUntil = currentVersion?.validUntil ?? q.valid_until;
  const expired = isQuotationExpired(effectiveValidUntil);

  return {
    id: q.id,
    quotationNumber: q.quotation_number,
    enquiryId: q.enquiry_id,
    status: expired && q.status !== "approved" ? "expired" : q.status,
    customerDecision: q.customer_decision,
    customerDecisionNote: q.customer_decision_note,
    decidedAt: q.decided_at ? new Date(q.decided_at).toISOString() : null,
    validUntil: effectiveValidUntil,
    viewedAt: q.viewed_at ? new Date(q.viewed_at).toISOString() : null,
    expired,
    currentVersion,
    versions,
  };
}

export async function createOrReviseQuotation(input: {
  enquiryId: string;
  items: QuotationItemInput[];
  discountPaise?: number;
  additionalChargesPaise?: number;
  customerMessage?: string | null;
  termsAndConditions?: string | null;
  paymentTerms?: string | null;
  validUntil?: string | null;
  actorEmail: string;
}): Promise<QuotationRecord> {
  const calc = calculateQuotationTotals({
    items: input.items,
    discountPaise: input.discountPaise,
    additionalChargesPaise: input.additionalChargesPaise,
  });

  if (!calc.ok) {
    throw new QuotationError(calc.error, "INVALID_QUOTATION", 400);
  }

  const validUntil = input.validUntil?.trim() || null;
  if (validUntil && !/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) {
    throw new QuotationError("Validity date must use YYYY-MM-DD format.", "INVALID_DATE", 400);
  }

  const client = await pool.connect();
  let notifyPayload: {
    userId: string | null;
    customerId: string | null;
    email: string | null;
    reference: string;
    quoteToken: string;
    quotationNumber: string;
    versionNumber: number;
  } | null = null;

  try {
    await client.query("BEGIN");

    const enqRes = await client.query<{
      id: string;
      reference: string;
      status: string;
      quote_token: string | null;
      user_id: string | null;
      customer_id: string | null;
      customer_email: string | null;
    }>(
      `SELECT id, reference, status, quote_token, user_id, customer_id, customer_email
         FROM enquiries
        WHERE id = $1
        FOR UPDATE`,
      [input.enquiryId],
    );

    if (!enqRes.rowCount) {
      throw new QuotationError("Enquiry not found.", "NOT_FOUND", 404);
    }

    const enquiry = enqRes.rows[0];
    if (enquiry.status === "converted") {
      throw new QuotationError(
        "This quotation is already paid and converted to an order.",
        "ALREADY_CONVERTED",
        409,
      );
    }

    const openPayments = await client.query(
      `SELECT 1
         FROM payments p
         JOIN orders o ON o.id = p.order_id
        WHERE o.enquiry_id = $1
          AND p.status IN ('pending', 'review', 'paid')
        LIMIT 1`,
      [input.enquiryId],
    );
    if (openPayments.rowCount) {
      throw new QuotationError(
        "A payment has already started or settled on this quotation. Cancel or adjust schedules before revising.",
        "PAYMENT_EXISTS",
        409,
      );
    }

    const existingQ = await client.query<{
      id: string;
      quotation_number: string;
    }>(
      `SELECT id, quotation_number FROM quotations WHERE enquiry_id = $1 FOR UPDATE`,
      [input.enquiryId],
    );

    let quotationId: string;
    let quotationNumber: string;
    let nextVersionNumber = 1;

    if (!existingQ.rowCount) {
      const insertedQ = await client.query<{
        id: string;
        quotation_number: string;
      }>(
        `INSERT INTO quotations (enquiry_id, status, valid_until, created_by)
         VALUES ($1, 'sent', $2, $3)
         RETURNING id, quotation_number`,
        [input.enquiryId, validUntil, input.actorEmail],
      );
      quotationId = insertedQ.rows[0].id;
      quotationNumber = insertedQ.rows[0].quotation_number;
    } else {
      quotationId = existingQ.rows[0].id;
      quotationNumber = existingQ.rows[0].quotation_number;

      const maxVer = await client.query<{ max_ver: number }>(
        `SELECT COALESCE(MAX(version_number), 0)::int AS max_ver
           FROM quotation_versions
          WHERE quotation_id = $1`,
        [quotationId],
      );
      nextVersionNumber = Number(maxVer.rows[0]?.max_ver ?? 0) + 1;

      await client.query(
        `UPDATE quotation_versions
            SET status = 'superseded'
          WHERE quotation_id = $1
            AND status <> 'superseded'`,
        [quotationId],
      );
    }

    const versionRes = await client.query<{ id: string }>(
      `INSERT INTO quotation_versions (
         quotation_id, version_number, status,
         subtotal_paise, tax_paise, discount_paise, additional_charges_paise, total_paise,
         customer_message, terms_and_conditions, payment_terms, valid_until,
         snapshot, created_by
       )
       VALUES ($1, $2, 'sent', $3, $4, $5, $6, $7, $8, $9, $10, $11, $12::jsonb, $13)
       RETURNING id`,
      [
        quotationId,
        nextVersionNumber,
        calc.subtotalPaise,
        calc.taxPaise,
        calc.discountPaise,
        calc.additionalChargesPaise,
        calc.totalPaise,
        input.customerMessage?.trim() || null,
        input.termsAndConditions?.trim() || null,
        input.paymentTerms?.trim() || null,
        validUntil,
        JSON.stringify({
          items: calc.items,
          subtotalPaise: calc.subtotalPaise,
          taxPaise: calc.taxPaise,
          discountPaise: calc.discountPaise,
          additionalChargesPaise: calc.additionalChargesPaise,
          totalPaise: calc.totalPaise,
        }),
        input.actorEmail,
      ],
    );

    const versionId = versionRes.rows[0].id;

    for (const item of calc.items) {
      await client.query(
        `INSERT INTO quotation_items (
           quotation_version_id, sort_order, item_type, description,
           quantity, unit, unit_price_paise, tax_rate_bps,
           line_subtotal_paise, line_tax_paise, line_total_paise
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
        [
          versionId,
          item.sortOrder,
          item.itemType,
          item.description,
          item.quantity,
          item.unit,
          item.unitPricePaise,
          item.taxRateBps,
          item.lineSubtotalPaise,
          item.lineTaxPaise,
          item.lineTotalPaise,
        ],
      );
    }

    await client.query(
      `UPDATE quotations
          SET current_version_id = $2,
              status = 'sent',
              customer_decision = NULL,
              customer_decision_note = NULL,
              decided_at = NULL,
              decided_by_user_id = NULL,
              valid_until = $3,
              updated_at = NOW()
        WHERE id = $1`,
      [quotationId, versionId, validUntil],
    );

    const totalRupees = Number(paiseToRupees(calc.totalPaise));
    const replySummary =
      input.customerMessage?.trim() ||
      `Quotation ${quotationNumber} (v${nextVersionNumber}) issued for ₹${paiseToRupees(calc.totalPaise)}.`;

    const updatedEnq = await client.query<{ quote_token: string }>(
      `UPDATE enquiries
          SET status = 'quotation_sent',
              quote_amount = $2,
              quote_reply = $3,
              quote_token = COALESCE(quote_token, gen_random_uuid()),
              quote_approved_at = NULL,
              updated_at = NOW()
        WHERE id = $1
        RETURNING quote_token`,
      [input.enquiryId, totalRupees, replySummary],
    );

    // Closed attempts retain their amount and provider reference, but no longer
    // point at a schedule that belongs to the superseded quotation version.
    await client.query(
      `UPDATE payments
          SET schedule_id = NULL, updated_at = NOW()
        WHERE schedule_id IN (
          SELECT id FROM payment_schedules WHERE enquiry_id = $1
        )
          AND status IN ('failed', 'refunded')`,
      [input.enquiryId],
    );
    await client.query(
      `DELETE FROM payment_schedules WHERE enquiry_id = $1`,
      [input.enquiryId],
    );
    await client.query(
      `INSERT INTO payment_schedules (
         enquiry_id, sequence, milestone_key, label, amount_paise,
         enabled_at, enabled_by
       )
       VALUES ($1, 1, 'full', 'Full quotation payment', $2, NOW(), $3)`,
      [input.enquiryId, calc.totalPaise, input.actorEmail],
    );

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'create_quotation_version', 'quotation', $2, $3::jsonb)`,
      [
        input.actorEmail,
        quotationId,
        JSON.stringify({
          enquiryId: input.enquiryId,
          quotationNumber,
          versionNumber: nextVersionNumber,
          totalPaise: calc.totalPaise,
        }),
      ],
    );

    await client.query("COMMIT");

    notifyPayload = {
      userId: enquiry.user_id,
      customerId: enquiry.customer_id,
      email: enquiry.customer_email,
      reference: enquiry.reference,
      quoteToken: updatedEnq.rows[0].quote_token,
      quotationNumber,
      versionNumber: nextVersionNumber,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  if (notifyPayload) {
    await createNotification({
      userId: notifyPayload.userId,
      customerId: notifyPayload.customerId,
      recipientEmail: notifyPayload.email,
      eventType: "quotation_sent",
      title: `Quotation ${notifyPayload.quotationNumber} (v${notifyPayload.versionNumber}) ready for review`,
      message: `Your quotation for enquiry ${notifyPayload.reference} is ready. Review line items and approve or request changes.`,
      link: `/quote/${notifyPayload.quoteToken}`,
      metadata: {
        quotationNumber: notifyPayload.quotationNumber,
        versionNumber: notifyPayload.versionNumber,
      },
    });
  }

  const saved = await getQuotationByEnquiryId(input.enquiryId);
  if (!saved) {
    throw new QuotationError("Quotation could not be loaded after saving.", "INTERNAL", 500);
  }
  return saved;
}

export async function markQuotationViewed(enquiryId: string): Promise<void> {
  try {
    await pool.query(
      `UPDATE quotations
          SET status = CASE WHEN status = 'sent' THEN 'viewed' ELSE status END,
              viewed_at = COALESCE(viewed_at, NOW()),
              updated_at = NOW()
        WHERE enquiry_id = $1`,
      [enquiryId],
    );
    await pool.query(
      `UPDATE quotation_versions v
          SET status = 'viewed'
         FROM quotations q
        WHERE q.enquiry_id = $1
          AND v.id = q.current_version_id
          AND v.status = 'sent'`,
      [enquiryId],
    );
  } catch {
    // Non-fatal
  }
}

export async function recordQuotationCustomerDecision(input: {
  token: string;
  decision: "approved" | "rejected";
  note?: string | null;
  userId?: string | null;
  userEmail?: string | null;
}): Promise<{
  quotationNumber: string;
  status: QuotationStatus;
  decidedAt: string;
}> {
  const client = await pool.connect();
  let notifyInfo: {
    userId: string | null;
    customerId: string | null;
    email: string | null;
    reference: string;
    quotationNumber: string;
  } | null = null;

  try {
    await client.query("BEGIN");

    const enqRes = await client.query<{
      id: string;
      reference: string;
      status: string;
      user_id: string | null;
      customer_id: string | null;
      customer_email: string | null;
      quote_amount: string | number | null;
    }>(
      `SELECT id, reference, status, user_id, customer_id, customer_email, quote_amount
         FROM enquiries
        WHERE quote_token = $1
        FOR UPDATE`,
      [input.token],
    );

    if (!enqRes.rowCount) {
      throw new QuotationError("Quotation not found.", "NOT_FOUND", 404);
    }

    const enquiry = enqRes.rows[0];
    const authenticatedOwner = Boolean(
      input.userId &&
      input.userEmail &&
      isVerifiedEnquiryOwner(
        { userId: enquiry.user_id, customerEmail: enquiry.customer_email },
        { id: input.userId, email: input.userEmail, emailVerified: true },
      ),
    );
    if (input.userId && !authenticatedOwner) {
      throw new QuotationError(
        "This quotation belongs to a different customer account.",
        "FORBIDDEN",
        403,
      );
    }

    if (enquiry.status === "converted") {
      throw new QuotationError(
        "This quotation is already converted to an order.",
        "ALREADY_CONVERTED",
        409,
      );
    }

    const qRes = await client.query<{
      id: string;
      quotation_number: string;
      current_version_id: string | null;
      status: string;
      valid_until: string | null;
    }>(
      `SELECT id, quotation_number, current_version_id, status, valid_until::text AS valid_until
         FROM quotations
        WHERE enquiry_id = $1
        FOR UPDATE`,
      [enquiry.id],
    );

    if (!qRes.rowCount) {
      throw new QuotationError("Structured quotation not found.", "NOT_FOUND", 404);
    }

    const quotation = qRes.rows[0];
    if (isQuotationExpired(quotation.valid_until)) {
      await client.query(
        `UPDATE quotations SET status = 'expired', updated_at = NOW() WHERE id = $1`,
        [quotation.id],
      );
      await client.query("COMMIT");
      throw new QuotationError(
        "This quotation has expired. Please ask the shop for an updated quotation.",
        "QUOTATION_EXPIRED",
        409,
      );
    }

    const note = input.note?.trim().slice(0, 1000) || null;

    await client.query(
      `UPDATE quotations
          SET status = $2,
              customer_decision = $2,
              customer_decision_note = $3,
              decided_at = NOW(),
              decided_by_user_id = $4,
              updated_at = NOW()
        WHERE id = $1`,
      [quotation.id, input.decision, note, input.userId ?? null],
    );

    if (quotation.current_version_id) {
      await client.query(
        `UPDATE quotation_versions SET status = $2 WHERE id = $1`,
        [quotation.current_version_id, input.decision],
      );
    }

    if (input.decision === "approved") {
      await client.query(
        `UPDATE enquiries
            SET status = 'quoted',
                quote_approved_at = NOW(),
                updated_at = NOW()
          WHERE id = $1`,
        [enquiry.id],
      );
    } else {
      await client.query(
        `UPDATE enquiries
            SET status = 'quotation_in_preparation',
                quote_approved_at = NULL,
                updated_at = NOW()
          WHERE id = $1`,
        [enquiry.id],
      );
    }

    await client.query(
      `INSERT INTO audit_logs (actor_email, action, entity_type, entity_id, details)
       VALUES ($1, 'quotation_customer_decision', 'quotation', $2, $3::jsonb)`,
      [
        input.userEmail ?? enquiry.customer_email ?? "customer:token",
        quotation.id,
        JSON.stringify({
          enquiryId: enquiry.id,
          quotationNumber: quotation.quotation_number,
          decision: input.decision,
          note,
        }),
      ],
    );

    await client.query("COMMIT");

    notifyInfo = {
      userId: enquiry.user_id,
      customerId: enquiry.customer_id,
      email: enquiry.customer_email,
      reference: enquiry.reference,
      quotationNumber: quotation.quotation_number,
    };

    if (notifyInfo) {
      await createNotification({
        userId: notifyInfo.userId,
        customerId: notifyInfo.customerId,
        recipientEmail: notifyInfo.email,
        eventType:
          input.decision === "approved" ? "quotation_approved" : "quotation_rejected",
        title:
          input.decision === "approved"
            ? `Quotation ${notifyInfo.quotationNumber} approved`
            : `Quotation ${notifyInfo.quotationNumber} declined`,
        message:
          input.decision === "approved"
            ? `You approved quotation ${notifyInfo.quotationNumber} for enquiry ${notifyInfo.reference}. You can now complete payment.`
            : `You declined quotation ${notifyInfo.quotationNumber} for enquiry ${notifyInfo.reference}. Our team has been notified.`,
        link: `/quote/${input.token}`,
      });
    }

    return {
      quotationNumber: quotation.quotation_number,
      status: input.decision,
      decidedAt: new Date().toISOString(),
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
