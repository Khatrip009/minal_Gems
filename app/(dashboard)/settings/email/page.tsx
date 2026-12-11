import { requireRole } from '@/lib/guard'
import { createServiceClient } from '@/lib/supabase/service'
import { PageHeader } from '@/components/primitives/page-header'
import { EmailSettingsClient, type EmailLogRow } from './email-settings-client'

export const dynamic = 'force-dynamic'

export default async function EmailSettingsPage() {
  await requireRole(['admin', 'manager'])

  const service = createServiceClient()
  const [{ data: logs, error: logsError }, { data: company }] = await Promise.all([
    service
      .from('email_outbox')
      .select('id, idempotency_key, template_key, template_version, recipient_email, status, delivery_status, attempts, provider_message_id, last_error, created_at, sent_at')
      .order('created_at', { ascending: false })
      .limit(50),
    service
      .from('company_settings')
      .select('name, email, phone, website, address, city, state, pincode, logo_url')
      .order('updated_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ])

  return (
    <div className="space-y-6">
      <PageHeader
        title="Email & Notifications"
        description="Manage transactional email templates, test delivery and review Resend delivery history. Supabase Auth templates remain configured in Supabase Auth."
      />
      {logsError ? (
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          Email queue is not available yet. Apply the Stage 1 migration to create the private outbox and delivery log.
        </div>
      ) : null}
      <EmailSettingsClient
        initialLogs={(logs ?? []) as EmailLogRow[]}
        company={(company ?? { name: 'Minal Gems' }) as Record<string, string | null>}
      />
    </div>
  )
}
