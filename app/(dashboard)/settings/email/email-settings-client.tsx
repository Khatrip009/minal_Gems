'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import { CheckCircle2, Clock3, Mail, RefreshCw, Send, ShieldAlert, XCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { dispatchEmailQueueNow, sendTestEmail } from '@/lib/email/actions'
import {
  EMAIL_TEMPLATE_CATALOG,
  getEmailTemplateSample,
  renderEmailTemplate,
  type EmailCompany,
  type EmailTemplateKey,
} from '@/lib/email/templates'

export type EmailLogRow = {
  id: string
  idempotency_key: string
  template_key: string
  template_version: string
  recipient_email: string
  status: string
  delivery_status: string
  attempts: number
  provider_message_id: string | null
  created_at: string
  sent_at: string | null
  last_error: string | null
}

const STATUS_STYLES: Record<string, string> = {
  sent: 'bg-emerald-50 text-emerald-700',
  delivered: 'bg-emerald-50 text-emerald-700',
  queued: 'bg-amber-50 text-amber-700',
  processing: 'bg-blue-50 text-blue-700',
  failed: 'bg-rose-50 text-rose-700',
  bounced: 'bg-rose-50 text-rose-700',
  complained: 'bg-rose-50 text-rose-700',
  delayed: 'bg-amber-50 text-amber-700',
  suppressed: 'bg-slate-100 text-slate-700',
  pending: 'bg-slate-100 text-slate-700',
}

function formatDate(value: string | null) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('en-IN')
}

