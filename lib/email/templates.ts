export const EMAIL_TEMPLATE_VERSION = '2026-12-11.1'

export type EmailTemplateKey =
  | 'customer_welcome'
  | 'order_received'
  | 'order_confirmed'
  | 'order_shipped'
  | 'order_delivered'
  | 'order_cancelled'
  | 'invoice_issued'
  | 'payment_received'
  | 'return_received'
  | 'return_completed'
  | 'refund_processed'
  | 'repair_received'
  | 'repair_ready'
  | 'repair_delivered'
  | 'new_order_staff_alert'
  | 'payment_received_staff_alert'
  | 'refund_staff_alert'
  | 'repair_job_staff_alert'

export type EmailTemplateDefinition = {
  key: EmailTemplateKey
  label: string
  description: string
  trigger: string
}

export const EMAIL_TEMPLATE_CATALOG: EmailTemplateDefinition[] = [
  { key: 'customer_welcome', label: 'Customer welcome', description: 'Welcomes a customer after the Supabase Auth email address is confirmed.', trigger: 'Active customer profile with confirmed email' },
  { key: 'order_received', label: 'Order received', description: 'Confirms that the online order has been placed.', trigger: 'Order created' },
  { key: 'order_confirmed', label: 'Order confirmed', description: 'Confirms order acceptance or payment confirmation.', trigger: 'Order becomes paid or confirmed' },
  { key: 'order_shipped', label: 'Order shipped', description: 'Notifies the customer that their order has shipped.', trigger: 'Order becomes shipped' },
  { key: 'order_delivered', label: 'Order delivered', description: 'Confirms that the order has been marked delivered.', trigger: 'Order becomes delivered' },
  { key: 'order_cancelled', label: 'Order cancelled', description: 'Explains that the order was cancelled.', trigger: 'Order becomes cancelled' },
  { key: 'invoice_issued', label: 'Invoice issued', description: 'Notifies the customer when an invoice is issued.', trigger: 'Invoice inserted as issued or draft becomes issued' },
  { key: 'payment_received', label: 'Payment received', description: 'Sends a receipt when an invoice payment is recorded.', trigger: 'Invoice payment inserted' },
  { key: 'return_received', label: 'Return received', description: 'Acknowledges a return that is still awaiting completion.', trigger: 'Return created in pending or received status' },
  { key: 'return_completed', label: 'Return completed', description: 'Confirms a return that has been completed.', trigger: 'Return created as completed or later marked completed' },
  { key: 'refund_processed', label: 'Refund recorded', description: 'Confirms that a refund payment record was created; it does not claim provider settlement is complete.', trigger: 'Refund payment inserted' },
  { key: 'repair_received', label: 'Repair received', description: 'Acknowledges a new repair or alteration job.', trigger: 'Repair/alteration job created' },
  { key: 'repair_ready', label: 'Repair ready', description: 'Notifies the customer that repair work is ready.', trigger: 'Repair/alteration job becomes completed' },
  { key: 'repair_delivered', label: 'Repair delivered', description: 'Confirms repair delivery.', trigger: 'Repair/alteration job becomes delivered' },
  { key: 'new_order_staff_alert', label: 'New order — staff alert', description: 'Alerts active administrators and staff about a new online order.', trigger: 'Order created' },
  { key: 'payment_received_staff_alert', label: 'Payment received — staff alert', description: 'Alerts active administrators and staff when an invoice payment is recorded.', trigger: 'Invoice payment inserted' },
  { key: 'refund_staff_alert', label: 'Refund recorded — staff alert', description: 'Alerts active administrators and staff when a refund payment is recorded.', trigger: 'Refund payment inserted' },
  { key: 'repair_job_staff_alert', label: 'New repair — staff alert', description: 'Alerts active administrators and staff about a new repair job.', trigger: 'Repair/alteration job created' },
]

