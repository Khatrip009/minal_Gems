# Minal Gems — Stage 1 Email Deployment Runbook

This Stage 1 patch adds a transactional email outbox and Resend delivery path. It does not change Supabase Auth's own email delivery configuration.

## 1. Keep authentication email delivery in Supabase Auth

The following authentication templates are supplied under `supabase/email-templates/auth/` for review and manual upload into Supabase Dashboard → Authentication → Emails. The two `*-notification` templates are for the separate Security and Notifications settings:

- `confirm-signup.html`
- `invite-user.html`
- `magic-link.html`
- `reset-password.html`
- `change-email.html`
- `reauthentication.html`
- `password-changed-notification.html` (Security notifications)
- `email-changed-notification.html` (Security notifications)

Use Supabase's supported template variables exactly as supplied. Do not replace `{{ .ConfirmationURL }}` or `{{ .Token }}` with application-generated URLs or tokens. Existing SMTP settings should remain as configured until the templates have been tested with a test account. Enable the password-changed and email-changed security notifications in Supabase Auth if you want those templates sent. Disable link/click tracking for Supabase Auth messages so providers do not rewrite or prefetch one-time confirmation links.

Supabase Auth continues to own confirmation links, password recovery, magic links, invitations, OTPs and email-change verification. The Resend outbox in this patch is for business/transactional notifications only.

## 2. Configure the server-side environment

Add these values to the Vercel project environment (Development, Preview and Production as appropriate). Do not add secrets to source control or any `NEXT_PUBLIC_` variable.

```dotenv
# Existing application environment (retain your actual values)
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
NEXT_PUBLIC_SITE_URL=https://YOUR_PUBLIC_DOMAIN

# Resend transactional sending
RESEND_API_KEY=
RESEND_FROM_EMAIL=Minal Gems <notifications@YOUR_VERIFIED_DOMAIN>
RESEND_REPLY_TO=
RESEND_WEBHOOK_SECRET=

# Protected email outbox worker endpoint
CRON_SECRET=
```

Requirements:

- Verify the sending domain in Resend and complete the provider's DNS requirements (SPF/DKIM and a suitable DMARC policy).
- `RESEND_FROM_EMAIL` must use an address on a domain verified in your Resend account.
- Keep `SUPABASE_SERVICE_ROLE_KEY`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` and `CRON_SECRET` server-side only.
- Use a long random `CRON_SECRET` (at least 32 characters) and use the same value in Vercel and Supabase Vault.
- The worker fetches only non-sensitive company identity fields (name, contact, address, logo); bank account details are not included in email content. Internal alerts target active non-customer profiles with email addresses, supporting the current legacy staff role values and the planned `admin` / `staff` model. The Email & Notifications settings screen is restricted to the current `admin` and `manager` roles until Stage 2 migrates the role model.

## 3. Apply the database migration

File: `supabase/migrations/20261211000100_email_outbox.sql`

Before applying it:

1. Take a full Supabase backup or confirm the project's point-in-time recovery point.
2. Confirm the live schema matches the supplied December 11 database export, especially `orders`, `invoices`, `invoice_payments`, `returns`, `refund_payments`, `craftsman_jobs`, `profiles` and `company_settings`.
3. Review the migration in a staging project first.

The migration creates two private tables (`email_outbox`, `email_delivery_events`), a service-role-only atomic claim RPC, and database triggers for customer welcome, order, invoice, payment, return, refund and repair events. Order-shipping notifications intentionally do not include `internal_notes`, because those are staff-only notes in the current schema. RLS is enabled on both new tables and no anon/authenticated policies are created.

**Important:** The repository did not include an ordered migration history for the existing database. Do not run `supabase db push` against production until the remote migration history has been baselined. For the first application, use a reviewed SQL Editor run against a staging project, then record the migration as applied using the project's agreed migration-baseline procedure.

## 4. Deploy the application patch

Deploy the Next.js application with the above environment variables. The new routes are:

- `GET` or `POST /api/cron/email-outbox` — protected queue dispatcher; requires `Authorization: Bearer <CRON_SECRET>`.
- `POST /api/webhooks/resend` — accepts only signed Resend webhook requests.
- `/settings/email` — admin/manager email template preview, test sending and delivery history.

The settings page and test-send action require an active admin or manager profile. The service-role client is server-only.

## 5. Schedule queue processing in Supabase Cron

The database export already showed `pg_cron`, `pg_net` and Supabase Vault extensions. After the Next.js route is deployed and `CRON_SECRET` is configured in Vercel, store the worker URL and the same secret in Vault:

```sql
select vault.create_secret(
  'https://YOUR_PUBLIC_DOMAIN/api/cron/email-outbox',
  'minal_gems_email_worker_url'
);

