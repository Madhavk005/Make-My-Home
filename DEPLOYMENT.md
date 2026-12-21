# Deployment

## Attachment storage constraint

Enquiry attachments are stored on local disk under `MMH_UPLOAD_DIR`, outside
`public`. Production uploads require an absolute path on a persistent mounted
disk. Vercel/serverless deployments have ephemeral writable filesystems, so the
application deliberately rejects new attachment uploads there. Existing
legacy attachments stored in PostgreSQL remain readable. Do not set this path
to `/tmp`, `.next`, or any directory under `public` and treat it as durable.

Before enabling attachment uploads, deploy to a host with a persistent volume,
mount it, set `MMH_UPLOAD_DIR`, and run `npm run env:check -- --production`.
Back up the volume alongside PostgreSQL and test restore of both.

Run the attachment reconciler periodically (for example hourly via cron) on
that host. It is a dry run by default; pass `--apply` to clean up:

```bash
npm run attachments:cleanup
npm run attachments:cleanup -- --apply --min-age-minutes=60
```

It restores staged-delete files when the database row still exists, removes
staged leftovers whose row is gone, deletes unreferenced attachment files older
than the grace period, and leaves recent in-flight files and unknown files
untouched.

## Production domain

The public storefront is **https://makemyhome.shop**. Use that exact HTTPS origin
everywhere an origin is configured:

- `NEXT_PUBLIC_SITE_URL=https://makemyhome.shop`
- `BETTER_AUTH_URL=https://makemyhome.shop`
- Sanity CORS: `https://makemyhome.shop`

Point the DNS apex `makemyhome.shop` (and `www` if used) at the Next.js host, verify
the TLS certificate, and keep the apex as the canonical origin. Redirect `www` to
the apex at the host or DNS level rather than serving both.

## Required production environment

Configure these values in the hosting provider. Do not commit secrets.

- NEXT_PUBLIC_SITE_URL: `https://makemyhome.shop` — the public HTTPS origin used for canonical metadata, robots and sitemap.
- DATABASE_URL: hosted PostgreSQL connection string. For Vercel serverless on Supabase, use the Supavisor transaction pooler URL with SSL. The local database is not suitable for deployment.
- DIRECT_URL: session-pooler URL (port 5432) used by Prisma CLI schema operations.
- DATABASE_MIGRATION_URL: optional override for the custom SQL migration runner; otherwise it uses DIRECT_URL.
- BETTER_AUTH_URL: `https://makemyhome.shop`; use the same public origin as the storefront.
- BETTER_AUTH_SECRET: unique random secret with at least 32 characters.
- ADMIN_EMAILS: comma-separated list of approved administrator email addresses.
- ALLOW_PUBLIC_SIGNUP: true by default so customers create their own accounts. Set false only to pause self-registration; this never grants admin roles.
- RESEND_API_KEY and EMAIL_FROM: required for email verification and password resets. EMAIL_FROM must be verified in Resend.
- NEXT_PUBLIC_SANITY_PROJECT_ID and NEXT_PUBLIC_SANITY_DATASET: the project and published dataset used by the catalogue.
- NEXT_PUBLIC_SANITY_API_VERSION: API version used by this app.
- SANITY_API_WRITE_TOKEN: optional server-side Editor token used only by CSV imports and the demo seed. The live website and Studio do not need it. Never prefix it with NEXT_PUBLIC_.
- SANITY_REVALIDATE_SECRET: shared secret for the Sanity webhook. Without it, published changes still appear after the cache window, but not instantly.
- PAYMENTS_ENABLED: true to offer direct SBI UPI payment on approved quotations. Set false to hide the checkout and show the call/WhatsApp fallback.
- NEXT_PUBLIC_UPI_VPA and NEXT_PUBLIC_UPI_PAYEE_NAME: public merchant UPI ID (VPA) and controlled payee name after SBI merchant/VPA approval. Both are validated server-side; leave blank to hide direct UPI checkout. Never place bank credentials or secrets in NEXT_PUBLIC_* variables.
- FINANCIAL_ENCRYPTION_KEY: server-only 32+ character key for encrypting bank account numbers at rest. Required in production.
- YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED: keep `false` until the settlement account is independently verified and production activation is separately approved.
- Do not set NEXT_PUBLIC_WHATSAPP_NUMBER. The verified business WhatsApp number is read from Sanity Site settings only.

