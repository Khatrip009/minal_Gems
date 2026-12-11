'use server'

import { randomUUID } from 'node:crypto'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import { processEmailOutbox } from '@/lib/email/dispatcher'
import {
  EMAIL_TEMPLATE_CATALOG,
  getEmailTemplateSample,
  type EmailTemplateKey,
} from '@/lib/email/templates'

export type SendTestEmailResult =
  | { ok: true; status: 'sent' | 'queued'; message: string }
  | { ok: false; error: string }

async function requireEmailManager() {
  const supabase = await createClient()
  const { data: { user }, error: userError } = await supabase.auth.getUser()
  if (userError || !user) throw new Error('Not authenticated')
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, is_active')
    .eq('id', user.id)
    .maybeSingle()
  if (!profile?.is_active || !['admin', 'manager'].includes(profile.role)) {
    throw new Error('Only active administrators or managers can manage email notifications')
  }
}

export async function sendTestEmail(input: {
  templateKey: string
  recipientEmail: string
}): Promise<SendTestEmailResult> {
  try {
    await requireEmailManager()

    const template = EMAIL_TEMPLATE_CATALOG.find((item) => item.key === input.templateKey)
    if (!template) return { ok: false, error: 'Select a valid email template.' }

    const recipientEmail = input.recipientEmail.trim().toLowerCase()
    if (
      recipientEmail.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)
    ) {
      return { ok: false, error: 'Enter a valid recipient email address.' }
    }

    const service = createServiceClient()
    const idempotencyKey = `test:${template.key}:${randomUUID()}`
    const sample = getEmailTemplateSample(template.key as EmailTemplateKey)
    sample.customer_name = 'Minal Gems test recipient'
    sample.test_email = true

    const { data: queueRow, error: queueError } = await service
      .from('email_outbox')
      .insert({
        idempotency_key: idempotencyKey,
        template_key: template.key,
        recipient_email: recipientEmail,
        recipient_name: 'Test recipient',
        template_data: sample,
      })
      .select('id')
      .single()

    if (queueError || !queueRow) {
      console.error('[sendTestEmail] queue insert failed:', queueError)
      return {
        ok: false,
        error: queueError?.message ?? 'Could not queue the test email. Apply the Stage 1 database migration first.',
      }
    }

    const dispatch = await processEmailOutbox(1, queueRow.id)
    const { data: statusRow, error: statusError } = await service
      .from('email_outbox')
      .select('status, last_error')
      .eq('id', queueRow.id)
      .maybeSingle()

    if (statusError) {
      console.error('[sendTestEmail] status lookup failed:', statusError)
    }

    if (statusRow?.status === 'sent') {
      return { ok: true, status: 'sent', message: 'Test email accepted by Resend.' }
    }
    if (statusRow?.status === 'failed') {
      return { ok: false, error: statusRow.last_error ?? 'Resend could not send the test email.' }
    }

    return {
      ok: true,
      status: 'queued',
      message: dispatch.errors[0] ?? 'Test email queued for retry. Check the delivery log for its current status.',
    }
  } catch (error) {
    console.error('[sendTestEmail] failed:', error)
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'Could not send the test email.',
    }
  }
}

export async function dispatchEmailQueueNow(): Promise<{
  ok: boolean
  claimed?: number
  sent?: number
  retried?: number
  failed?: number
  error?: string
}> {
  try {
    await requireEmailManager()
    const result = await processEmailOutbox(3)
    return { ok: true, ...result }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Could not dispatch email queue.' }
  }
}
