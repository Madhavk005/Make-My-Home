import "server-only";

import { pool } from "@/lib/db";

/**
 * Ensures an authenticated user is linked to their customer profile and any
 * matching enquiries submitted with the same email before login/registration.
 */
export async function linkUserToCustomerAndEnquiries(input: {
  userId: string;
  email: string;
  emailVerified: boolean;
}): Promise<void> {
  const email = input.email.trim().toLowerCase();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    if (input.emailVerified && email) {
      await client.query(
        `UPDATE enquiries
            SET user_id = $1,
                updated_at = NOW()
          WHERE user_id IS NULL
            AND LOWER(customer_email) = $2`,
        [input.userId, email],
      );

      await client.query(
        `UPDATE customers
            SET user_id = $1,
                updated_at = NOW()
          WHERE user_id IS NULL
            AND LOWER(email) = $2`,
        [input.userId, email],
      );
    }

    // Assign default 'customer' role if the user has no role rows yet.
    await client.query(
      `INSERT INTO user_roles (user_id, role_id, assigned_by)
       SELECT $1, r.id, 'system:registration'
         FROM roles r
        WHERE r.key = 'customer'
          AND NOT EXISTS (
            SELECT 1 FROM user_roles ur WHERE ur.user_id = $1
          )
       ON CONFLICT (user_id, role_id) DO NOTHING`,
      [input.userId],
    );

    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    // Keep registration / sign-in resilient even if a migration hasn't run yet.
    console.warn("Customer linking skipped:", error instanceof Error ? error.message : error);
  } finally {
    client.release();
  }
}