Run npm run env:check -- --production before release. Preview deployments use VERCEL_URL to generate their own origin when NEXT_PUBLIC_SITE_URL is not set. Do not point preview auth or canonical URLs at the production domain.

## Database

1. Create a hosted PostgreSQL database for the target environment.
2. In Supabase, use Connect to copy the transaction-pooler URL for Vercel and set it as DATABASE_URL. Keep SSL enabled.
3. Set DIRECT_URL to the session-pooler URL (port 5432) for Prisma CLI operations. The custom SQL migration runner also uses DIRECT_URL unless DATABASE_MIGRATION_URL is set.
4. Run npm run db:migrate. The runner applies all files in database/migrations in order and records each applied migration.
5. Confirm `schema_migrations` includes migrations 001 through 014. Migrations 008 and 009 add `payment_schedules` and per-stage payment authorisation; 010 adds RBAC and user links; 011 adds services and enquiry fields; 012 adds quotations, invoices and refunds; 013 adds projects and notifications; 014 enables default self-service customer registration. The files are tracked in Git; deploy the commit that contains them before running the migration.

Do not run only 001_create_enquiries.sql: Better Auth, audit logs, admin enquiry notes, quotes and online payments also require their migrations.

## Sanity Studio

1. Set the Sanity project ID and dataset in the hosting environment.
2. Add the exact public storefront origin to Sanity CORS and enable **Allow credentials** for Studio sessions. Add the local origins too. Do not use wildcard origins.
3. Open Studio and publish the singleton Site settings document with verified business name, phone, WhatsApp, address, hours, service area, and bilingual copy.
4. Add only the approved category taxonomy, brands, and real product data. The reference taxonomy in CLIENT_HANDOFF.md is not approved for publication.
5. Configure the `/api/revalidate` webhook and secret so published changes refresh the website immediately.

See [SANITY_CMS.md](./SANITY_CMS.md) for the complete CORS, token and webhook checklist. These are dashboard settings and must be applied manually; application code cannot change them.

## Authentication and contact setup

- Keep `ALLOW_PUBLIC_SIGNUP=true` (the default) so customers can create their own accounts. Set it to `false` only to pause self-registration. Admin allowlist addresses are blocked from public registration and must be securely provisioned.
- Configure `RESEND_API_KEY` and a verified `EMAIL_FROM` before account verification or password reset is enabled.
- Create the approved admin account through the secured admin provisioning process. Public sign-up is for customer accounts only; allowlisted admin addresses are rejected by the public sign-up API.
- Verify sign-in and sign-out on the production origin.
- Test the WhatsApp link with the business number from a real phone.

## Online payments (direct SBI UPI)

The obsolete YOUPI-PG gateway integration has been removed. Customers pay approved quotations by direct UPI Intent to the business UPI ID; there is no third-party gateway checkout or webhook.

1. Obtain SBI merchant/VPA approval for the business receiving account. The SBI account and UPI VPA must match the account verified in **Admin → Finance → Bank accounts**.
2. Set `NEXT_PUBLIC_UPI_VPA` and `NEXT_PUBLIC_UPI_PAYEE_NAME` in the hosting provider. Values are public identifiers, never private credentials.
3. Keep `PAYMENTS_ENABLED=true` to offer checkout, or `false` to hide it.
4. Verify the flow with a supervised small real payment after SBI approval: approve a quotation, open `/quote/<token>`, pay by UPI, submit the UPI reference (UTR), then verify the exact bank credit in **Admin → Payments → Direct SBI UPI verification queue**.
5. Confirm the exact amount, INR currency, UTR, SBI bank transaction reference, transaction date and statement evidence. Only that verification marks the payment paid and issues the receipt.
6. Train finance staff to reject/request clarification for mismatches and never mark a payment paid from a screenshot, UTR alone, or browser message.
7. Keep `YOUPI_SETTLEMENT_ACCOUNT_ACTIVATION_APPROVED=false` until settlement-account activation is separately reviewed and approved.

A quotation becomes `paid` only after an authorised finance operator records actual bank-credit evidence. The bank statement remains the final authority.

## Release checks

- npm run typecheck
- npm run lint
- npm run build
- npm run env:check -- --production
- Check /robots.txt and /sitemap.xml use the public HTTPS origin.
- Submit a real enquiry only after the hosted database and business data are configured.
