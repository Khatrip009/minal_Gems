import 'server-only'

import { createServiceClient } from '@/lib/supabase/service'
import {
  renderEmailTemplate,
  EMAIL_TEMPLATE_VERSION,
  type EmailTemplateKey,
} from '@/lib/email/templates'

type ClaimedEmail = {
  id: string
  idempotency_key: string
  template_key: string
  recipient_email: string
  recipient_name: string | null
  template_data: Record<string, unknown> | null
  template_version: string
  rendered_payload: unknown
  attempts: number
  max_attempts: number
}

type CompanyEmailProfile = {
  name?: string | null
  email?: string | null
  phone?: string | null
  website?: string | null
  address?: string | null
  city?: string | null
  state?: string | null
  pincode?: string | null
  logo_url?: string | null
}


const DELIVERY_STATUS_RANK: Record<string, number> = {
  pending: 0,
  sent: 1,
  delayed: 2,
  delivered: 3,
  failed: 4,
  bounced: 5,
  complained: 6,
  suppressed: 7,
}

async function reconcileWebhookEvents(
  service: ReturnType<typeof createServiceClient>,
  outboxId: string,
  providerMessageId: string,
) {
  const { data: events } = await service
    .from('email_delivery_events')
    .select('event_type, event_data, occurred_at')
    .eq('provider_message_id', providerMessageId)
    .order('received_at', { ascending: true })

  let bestStatus = 'sent'
  let deliveredAt: string | null = null
  let lastProviderError: string | null = null
  for (const event of events ?? []) {
    const mapped: Record<string, string> = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.delivery_delayed': 'delayed',
      'email.bounced': 'bounced',
      'email.complained': 'complained',
      'email.failed': 'failed',
      'email.suppressed': 'suppressed',
    }
    const candidate = mapped[event.event_type]
    if (candidate && (DELIVERY_STATUS_RANK[candidate] ?? 0) >= (DELIVERY_STATUS_RANK[bestStatus] ?? 0)) {
      bestStatus = candidate
    }
    if (event.event_type === 'email.delivered') deliveredAt = event.occurred_at ?? new Date().toISOString()
    const eventData = event.event_data && typeof event.event_data === 'object'
      ? event.event_data as Record<string, unknown>
      : {}
    const bounce = eventData.bounce && typeof eventData.bounce === 'object'
      ? eventData.bounce as Record<string, unknown>
      : {}
    const errorDetail = eventData.error && typeof eventData.error === 'object'
      ? (eventData.error as Record<string, unknown>).message
      : null
    const suppressed = eventData.suppressed && typeof eventData.suppressed === 'object'
      ? (eventData.suppressed as Record<string, unknown>).message
      : null
    const providerError = bounce.message ?? errorDetail ?? suppressed
    if (typeof providerError === 'string' && providerError.trim()) lastProviderError = providerError.slice(0, 1000)
  }

  if (bestStatus !== 'sent' || deliveredAt || lastProviderError) {
    const patch: Record<string, string> = {}
    if (bestStatus !== 'sent') patch.delivery_status = bestStatus
    if (deliveredAt) patch.delivered_at = deliveredAt
    if (lastProviderError) patch.last_error = lastProviderError
    const { error } = await service.from('email_outbox').update(patch).eq('id', outboxId)
    if (error) throw new Error(`Could not reconcile provider delivery events: ${error.message}`)
  }
}

export type EmailDispatchResult = {
  claimed: number
  sent: number
  retried: number
  failed: number
  errors: string[]
}

function safeError(value: unknown): string {
  const message = value instanceof Error ? value.message : String(value)
  return message.replace(/[\r\n\t]+/g, ' ').slice(0, 1000)
}

function retryDelaySeconds(attempt: number): number {
  return Math.min(6 * 60 * 60, 60 * 2 ** Math.max(0, attempt - 1))
}

type ResendEmailPayload = {
  from: string
  to: string[]
  subject: string
  html: string
  text: string
  reply_to?: string
}

function isResendEmailPayload(value: unknown): value is ResendEmailPayload {
  if (!value || typeof value !== 'object') return false
  const payload = value as Record<string, unknown>
  return typeof payload.from === 'string'
    && Array.isArray(payload.to)
    && payload.to.every((recipient) => typeof recipient === 'string')
    && typeof payload.subject === 'string'
    && typeof payload.html === 'string'
    && typeof payload.text === 'string'
    && (payload.reply_to === undefined || typeof payload.reply_to === 'string')
}