export type EmailCompany = {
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

export type RenderedEmail = {
  subject: string
  html: string
  text: string
}

export type EmailTemplateData = Record<string, unknown>

function value(data: EmailTemplateData, key: string, fallback = ''): string {
  const raw = data[key]
  if (raw === null || raw === undefined) return fallback
  return String(raw).trim() || fallback
}

function escapeHtml(input: string): string {
  return input
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function money(input: string, currency = 'INR'): string {
  const amount = Number(input)
  if (!Number.isFinite(amount)) return input || '—'
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency,
      maximumFractionDigits: 2,
    }).format(amount)
  } catch {
    return `${currency} ${amount.toFixed(2)}`
  }
}

function safeSubject(subject: string): string {
  return subject.replace(/[\r\n\t]+/g, ' ').trim().slice(0, 200)
}

function siteLink(siteUrl: string, path: string): string {
  try {
    const base = new URL(siteUrl)
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return 'https://example.invalid'
    return new URL(path, base).toString()
  } catch {
    return 'https://example.invalid'
  }
}

function contentFor(key: EmailTemplateKey, data: EmailTemplateData, companyName: string) {
  const customer = value(data, 'customer_name', 'there')
  const orderNo = value(data, 'order_number', 'your order')
  const invoiceNo = value(data, 'invoice_number', 'your invoice')
  const returnNo = value(data, 'return_number', 'your return')
  const jobNo = value(data, 'job_number', 'your repair')
  const currency = value(data, 'currency', 'INR')
  const amount = money(value(data, 'total'), currency)
  const paid = money(value(data, 'payment_amount'), currency)
  const refund = money(value(data, 'refund_amount'), currency)

  const map: Record<EmailTemplateKey, { subject: string; title: string; message: string; details: Array<[string, string]>; cta: string }> = {
    customer_welcome: {
      subject: `Welcome to ${companyName}`,
      title: `Welcome to ${companyName}`,
      message: `Hello ${customer}, your customer account is ready. You can now view your orders and manage your account online.`,
      details: [], cta: 'Visit your account',
    },
    order_received: {
      subject: `Order ${orderNo} received`, title: 'We received your order',
      message: `Hello ${customer}, thank you for shopping with ${companyName}. Your order has been received and is being reviewed.`,
      details: [['Order number', orderNo], ['Order total', amount], ['Status', value(data, 'status', 'Received')]], cta: 'View my orders',
    },
    order_confirmed: {
      subject: `Order ${orderNo} confirmed`, title: 'Your order is confirmed',
      message: `Hello ${customer}, your order has been confirmed. Thank you for choosing ${companyName}.`,
      details: [['Order number', orderNo], ['Order total', amount]], cta: 'View my orders',
    },
    order_shipped: {
      subject: `Order ${orderNo} shipped`, title: 'Your order is on its way',
      message: `Hello ${customer}, your order has been marked as shipped. Sign in to your account for the latest shipping information.`,
      details: [['Order number', orderNo]], cta: 'View my orders',
    },
    order_delivered: {
      subject: `Order ${orderNo} delivered`, title: 'Your order has been delivered',
      message: `Hello ${customer}, our records show that your order has been marked as delivered. Thank you for shopping with ${companyName}.`,
      details: [['Order number', orderNo]], cta: 'View my orders',
    },
    order_cancelled: {
      subject: `Order ${orderNo} cancelled`, title: 'Your order was cancelled',
      message: `Hello ${customer}, your order has been cancelled. Contact ${companyName} if you need help with the cancellation or settlement.`,
      details: [['Order number', orderNo]], cta: 'View my orders',
    },
    invoice_issued: {
      subject: `Invoice ${invoiceNo} from ${companyName}`, title: 'Your invoice is ready',
      message: `Hello ${customer}, invoice ${invoiceNo} has been issued. You can sign in to your account to view the associated order and invoice details.`,
      details: [['Invoice number', invoiceNo], ['Invoice total', amount], ['Outstanding balance', money(value(data, 'balance'), currency)]], cta: 'View my account',
    },
    payment_received: {
      subject: `Payment receipt ${value(data, 'receipt_number', invoiceNo)}`, title: 'We received your payment',
      message: `Hello ${customer}, we have recorded your payment. Thank you.`,
      details: [['Receipt number', value(data, 'receipt_number', '—')], ['Invoice number', invoiceNo], ['Amount received', paid], ['Payment method', value(data, 'payment_method', '—')], ['Reference', value(data, 'payment_reference', '—')]], cta: 'View my account',
    },
    return_received: {
      subject: `Return ${returnNo} received`, title: 'Your return request is recorded',
      message: `Hello ${customer}, we have recorded your return details. Our team will review the request and update you.`,
      details: [['Return number', returnNo], ['Return type', value(data, 'return_type', '—')], ['Date', value(data, 'return_date', '—')]], cta: 'View my account',
    },
    return_completed: {
      subject: `Return ${returnNo} completed`, title: 'Your return is completed',
      message: `Hello ${customer}, your return has been marked as completed. Any refund or exchange settlement is recorded separately.`,
      details: [['Return number', returnNo], ['Return type', value(data, 'return_type', '—')], ['Refund amount', refund]], cta: 'View my account',
    },
    refund_processed: {
      subject: `Refund ${value(data, 'refund_number', returnNo)} recorded`, title: 'Your refund has been recorded',
      message: `Hello ${customer}, a refund payment record has been created against your return. This message confirms the record only; any payment-provider settlement will be communicated separately.`,
      details: [['Refund number', value(data, 'refund_number', '—')], ['Return number', returnNo], ['Refund amount', refund], ['Payment method', value(data, 'payment_method', '—')], ['Reference', value(data, 'payment_reference', '—')]], cta: 'View my account',
    },
    repair_received: {
      subject: `Repair ${jobNo} received`, title: 'Your repair request is recorded',
      message: `Hello ${customer}, we have registered your repair or alteration job. Our team will keep you updated as the work progresses.`,
      details: [['Job number', jobNo], ['Item', value(data, 'item_description', '—')], ['Expected date', value(data, 'due_date', 'To be confirmed')]], cta: 'View my account',
    },
    repair_ready: {
      subject: `Repair ${jobNo} is ready`, title: 'Your repair is ready',
      message: `Hello ${customer}, your repair or alteration job has been marked as completed. Please contact our team to arrange collection.`,
      details: [['Job number', jobNo], ['Item', value(data, 'item_description', '—')]], cta: 'View my account',
    },
    repair_delivered: {
      subject: `Repair ${jobNo} delivered`, title: 'Your repair has been delivered',
      message: `Hello ${customer}, your repair or alteration job has been marked as delivered. Thank you for choosing ${companyName}.`,
      details: [['Job number', jobNo], ['Item', value(data, 'item_description', '—')]], cta: 'View my account',
    },
    new_order_staff_alert: {
      subject: `New online order ${orderNo}`, title: 'New online order received',
      message: `A new customer order was placed. Review the order in the Minal Gems dashboard.`,
      details: [['Order number', orderNo], ['Customer', customer], ['Customer phone', value(data, 'customer_phone', '—')], ['Order total', amount]], cta: 'Open dashboard',
    },
    payment_received_staff_alert: {
      subject: `Payment recorded for ${invoiceNo}`, title: 'Invoice payment recorded',
      message: `A payment was recorded against a customer invoice. Review the receipt and ledger entry in the dashboard.`,
      details: [['Invoice number', invoiceNo], ['Customer', customer], ['Amount received', paid], ['Payment method', value(data, 'payment_method', '—')], ['Reference', value(data, 'payment_reference', '—')]], cta: 'Open dashboard',
    },
    refund_staff_alert: {
      subject: `Refund recorded ${value(data, 'refund_number', returnNo)}`, title: 'Refund payment recorded',
      message: `A refund payment record was created. Please verify the return, settlement and accounting entry.`,
      details: [['Refund number', value(data, 'refund_number', '—')], ['Return number', returnNo], ['Customer', customer], ['Refund amount', refund], ['Payment method', value(data, 'payment_method', '—')]], cta: 'Open dashboard',
    },
    repair_job_staff_alert: {
      subject: `New repair job ${jobNo}`, title: 'New repair job registered',
      message: `A new repair or alteration job was registered for a customer. Review the job and assign the responsible craftsman.`,
      details: [['Job number', jobNo], ['Customer', customer], ['Item', value(data, 'item_description', '—')], ['Due date', value(data, 'due_date', 'To be confirmed')]], cta: 'Open dashboard',
    },
  }
  return map[key]
}