export function EmailSettingsClient({
  initialLogs,
  company,
}: {
  initialLogs: EmailLogRow[]
  company: EmailCompany
}) {
  const router = useRouter()
  const [selectedKey, setSelectedKey] = useState<EmailTemplateKey>('order_received')
  const [recipient, setRecipient] = useState('')
  const [activeTab, setActiveTab] = useState<'templates' | 'history'>('templates')
  const [logs, setLogs] = useState(initialLogs)
  const [pending, startTransition] = useTransition()

  const preview = useMemo(() => {
    return renderEmailTemplate(
      selectedKey,
      getEmailTemplateSample(selectedKey),
      company,
      process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000',
    )
  }, [selectedKey, company])

  const selectedTemplate = EMAIL_TEMPLATE_CATALOG.find((template) => template.key === selectedKey)!

  function handleSendTest() {
    if (!recipient.trim()) {
      toast.error('Enter a test recipient email address.')
      return
    }

    startTransition(async () => {
      const result = await sendTestEmail({ templateKey: selectedKey, recipientEmail: recipient })
      if (!result.ok) {
        toast.error(result.error, { duration: 10000 })
        return
      }
      toast.success(result.message)
      setActiveTab('history')
      router.refresh()
    })
  }

  function handleDispatchNow() {
    startTransition(async () => {
      const result = await dispatchEmailQueueNow()
      if (!result.ok) {
        toast.error(result.error ?? 'Could not dispatch email queue.')
        return
      }
      toast.success(`Email queue checked: ${result.sent ?? 0} sent, ${result.retried ?? 0} retried, ${result.failed ?? 0} permanently failed.`)
      router.refresh()
    })
  }

  useEffect(() => { setLogs(initialLogs) }, [initialLogs])

  const queuedCount = logs.filter((log) => log.status === 'queued' || log.status === 'processing').length
  const failedCount = logs.filter((log) => log.status === 'failed' || ['failed', 'bounced', 'complained', 'suppressed'].includes(log.delivery_status)).length
  const deliveredCount = logs.filter((log) => log.delivery_status === 'delivered').length

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Metric label="Queued / processing" value={queuedCount} icon={<Clock3 className="h-4 w-4" />} />
        <Metric label="Delivered" value={deliveredCount} icon={<CheckCircle2 className="h-4 w-4" />} />
        <Metric label="Failed / bounced" value={failedCount} icon={<XCircle className="h-4 w-4" />} />
      </div>

      <div className="flex gap-2 border-b border-border">
        <button
          type="button"
          onClick={() => setActiveTab('templates')}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${activeTab === 'templates' ? 'border-amber-600 text-fg' : 'border-transparent text-fg-muted'}`}
        >
          Templates & test
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`border-b-2 px-3 py-2 text-sm font-medium ${activeTab === 'history' ? 'border-amber-600 text-fg' : 'border-transparent text-fg-muted'}`}
        >
          Delivery history
        </button>
      </div>

      {activeTab === 'templates' ? (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <section className="space-y-4 rounded-xl border border-border bg-surface p-4">
            <div className="flex items-center gap-2">
              <Mail className="h-4 w-4 text-amber-700" />
              <h2 className="text-sm font-semibold text-fg">Transactional template library</h2>
            </div>
            <label className="block space-y-1.5">
              <Label htmlFor="email-template">Email template</Label>
              <select
                id="email-template"
                value={selectedKey}
                onChange={(event) => setSelectedKey(event.target.value as EmailTemplateKey)}
                className="h-10 w-full rounded-md border border-border bg-white px-3 text-sm text-fg"
              >
                {EMAIL_TEMPLATE_CATALOG.map((template) => (
                  <option key={template.key} value={template.key}>{template.label}</option>
                ))}
              </select>
            </label>
            <div className="rounded-lg bg-surface-muted p-3">
              <p className="text-sm font-semibold text-fg">{selectedTemplate.label}</p>
              <p className="mt-1 text-xs leading-5 text-fg-muted">{selectedTemplate.description}</p>
              <p className="mt-2 text-xs"><span className="font-semibold">Trigger:</span> {selectedTemplate.trigger}</p>
              <p className="mt-2 text-xs text-fg-muted">Subject: {preview.subject}</p>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="test-recipient">Send test email to</Label>
              <Input
                id="test-recipient"
                type="email"
                value={recipient}
                onChange={(event) => setRecipient(event.target.value)}
                placeholder="you@example.com"
                autoComplete="email"
              />
              <p className="text-xs text-fg-muted">Test messages are recorded in the private outbox and use the same Resend delivery path.</p>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={handleSendTest} disabled={pending}>
                <Send className="mr-2 h-4 w-4" /> Send test email
              </Button>
              <Button type="button" variant="outline" onClick={handleDispatchNow} disabled={pending}>
                <RefreshCw className="mr-2 h-4 w-4" /> Process queue now
              </Button>
            </div>

            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-xs leading-5 text-blue-900">
              <strong>Authentication email templates are separate.</strong> Signup confirmation, password recovery, magic links and staff invitations continue through Supabase Auth SMTP. They are not sent through this business notification queue.
            </div>
          </section>

          <section className="overflow-hidden rounded-xl border border-border bg-surface">
            <div className="border-b border-border p-3">
              <p className="text-sm font-semibold text-fg">Live template preview</p>
              <p className="mt-1 text-xs text-fg-muted">Sample data only. Real emails use values from the business transaction.</p>
            </div>
            <iframe
              title={`${selectedTemplate.label} preview`}
              srcDoc={preview.html}
              sandbox=""
              className="h-[620px] w-full bg-[#f7f5f1]"
            />
          </section>
        </div>
      ) : (
        <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-fg">Recent email activity</h2>
              <p className="mt-1 text-xs text-fg-muted">Latest 50 queue records and Resend delivery updates.</p>
            </div>
            <Button type="button" variant="outline" size="sm" onClick={() => router.refresh()}>
              <RefreshCw className="mr-2 h-3.5 w-3.5" /> Refresh
            </Button>
          </div>

          {logs.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-fg-muted">
              No email records yet. Apply the Stage 1 migration and send a test email to begin.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[980px] text-left text-sm">
                <thead className="border-b border-border text-xs text-fg-muted">
                  <tr>
                    <th className="px-3 py-2 font-medium">Template</th>
                    <th className="px-3 py-2 font-medium">Version</th>
                    <th className="px-3 py-2 font-medium">Recipient</th>
                    <th className="px-3 py-2 font-medium">Queue status</th>
                    <th className="px-3 py-2 font-medium">Delivery</th>
                    <th className="px-3 py-2 font-medium">Attempts</th>
                    <th className="px-3 py-2 font-medium">Last error</th>
                    <th className="px-3 py-2 font-medium">Created</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {logs.map((log) => (
                    <tr key={log.id}>
                      <td className="px-3 py-3 font-medium text-fg">{EMAIL_TEMPLATE_CATALOG.find((t) => t.key === log.template_key)?.label ?? log.template_key}{log.idempotency_key.startsWith('test:') ? <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">TEST</span> : null}</td>
                      <td className="px-3 py-3 text-xs text-fg-muted">{log.template_version}</td>
                      <td className="px-3 py-3 text-fg-muted">{log.recipient_email}</td>
                      <td className="px-3 py-3"><StatusPill value={log.status} /></td>
                      <td className="px-3 py-3"><StatusPill value={log.delivery_status} /></td>
                      <td className="px-3 py-3 tabular-nums text-fg-muted">{log.attempts}</td>
                      <td className="max-w-[260px] px-3 py-3 text-xs text-rose-700" title={log.last_error ?? undefined}>{log.last_error ? `${log.last_error.slice(0, 100)}${log.last_error.length > 100 ? '…' : ''}` : '—'}</td>
                      <td className="px-3 py-3 whitespace-nowrap text-xs text-fg-muted">{formatDate(log.created_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {logs.some((log) => log.last_error) ? (
            <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
              Some messages have delivery or provider errors. Review the Last error column and retry the queue after correcting the underlying issue.
            </div>
          ) : null}
        </section>
      )}
    </div>
  )
}

function Metric({ label, value, icon }: { label: string; value: number; icon: React.ReactNode }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-border bg-surface p-4">
      <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-amber-50 text-amber-800">{icon}</div>
      <div>
        <p className="text-xl font-semibold tabular-nums text-fg">{value}</p>
        <p className="text-xs text-fg-muted">{label}</p>
      </div>
    </div>
  )
}

function StatusPill({ value }: { value: string }) {
  return (
    <span className={`inline-flex rounded-full px-2 py-1 text-[11px] font-semibold capitalize ${STATUS_STYLES[value] ?? 'bg-slate-100 text-slate-700'}`}>
      {value.replaceAll('_', ' ')}
    </span>
  )
}
