import Link from 'next/link'
import { notFound } from 'next/navigation'
import { requireRole } from '@/lib/guard'
import { PageHeader } from '@/components/primitives/page-header'

export const dynamic = 'force-dynamic'
const money = (value: unknown) => `₹${Number(value ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export default async function LooseDiamondSaleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const { supabase, role } = await requireRole(['admin', 'manager', 'sales', 'accountant'])
  const db = supabase as any
  const { data: sale, error } = await db.from('loose_diamond_sales').select('*').eq('id', id).maybeSingle()
  if (error || !sale) notFound()

  const showCosts = ['admin', 'manager', 'accountant'].includes(role)
  const [{ data: customer }, { data: invoice }, { data: items }, { data: costRows }] = await Promise.all([
    db.from('customers').select('id, name, phone, email, gstin, address, city, state, pincode').eq('id', sale.customer_id).maybeSingle(),
    db.from('invoices').select('id, invoice_number, invoice_date, status, payment_status, subtotal, tax_amount, round_off, total, amount_paid, balance, place_of_supply').eq('id', sale.invoice_id).maybeSingle(),
    db.from('loose_diamond_sale_items').select('id, sale_id, invoice_item_id, stone_item_id, line_type, quantity, unit, hsn_code, inventory_tag_snapshot, certificate_number_snapshot, certificate_issuer_snapshot, verification_url_snapshot, category, description_snapshot, shape, color, clarity, cut, polish, symmetry, fluorescence, carat, rate_per_carat, tax_rate, subtotal, tax_amount, total, created_at').eq('sale_id', id).order('inventory_tag_snapshot'),
    showCosts ? db.rpc('rpc_get_loose_diamond_sale_costs', { p_sale_id: id }) : Promise.resolve({ data: [] }),
  ])
  const costMap = Object.fromEntries((costRows ?? []).map((row: any) => [row.sale_item_id, row.cost_per_carat]))
  const { data: payments } = await db.from('invoice_payments').select('payment_date, payment_method, reference, amount, voided_at').eq('invoice_id', sale.invoice_id).order('payment_date')
  const activePayments = (payments ?? []).filter((p: any) => !p.voided_at)
  const address = [customer?.address, customer?.city, customer?.state, customer?.pincode].filter(Boolean).join(', ')

  return <div className="space-y-6">
    <PageHeader title={sale.sale_number} description={`${sale.sale_mode === 'manual' ? 'Manual loose diamond sale' : 'Tracked-inventory loose diamond sale'} · ${new Date(sale.sale_date).toLocaleDateString('en-IN')}`} backHref="/loose-diamond-sales" backLabel="Back to sales register" />
    <div className="flex flex-wrap gap-2">
      <Link href={`/invoices/print/${sale.invoice_id}`} target="_blank" className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white">Open tax invoice PDF</Link>
      <Link href={`/invoices/${sale.invoice_id}`} className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-semibold">Open invoice record</Link>
      <Link href="/loose-diamond-sales/report/print" target="_blank" className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-semibold">Sales register PDF</Link>
    </div>
    <div className="grid gap-4 lg:grid-cols-3">
      <section className="rounded-lg border border-border bg-surface p-4"><p className="text-xs text-fg-muted">Customer</p><p className="mt-1 font-semibold">{customer?.name ?? '—'}</p><p className="text-sm text-fg-muted">{customer?.phone ?? ''}</p><p className="mt-2 text-xs text-fg-muted">{address}</p>{customer?.gstin && <p className="mt-1 text-xs">GSTIN: {customer.gstin}</p>}</section>
      <section className="rounded-lg border border-border bg-surface p-4"><p className="text-xs text-fg-muted">Linked GST invoice</p><p className="mt-1 font-semibold">{invoice?.invoice_number ?? '—'}</p><p className="text-sm text-fg-muted">{invoice?.invoice_date ? new Date(invoice.invoice_date).toLocaleDateString('en-IN') : ''}</p><p className="mt-2 text-xs text-fg-muted">Invoice status: {invoice?.status ?? '—'} · Payment: {invoice?.payment_status ?? '—'}</p></section>
      <section className="rounded-lg border border-border bg-surface p-4"><p className="text-xs text-fg-muted">Sale total</p><p className="mt-1 text-2xl font-bold">{money(invoice?.total ?? sale.total)}</p><p className="mt-1 text-xs text-fg-muted">Paid {money(invoice?.amount_paid)} · Balance {money(invoice?.balance)}</p></section>
    </div>
    <section className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="border-b border-border p-4"><h2 className="text-sm font-semibold">Sale-line verification</h2><p className="mt-1 text-xs text-fg-muted">These are the immutable line snapshots captured when this invoice was issued. Manual lines are invoice-only and do not change tagged inventory.</p></div>
      <div className="overflow-x-auto"><table className="w-full min-w-[1000px] text-sm"><thead className="bg-surface-muted text-left text-xs text-fg-muted"><tr><th className="px-3 py-3">Entry / Stock tag</th><th className="px-3 py-3">Certificate</th><th className="px-3 py-3">Description / 4Cs</th><th className="px-3 py-3 text-right">Quantity (ct)</th>{showCosts && <th className="px-3 py-3 text-right">Cost / ct</th>}<th className="px-3 py-3 text-right">Sale / ct</th><th className="px-3 py-3 text-right">Taxable value</th><th className="px-3 py-3 text-right">GST % / Amt</th><th className="px-3 py-3 text-right">Line total</th></tr></thead><tbody className="divide-y divide-border">{(items ?? []).map((item: any) => <tr key={item.id}><td className="px-3 py-3 font-mono text-xs font-semibold">{item.line_type === 'manual' ? <span className="font-sans text-slate-600">Manual entry</span> : item.inventory_tag_snapshot}</td><td className="px-3 py-3">{item.line_type === 'manual' ? 'Not supplied' : item.certificate_number_snapshot ? <>{item.verification_url_snapshot ? <a href={item.verification_url_snapshot} target="_blank" rel="noreferrer" className="font-medium text-brand-700 hover:underline">{item.certificate_number_snapshot}</a> : item.certificate_number_snapshot}<div className="text-xs text-fg-muted">{item.certificate_issuer_snapshot ?? ''}</div></> : '—'}</td><td className="px-3 py-3"><div className="font-medium">{item.description_snapshot}</div><div className="text-xs text-fg-muted">{item.line_type === 'manual' ? `Manual · ${item.category === 'lab_grown' ? 'Lab-grown' : 'Natural'} · HSN ${item.hsn_code ?? '—'}` : [item.shape, item.color, item.clarity, item.cut, item.polish, item.symmetry, item.fluorescence].filter(Boolean).join(' · ')}</div></td><td className="px-3 py-3 text-right tabular-nums">{Number(item.quantity ?? item.carat).toFixed(item.line_type === 'manual' ? 2 : 3)}</td>{showCosts && <td className="px-3 py-3 text-right tabular-nums">{item.line_type === 'manual' ? '—' : money(costMap[item.id])}</td>}<td className="px-3 py-3 text-right tabular-nums">{money(item.rate_per_carat)} / ct</td><td className="px-3 py-3 text-right tabular-nums">{money(item.subtotal)}</td><td className="px-3 py-3 text-right tabular-nums">{Number(item.tax_rate ?? 0).toFixed(2)}%<div className="text-xs text-fg-muted">{money(item.tax_amount)}</div></td><td className="px-3 py-3 text-right font-semibold tabular-nums">{money(item.total)}</td></tr>)}</tbody></table></div>
      <div className="grid gap-4 border-t border-border p-4 sm:grid-cols-2">
        <div><h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-fg-muted">Payments</h3>{activePayments.length ? <div className="space-y-2">{activePayments.map((p: any, i: number) => <div key={i} className="flex justify-between gap-4 text-sm"><span>{new Date(p.payment_date).toLocaleDateString('en-IN')} · {p.payment_method}{p.reference ? ` · ${p.reference}` : ''}</span><strong>{money(p.amount)}</strong></div>)}</div> : <p className="text-sm text-fg-muted">No payment recorded.</p>}</div>
        <div className="ml-auto w-full max-w-sm space-y-2 text-sm"><div className="flex justify-between"><span className="text-fg-muted">Taxable value</span><span>{money(invoice?.subtotal ?? sale.subtotal)}</span></div><div className="flex justify-between"><span className="text-fg-muted">GST</span><span>{money(invoice?.tax_amount ?? sale.tax_amount)}</span></div><div className="flex justify-between"><span className="text-fg-muted">Round off</span><span>{money(invoice?.round_off)}</span></div><div className="flex justify-between border-t border-border pt-2 text-base font-bold"><span>Total</span><span>{money(invoice?.total ?? sale.total)}</span></div><div className="flex justify-between"><span className="text-fg-muted">Paid</span><span>{money(invoice?.amount_paid)}</span></div><div className="flex justify-between font-semibold"><span>Balance</span><span>{money(invoice?.balance)}</span></div></div>
      </div>
    </section>
  </div>
}