select vault.create_secret(
  'YOUR_CRON_SECRET_VALUE',
  'minal_gems_email_worker_secret'
);
```

Then create the one-minute worker schedule:

```sql
select cron.schedule(
  'minal-gems-email-outbox',
  '* * * * *',
  $$
  select net.http_post(
    url := (
      select decrypted_secret
      from vault.decrypted_secrets
      where name = 'minal_gems_email_worker_url'
    ),
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (
        select decrypted_secret
        from vault.decrypted_secrets
        where name = 'minal_gems_email_worker_secret'
      )
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 45000
  );
  $$
);
```

Do not create duplicate jobs. Check `cron.job` for an existing `minal-gems-email-outbox` schedule before scheduling it again. The cron request sends the secret through `pg_net`; follow Supabase's Vault/pg_net guidance and keep database administrative access tightly restricted.

The scheduled worker processes up to three messages per run and applies an eight-second timeout to each Resend API request, keeping the scheduled route within its 30-second execution budget. Manual queue processing from the settings screen also processes up to three messages per click.

Manual worker smoke test:

```bash
curl -i \
  -H "Authorization: Bearer $CRON_SECRET" \
  "https://YOUR_PUBLIC_DOMAIN/api/cron/email-outbox"
```

## 6. Configure the Resend webhook

In Resend → Webhooks, create an endpoint:

```text
https://YOUR_PUBLIC_DOMAIN/api/webhooks/resend
```

Subscribe to at least:

- `email.sent`
- `email.delivered`
- `email.delivery_delayed`
- `email.bounced`
- `email.complained`
- `email.failed`
- `email.suppressed`
- `email.opened`
- `email.clicked`

Copy the signing secret (`whsec_...`) into `RESEND_WEBHOOK_SECRET` in Vercel. The endpoint verifies `svix-id`, `svix-timestamp` and `svix-signature` against the raw request body, rejects old timestamps and records event IDs uniquely so retries do not create duplicate delivery events.

## 7. Stage 1 test sequence

1. Apply the database migration in staging.
2. Confirm RLS is enabled and neither `anon` nor `authenticated` can select or modify either email table.

Run this read-only verification in the SQL Editor after applying the migration:

```sql
select
  c.relname as table_name,
  c.relrowsecurity as rls_enabled,
  has_table_privilege('anon', format('public.%I', c.relname), 'SELECT') as anon_can_select,
  has_table_privilege('authenticated', format('public.%I', c.relname), 'SELECT') as authenticated_can_select,
  has_table_privilege('service_role', format('public.%I', c.relname), 'SELECT') as service_role_can_select
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relname in ('email_outbox', 'email_delivery_events')
  and c.relkind = 'r'
order by c.relname;
```

Expected: `rls_enabled = true`, `anon_can_select = false`, `authenticated_can_select = false`, and `service_role_can_select = true`. Run equivalent checks for INSERT/UPDATE/DELETE to verify the remaining privileges.
3. Deploy with Resend and Supabase server environment variables.
4. Open `/settings/email` as an active admin or manager.
5. Send one test email for every template and confirm HTML and plain-text rendering.
6. Insert a test order and confirm one `order_received` outbox row is created.
7. Transition the test order through confirmed, shipped, delivered and cancelled states in isolated test data; confirm the correct idempotency key prevents duplicate lifecycle messages.
8. Issue a test invoice, record a test payment, create a test return/refund and repair job; confirm each trigger queues the correct template.
9. Verify the worker marks messages sent and Resend webhook events update delivery state.
10. Simulate a Resend/API failure and confirm the queue retries with backoff and eventually moves exhausted messages to `failed`. Confirm a retry reuses the exact stored provider payload and idempotency key.
11. Confirm Supabase Auth signup, confirmation, invite, magic-link and password-recovery emails still work through the existing Auth SMTP configuration.

## 8. Current scope and known boundaries

- Template content is code-managed and version-controlled. Each email records the template version used to render it and stores a private snapshot of the exact Resend payload before the first send attempt. Retries reuse that payload and idempotency key even after later code deployments. The admin page supports preview and test sending; it does not provide arbitrary HTML editing in the browser. To change content, update the source template, increment `EMAIL_TEMPLATE_VERSION`, update the migration's default version and deploy as a reviewed release.
- Supabase Auth email templates are supplied as ready-to-review HTML but must be configured in the Supabase Dashboard.
- Business email events are created by database triggers in the same transaction as the source business change.
- A Resend `email.sent` event means provider acceptance, not inbox delivery. `email.delivered`, bounce, complaint and delayed webhooks are recorded separately.
- Refund email content confirms that the refund record was created; it does not state that an external bank/card/UPI settlement is complete.
- The outbox does not send marketing campaigns or bulk promotional messages.
- No live credentials are included in this repository patch.
- The migration has not been applied to the live database and the Resend webhook / scheduler have not been configured from this environment.
