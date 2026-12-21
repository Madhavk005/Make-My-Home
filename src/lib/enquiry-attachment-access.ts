import "server-only";

import { auth } from "@/lib/auth";
import { getAdminAuthContext, hasPermission } from "@/lib/admin-auth";
import { pool } from "@/lib/db";
import type { PermissionKey } from "@/lib/rbac-core";
import { isVerifiedEnquiryOwner } from "./enquiry-attachment-access-core";

export type AttachmentAccess =
  | { allowed: true; enquiryId: string }
  | { allowed: false; status: 401 | 403 | 404 };

export async function authorizeEnquiryAttachment(
  request: Request,
  enquiryId: string,
  adminPermission: PermissionKey,
): Promise<AttachmentAccess> {
  const [admin, session, enquiry] = await Promise.all([
    getAdminAuthContext(),
    auth.api.getSession({ headers: request.headers }).catch(() => null),
    pool.query<{ user_id: string | null; customer_email: string | null }>(
      `SELECT user_id, customer_email FROM enquiries WHERE id = $1 LIMIT 1`,
      [enquiryId],
    ),
  ]);

  if (!enquiry.rowCount) return { allowed: false, status: 404 };

  const isAllowedAdmin = Boolean(
    admin.context?.session.user.emailVerified &&
    hasPermission(admin.context, adminPermission),
  );
  const user = session?.user;
  const isOwner = user
    ? isVerifiedEnquiryOwner(
        { userId: enquiry.rows[0].user_id, customerEmail: enquiry.rows[0].customer_email },
        { id: user.id, email: user.email, emailVerified: user.emailVerified },
      )
    : false;

  if (isAllowedAdmin || isOwner) return { allowed: true, enquiryId };
  return { allowed: false, status: session || admin.context ? 403 : 401 };
}