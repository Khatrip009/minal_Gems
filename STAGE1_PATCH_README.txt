Minal Gems ERP — Stage 1 Email Patch

This ZIP contains a focused patch for the existing Minal Gems repository.
It is not a complete project export and should be merged into the repository root,
preserving existing files not listed in the patch.

Read first:
  supabase/docs/EMAIL_DEPLOYMENT.md
  (also supplied as a standalone copy in the deliverables folder)

Key design:
  - Supabase Auth continues to own authentication emails and one-time links.
  - Resend REST API is used for business/transactional notifications.
  - Database triggers enqueue business events in a private outbox.
  - A protected cron route dispatches emails with idempotent retries.
  - A signed Resend webhook receiver records delivery outcomes.
  - /settings/email supports preview, test sends and delivery history.

Important:
  1. Do not apply the SQL migration directly to production.
  2. Verify backup/PITR, reconcile migration history, and test in staging first.
  3. Configure server-side environment variables; no credentials are in this ZIP.
  4. Upload the eight Supabase Auth templates manually in the Dashboard.
  5. Configure Resend webhook and Supabase Vault/pg_cron as described in the runbook.
  6. The full Next.js build/lint and SQL execution must be run in the actual project environment.

No live database or Resend configuration was changed during preparation.