async function sendWithResend(idempotencyKey: string, payload: ResendEmailPayload): Promise<string> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) throw new Error('RESEND_API_KEY is not configured')

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify(payload),
    cache: 'no-store',
    signal: AbortSignal.timeout(8_000),
  })

  const result = await response.json().catch(() => ({})) as {
    id?: string
    message?: string
    name?: string
  }

  if (!response.ok) {
    throw new Error(result.message ?? `Resend request failed with HTTP ${response.status}`)
  }
  if (!result.id) throw new Error('Resend accepted the request but returned no email ID')
  return result.id
}

export async function processEmailOutbox(limit = 20, onlyEmailId?: string): Promise<EmailDispatchResult> {
  if (!process.env.RESEND_API_KEY || !process.env.RESEND_FROM_EMAIL) {
    throw new Error('Configure RESEND_API_KEY and RESEND_FROM_EMAIL before dispatching emails')
  }

  const service = createServiceClient()
  const { data: claimedRows, error: claimError } = await service.rpc(
    'claim_email_outbox',
    { p_limit: Math.max(1, Math.min(limit, 50)), p_email_id: onlyEmailId ?? null },
  )

  if (claimError) throw new Error(`Could not claim email queue: ${claimError.message}`)

  const claimed = (claimedRows ?? []) as ClaimedEmail[]
  const summary: EmailDispatchResult = {
    claimed: claimed.length,
    sent: 0,
    retried: 0,
    failed: 0,
    errors: [],
  }
  if (!claimed.length) return summary

  const { data: companyRow } = await service
    .from('company_settings')
    .select('name, email, phone, website, address, city, state, pincode, logo_url')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const company = (companyRow ?? { name: process.env.NEXT_PUBLIC_COMPANY_NAME ?? 'Minal Gems' }) as CompanyEmailProfile
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'

  // Deliberately sequential: keeps the dispatcher's send rate predictable.
  for (const row of claimed) {
    try {
      let providerPayload: ResendEmailPayload
      if (row.rendered_payload !== null && row.rendered_payload !== undefined) {
        if (!isResendEmailPayload(row.rendered_payload)) {
          throw new Error('Stored email payload is invalid; this queue item needs administrator review')
        }
        providerPayload = row.rendered_payload
      } else {
        const templateKey = row.template_key as EmailTemplateKey
        const rendered = renderEmailTemplate(
          templateKey,
          row.template_data ?? {},
          company,
          siteUrl,
        )
        const from = process.env.RESEND_FROM_EMAIL
        if (!from) throw new Error('RESEND_FROM_EMAIL is not configured')

        providerPayload = {
          from,
          to: [row.recipient_email],
          subject: rendered.subject.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200),
          html: rendered.html,
          text: rendered.text,
        }
        if (process.env.RESEND_REPLY_TO) providerPayload.reply_to = process.env.RESEND_REPLY_TO

        // Persist the exact Resend payload before sending. Retries and later deployments
        // reuse this snapshot with the same idempotency key, avoiding payload drift.
        const { data: snapshotRow, error: snapshotError } = await service
          .from('email_outbox')
          .update({
            rendered_payload: providerPayload,
            template_version: EMAIL_TEMPLATE_VERSION,
          })
          .eq('id', row.id)
          .eq('status', 'processing')
          .select('id')
          .maybeSingle()

        if (snapshotError) throw new Error(`Could not snapshot email payload: ${snapshotError.message}`)
        if (!snapshotRow) throw new Error('Email queue lease was lost before the payload could be saved')
      }

      const providerMessageId = await sendWithResend(row.idempotency_key, providerPayload)

      const { error: updateError } = await service
        .from('email_outbox')
        .update({
          status: 'sent',
          delivery_status: 'sent',
          provider_message_id: providerMessageId,
          sent_at: new Date().toISOString(),
          locked_at: null,
          last_error: null,
        })
        .eq('id', row.id)

      if (updateError) throw new Error(`Email sent but queue status update failed: ${updateError.message}`)
      await reconcileWebhookEvents(service, row.id, providerMessageId)
      summary.sent += 1
    } catch (error) {
      const message = safeError(error)
      const terminal = row.attempts >= row.max_attempts
      const patch = terminal
        ? {
            status: 'failed',
            delivery_status: 'failed',
            locked_at: null,
            last_error: message,
          }
        : {
            status: 'queued',
            locked_at: null,
            next_attempt_at: new Date(Date.now() + retryDelaySeconds(row.attempts) * 1000).toISOString(),
            last_error: message,
          }

      const { error: updateError } = await service
        .from('email_outbox')
        .update(patch)
        .eq('id', row.id)

      if (updateError) {
        summary.errors.push(`${row.id}: ${message}; queue update failed: ${updateError.message}`)
      } else {
        summary.errors.push(`${row.id}: ${message}`)
      }
      if (terminal) summary.failed += 1
      else summary.retried += 1
    }
  }

  return summary
}
