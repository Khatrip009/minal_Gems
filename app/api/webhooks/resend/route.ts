import { createHmac, timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createServiceClient } from '@/lib/supabase/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function verifyResendSignature(payload: string, request: Request, secret: string): boolean {
  const id = request.headers.get('svix-id')
  const timestamp = request.headers.get('svix-timestamp')
  const signatureHeader = request.headers.get('svix-signature')
  if (!id || !timestamp || !signatureHeader) return false

  const timestampNumber = Number(timestamp)
  if (!Number.isFinite(timestampNumber)) return false
  if (Math.abs(Date.now() / 1000 - timestampNumber) > 5 * 60) return false

  const signingSecret = secret.startsWith('whsec_') ? secret.slice(6) : secret
  let secretBytes: Buffer
  try {
    secretBytes = Buffer.from(signingSecret, 'base64')
  } catch {
    return false
  }
  if (!secretBytes.length) return false

  const expected = createHmac('sha256', secretBytes)
    .update(`${id}.${timestamp}.${payload}`)
    .digest()

  const signatures = signatureHeader
    .split(' ')
    .map((value) => value.split(','))
    .filter(([version, signature]) => version === 'v1' && Boolean(signature))
    .map(([, signature]) => Buffer.from(signature, 'base64'))

  return signatures.some((signature) =>
    signature.length === expected.length && timingSafeEqual(signature, expected),
  )
}

export async function POST(request: Request) {
  const webhookSecret = process.env.RESEND_WEBHOOK_SECRET
  if (!webhookSecret) {
    return NextResponse.json({ ok: false, error: 'Webhook secret is not configured' }, { status: 503 })
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0')
  if (Number.isFinite(contentLength) && contentLength > 1_000_000) {
    return NextResponse.json({ ok: false, error: 'Webhook payload too large' }, { status: 413 })
  }
  const rawBody = await request.text()
  if (rawBody.length > 1_000_000) {
    return NextResponse.json({ ok: false, error: 'Webhook payload too large' }, { status: 413 })
  }
  if (!verifyResendSignature(rawBody, request, webhookSecret)) {
    return NextResponse.json({ ok: false, error: 'Invalid webhook signature' }, { status: 401 })
  }

  let event: {
    type?: string
    created_at?: string
    data?: {
      email_id?: string
      to?: string[]
      subject?: string
      bounce?: { message?: string; type?: string; subType?: string }
      error?: { message?: string; name?: string }
      suppressed?: { message?: string; type?: string }
      [key: string]: unknown
    }
  }

  try {
    event = JSON.parse(rawBody)
  } catch {
    return NextResponse.json({ ok: false, error: 'Invalid JSON payload' }, { status: 400 })
  }

  const providerEventId = request.headers.get('svix-id')
  const eventType = event.type
  const providerMessageId = event.data?.email_id
  if (!providerEventId || !eventType) {
    return NextResponse.json({ ok: false, error: 'Missing event metadata' }, { status: 400 })
  }

  const service = createServiceClient()
  const { error: insertError } = await service.from('email_delivery_events').insert({
    provider_event_id: providerEventId,
    provider_message_id: providerMessageId ?? null,
    event_type: eventType,
    occurred_at: event.created_at ?? null,
    event_data: {
      to: event.data?.to ?? [],
      subject: event.data?.subject ?? null,
      bounce: event.data?.bounce ?? null,
      error: event.data?.error ?? null,
      suppressed: event.data?.suppressed ?? null,
    },
  })

  // Resend may retry a webhook. The unique provider_event_id makes this safe.
  if (insertError && insertError.code !== '23505') {
    console.error('[resend-webhook] event log insert failed:', insertError)
    return NextResponse.json({ ok: false, error: 'Could not record event' }, { status: 500 })
  }

  if (providerMessageId) {
    const deliveryStatus: Record<string, string> = {
      'email.sent': 'sent',
      'email.delivered': 'delivered',
      'email.delivery_delayed': 'delayed',
      'email.bounced': 'bounced',
      'email.complained': 'complained',
      'email.failed': 'failed',
      'email.suppressed': 'suppressed',
    }
    const status = deliveryStatus[eventType]
    if (status) {
      const rank: Record<string, number> = {
        pending: 0, sent: 1, delayed: 2, delivered: 3,
        failed: 4, bounced: 5, complained: 6, suppressed: 7,
      }
      const { data: existing } = await service
        .from('email_outbox')
        .select('delivery_status')
        .eq('provider_message_id', providerMessageId)
        .maybeSingle()

      const currentStatus = existing?.delivery_status ?? 'pending'
      if ((rank[status] ?? 0) >= (rank[currentStatus] ?? 0)) {
        const patch: Record<string, unknown> = { delivery_status: status }
        if (eventType === 'email.delivered') patch.delivered_at = event.created_at ?? new Date().toISOString()
        const providerError = event.data?.bounce?.message ?? event.data?.error?.message ?? event.data?.suppressed?.message
        if (providerError) patch.last_error = String(providerError).slice(0, 1000)

        const { error: updateError } = await service
          .from('email_outbox')
          .update(patch)
          .eq('provider_message_id', providerMessageId)

        if (updateError) {
          console.error('[resend-webhook] outbox update failed:', updateError)
          return NextResponse.json({ ok: false, error: 'Could not update delivery status' }, { status: 500 })
        }
      }
    }
  }

  return NextResponse.json({ ok: true })
}
