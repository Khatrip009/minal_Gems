import { NextResponse } from 'next/server'
import { processEmailOutbox } from '@/lib/email/dispatcher'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 30

function isAuthorised(request: Request): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret || secret.length < 32) return false
  const supplied = request.headers.get('authorization') ?? ''
  const expected = `Bearer ${secret}`
  if (supplied.length !== expected.length) return false

  // Constant-time comparison without introducing another dependency.
  let mismatch = 0
  for (let index = 0; index < expected.length; index += 1) {
    mismatch |= supplied.charCodeAt(index) ^ expected.charCodeAt(index)
  }
  return mismatch === 0
}

async function dispatch(request: Request) {
  if (!isAuthorised(request)) {
    return NextResponse.json({ ok: false, error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const result = await processEmailOutbox(3)
    return NextResponse.json({ ok: true, ...result })
  } catch (error) {
    console.error('[email-outbox-cron] dispatch failed:', error)
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Email dispatch failed' },
      { status: 500 },
    )
  }
}

export async function GET(request: Request) {
  return dispatch(request)
}

export async function POST(request: Request) {
  return dispatch(request)
}