export function renderEmailTemplate(
  key: EmailTemplateKey,
  data: EmailTemplateData,
  company: EmailCompany = {},
  siteUrl = 'http://localhost:3000',
): RenderedEmail {
  const companyName = company.name?.trim() || 'Minal Gems'
  const content = contentFor(key, data, companyName)
  const isTest = data.test_email === true
  const emailSubject = safeSubject(`${isTest ? '[TEST] ' : ''}${content.subject}`)
  const emailTitle = `${isTest ? '[TEST] ' : ''}${content.title}`
  const emailMessage = isTest
    ? `This is a test email. No business transaction was performed. ${content.message}`
    : content.message
  const logoUrl = company.logo_url && /^https:\/\//i.test(company.logo_url) ? company.logo_url : ''
  const address = [company.address, company.city, company.state, company.pincode].filter(Boolean).join(', ')
  const rows = content.details
    .map(([label, item]) => `<tr><td style="padding:10px 0;color:#78716c;font-size:13px;border-bottom:1px solid #eee7df">${escapeHtml(label)}</td><td style="padding:10px 0;color:#292524;font-size:13px;text-align:right;border-bottom:1px solid #eee7df;font-weight:600">${escapeHtml(item)}</td></tr>`)
    .join('')
  const ctaUrl = siteLink(siteUrl, ['new_order_staff_alert', 'payment_received_staff_alert', 'refund_staff_alert', 'repair_job_staff_alert'].includes(key) ? '/dashboard' : '/account/orders')
  const safeCompany = escapeHtml(companyName)
  const safeTitle = escapeHtml(emailTitle)
  const safeMessage = escapeHtml(emailMessage)
  const footerContact = [company.phone, company.email]
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map(escapeHtml)
    .join(' · ')
  const logo = logoUrl
    ? `<img src="${escapeHtml(logoUrl)}" alt="${safeCompany}" width="52" height="52" style="display:block;width:52px;height:52px;object-fit:contain;margin:0 auto 10px" />`
    : ''
  const html = `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(emailSubject)}</title></head><body style="margin:0;background:#f7f5f1;font-family:Arial,Helvetica,sans-serif;color:#292524"><div style="display:none;max-height:0;overflow:hidden;opacity:0">${safeTitle} — ${safeCompany}</div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#f7f5f1;padding:28px 12px"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:600px;background:#fff;border:1px solid #e7e5e4;border-radius:14px;overflow:hidden"><tr><td align="center" style="padding:30px 28px 18px;border-bottom:1px solid #f0ece7">${logo}<div style="font-size:18px;font-weight:700;letter-spacing:.3px;color:#292524">${safeCompany}</div></td></tr><tr><td style="padding:30px 28px 14px"><h1 style="font-size:23px;line-height:1.3;margin:0 0 14px;color:#292524">${safeTitle}</h1><p style="font-size:15px;line-height:1.7;color:#57534e;margin:0">${safeMessage}</p></td></tr>${rows ? `<tr><td style="padding:12px 28px 8px"><table role="presentation" width="100%" cellspacing="0" cellpadding="0">${rows}</table></td></tr>` : ''}<tr><td align="center" style="padding:22px 28px 30px"><a href="${escapeHtml(ctaUrl)}" style="display:inline-block;background:#292524;color:#fff;text-decoration:none;padding:13px 24px;border-radius:999px;font-weight:600;font-size:14px">${escapeHtml(content.cta)}</a></td></tr><tr><td style="padding:20px 28px;background:#fafaf9;border-top:1px solid #f0ece7;text-align:center"><p style="font-size:12px;line-height:1.6;color:#78716c;margin:0 0 6px">This is an automated service email from ${safeCompany}.</p>${address ? `<p style="font-size:11px;line-height:1.5;color:#a8a29e;margin:0 0 6px">${escapeHtml(address)}</p>` : ''}${footerContact ? `<p style="font-size:11px;color:#a8a29e;margin:0">${footerContact}</p>` : ''}</td></tr></table></td></tr></table></body></html>`
  const text = [
    companyName,
    emailTitle,
    '',
    emailMessage,
    '',
    ...content.details.map(([label, item]) => `${label}: ${item}`),
    '',
    `${content.cta}: ${ctaUrl}`,
    '',
    `Automated service email from ${companyName}.`,
    address,
    footerContact,
  ].filter(Boolean).join('\n')

  return { subject: emailSubject, html, text }
}

