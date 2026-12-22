import Link from 'next/link'
import { requireRole } from '@/lib/guard'
import { PageHeader } from '@/components/primitives/page-header'

export const dynamic = 'force-dynamic'

const money = (value: unknown) => `₹${Number(value ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const date = (value: string) => new Date(value).toLocaleDateString('en-IN')

export default async function LooseDiamondSalesPage() {
  const { supabase } = await requireRole(['admin', 'manager', 'sales', 'accountant'])
  const db = supabase as any
  const { data: sales, error } = await db
    .from('loose_diamond_sales')
    .select('id, sale_number, invoice_id, customer_id, sale_date, status, sale_mode, subtotal, tax_amount, total, created_at')
    .order('sale_date', { ascending: false })
    .order('created_at', { ascending: false })

  if (error) {
    return <div className="rounded-lg border border-red-300 bg-red-50 p-4 text-sm text-red-800">Loose diamond sales register could not be loaded. Apply the loose-diamond sales migration first. Details: {error.message}</div>
  }

  const rows = sales ?? []
  const customerIds = Array.from(new Set(rows.map((r: any) => r.customer_id).filter(Boolean)))
  const invoiceIds = rows.map((r: any) => r.invoice_id).filter(Boolean)
  const saleIds = rows.map((r: any) => r.id)
  const [{ data: customers }, { data: invoices }, { data: saleItems }] = await Promise.all([
    customerIds.length ? db.from('customers').select('id, name, phone').in('id', customerIds) : Promise.resolve({ data: [] }),
    invoiceIds.length ? db.from('invoices').select('id, invoice_number, amount_paid, balance, payment_status').in('id', invoiceIds) : Promise.resolve({ data: [] }),
    saleIds.length ? db.from('loose_diamond_sale_items').select('sale_id, line_type, inventory_tag_snapshot, description_snapshot, quantity, unit, carat, subtotal').in('sale_id', saleIds) : Promise.resolve({ data: [] }),
  ])
  const customerMap = Object.fromEntries((customers ?? []).map((c: any) => [c.id, c]))
  const invoiceMap = Object.fromEntries((invoices ?? []).map((i: any) => [i.id, i]))
  const itemMap: Record<string, any[]> = {}
  for (const item of saleItems ?? []) (itemMap[item.sale_id] ??= []).push(item)

  const completedRows = rows.filter((r: any) => r.status === 'completed')
  const completedIds = new Set(completedRows.map((r: any) => r.id))
  const totalValue = completedRows.reduce((sum: number, r: any) => sum + Number(r.total ?? 0), 0)
  const totalCarat = (saleItems ?? []).filter((r: any) => completedIds.has(r.sale_id)).reduce((sum: number, r: any) => sum + Number(r.quantity ?? r.carat ?? 0), 0)

  return (
    <div className="space-y-6">
      <PageHeader
        title="Loose Diamond Sales"
        description="Dedicated register for tracked-inventory and manual loose-diamond sales. Each completed sale is linked to a GST invoice and line-level audit history."
        backHref="/invoices"
        backLabel="Back to invoices"
      />
      <div className="flex flex-wrap gap-2">
        <Link href="/loose-diamond-sales/new" className="rounded-md bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800">New loose diamond sale</Link>
        <Link href="/loose-diamond-sales/report/print" className="rounded-md border border-border bg-surface px-4 py-2 text-sm font-semibold text-fg hover:bg-surface-muted">Print / Save sales register PDF</Link>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-border bg-surface p-4"><p className="text-xs text-fg-muted">Completed sales</p><p className="mt-1 text-2xl font-semibold">{completedRows.length}</p></div>
        <div className="rounded-lg border border-border bg-surface p-4"><p className="text-xs text-fg-muted">Total carats sold</p><p className="mt-1 text-2xl font-semibold">{totalCarat.toFixed(3)} ct</p></div>
        <div className="rounded-lg border border-border bg-surface p-4"><p className="text-xs text-fg-muted">Sales value</p><p className="mt-1 text-2xl font-semibold">{money(totalValue)}</p></div>
      </div>
      <div className="overflow-hidden rounded-lg border border-border bg-surface">
        <div className="border-b border-border px-4 py-3"><h2 className="text-sm font-semibold">Loose diamond sales register</h2><p className="mt-0.5 text-xs text-fg-muted">Open a sale to verify each manual line or tracked stone, payment and linked tax invoice.</p></div>
        {rows.length === 0 ? (
          <div className="p-10 text-center text-sm text-fg-muted">No loose diamond sales recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead className="bg-surface-muted text-left text-xs text-fg-muted"><tr><th className="px-4 py-3">Sale No. / Date</th><th className="px-4 py-3">Customer</th><th className="px-4 py-3">Mode / Items</th><th className="px-4 py-3 text-right">Carat</th><th className="px-4 py-3 text-right">Invoice Total</th><th className="px-4 py-3 text-right">Paid</th><th className="px-4 py-3 text-right">Balance</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">PDF</th></tr></thead>
              <tbody className="divide-y divide-border">
                {rows.map((sale: any) => {
                  const customer = customerMap[sale.customer_id]
                  const invoice = invoiceMap[sale.invoice_id]
                  const stones = itemMap[sale.id] ?? []
                  const carats = stones.reduce((sum: number, i: any) => sum + Number(i.quantity ?? i.carat ?? 0), 0)
                  return <tr key={sale.id} className="hover:bg-surface-muted/50">
                    <td className="px-4 py-3"><Link className="font-semibold text-brand-700 hover:underline" href={`/loose-diamond-sales/${sale.id}`}>{sale.sale_number}</Link><div className="text-xs text-fg-muted">{date(sale.sale_date)}</div></td>
                    <td className="px-4 py-3"><div className="font-medium">{customer?.name ?? 'Customer'}</div><div className="text-xs text-fg-muted">{customer?.phone ?? ''}</div></td>
                    <td className="px-4 py-3"><div className="text-xs font-semibold uppercase text-fg-muted">{sale.sale_mode ?? 'tracked'}</div>{stones.length} line(s)<div className="max-w-[220px] truncate text-xs text-fg-muted">{stones.map((s: any) => s.line_type === 'manual' ? s.description_snapshot : s.inventory_tag_snapshot).join(', ')}</div></td>
                    <td className="px-4 py-3 text-right tabular-nums">{carats.toFixed(sale.sale_mode === 'manual' ? 2 : 3)}</td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">{money(sale.total)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(invoice?.amount_paid)}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{money(invoice?.balance)}</td>
                    <td className="px-4 py-3"><span className={`rounded-full px-2 py-1 text-xs ${sale.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-700'}`}>{sale.status}</span></td>
                    <td className="px-4 py-3"><Link className="text-sm font-medium text-brand-700 hover:underline" href={`/invoices/print/${sale.invoice_id}`} target="_blank">Invoice PDF</Link></td>
                  </tr>
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
