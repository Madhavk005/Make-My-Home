import { confirmPayment } from "../src/lib/quote-payments";
import { pool } from "../src/lib/db";

const [paymentId, actorEmail, decision, notes] = process.argv.slice(2);

const result = await confirmPayment({
  paymentId,
  decision: decision as "verified" | "rejected",
  actorEmail,
  notes,
});
console.log("decision:", decision, "→", result.status);

const payment = await pool.query(
  `select status, gateway_status, utr, confirmed_by, confirmed_at, failure_reason
     from payments where id = $1`,
  [paymentId],
);
console.log("payment:", payment.rows[0]);

const schedules = await pool.query(
  `select sequence, label, amount_paise, status
     from payment_schedules
    where enquiry_id = (select enquiry_id from payments where id = $1)
    order by sequence`,
  [paymentId],
);
console.table(schedules.rows);

const audit = await pool.query(
  `select action, actor_email, created_at from audit_logs
    where entity_id = $1 order by created_at desc limit 2`,
  [paymentId],
);
console.log("audit:", audit.rows);

await pool.end();