export function getEmailTemplateSample(key: EmailTemplateKey): EmailTemplateData {
  const common = { customer_name: 'Aarav Shah', currency: 'INR', total: 24950, balance: 12475, payment_amount: 12475, refund_amount: 3500 }
  const samples: Record<EmailTemplateKey, EmailTemplateData> = {
    customer_welcome: { ...common },
    order_received: { ...common, order_number: 'MG-2026-00125', status: 'pending_payment' },
    order_confirmed: { ...common, order_number: 'MG-2026-00125' },
    order_shipped: { ...common, order_number: 'MG-2026-00125', tracking_info: 'Shipment handed to courier' },
    order_delivered: { ...common, order_number: 'MG-2026-00125' },
    order_cancelled: { ...common, order_number: 'MG-2026-00125', cancelled_reason: 'Customer request' },
    invoice_issued: { ...common, invoice_number: 'INV-2026-00125' },
    payment_received: { ...common, invoice_number: 'INV-2026-00125', receipt_number: 'REC-2026-00125', payment_method: 'UPI', payment_reference: 'UPI123456' },
    return_received: { ...common, return_number: 'RET-2026-00125', return_type: 'refund', return_date: '2026-12-11' },
    return_completed: { ...common, return_number: 'RET-2026-00125', return_type: 'refund', return_date: '2026-12-11' },
    refund_processed: { ...common, refund_number: 'REF-2026-00125', return_number: 'RET-2026-00125', payment_method: 'UPI', payment_reference: 'RF123456' },
    repair_received: { ...common, job_number: 'JOB-2026-00125', item_description: 'Gold ring resize', due_date: '2026-12-18' },
    repair_ready: { ...common, job_number: 'JOB-2026-00125', item_description: 'Gold ring resize' },
    repair_delivered: { ...common, job_number: 'JOB-2026-00125', item_description: 'Gold ring resize' },
    new_order_staff_alert: { ...common, order_number: 'MG-2026-00125', customer_phone: '+91 98765 43210' },
    payment_received_staff_alert: { ...common, invoice_number: 'INV-2026-00125', payment_method: 'UPI', payment_reference: 'UPI123456' },
    refund_staff_alert: { ...common, refund_number: 'REF-2026-00125', return_number: 'RET-2026-00125', payment_method: 'UPI' },
    repair_job_staff_alert: { ...common, job_number: 'JOB-2026-00125', item_description: 'Gold ring resize', due_date: '2026-12-18' },
  }
  return samples[key]
}
