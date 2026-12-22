import Link from 'next/link'
import { requireRole } from '@/lib/guard'
import { getCompanySettings, formatAddress } from '@/lib/company-settings'
import { PrintButton } from './print-button'

export const dynamic = 'force-dynamic'
const money = (value: unknown) => Number(value ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export default async function LooseDiamondSalesRegisterPrintPage() {
  const { supabase } = await requireRole(['admin', 'manager', 'sales', 'accountant'])
  const db = supabase as any
  const company = await getCompanySettings(supabase)
  const [{ data: sales }, { data: customers }] = await Promise.all([
    db.from('loose_diamond_sales').select('*').order('sale_date', { ascending: false }).order('created_at', { ascending: false }),
    db.from('customers').select('id, name, gstin'),
  ])
  const saleIds = (sales ?? []).map((s: any) => s.id)
  const invoiceIds = (sales ?? []).map((s: any) => s.invoice_id)
  const [{ data: items }, { data: invoices }] = await Promise.all([
    saleIds.length ? db.from('loose_diamond_sale_items').select('sale_id, line_type, inventory_tag_snapshot, certificate_number_snapshot, description_snapshot, quantity, unit, carat, rate_per_carat, tax_rate, hsn_code, subtotal, tax_amount, total').in('sale_id', saleIds).order('line_type') : Promise.resolve({ data: [] }),
    invoiceIds.length ? db.from('invoices').select('id, invoice_number, amount_paid, balance').in('id', invoiceIds) : Promise.resolve({ data: [] }),
  ])
  const customerMap = Object.fromEntries((customers ?? []).map((c: any) => [c.id, c]))
  const invoiceMap = Object.fromEntries((invoices ?? []).map((i: any) => [i.id, i]))
  const itemMap: Record<string, any[]> = {}
  for (const item of items ?? []) (itemMap[item.sale_id] ??= []).push(item)
  const address = formatAddress(company)

  return <div className="min-h-screen bg-slate-100 p-4 text-slate-900 print:bg-white print:p-0">
    <style dangerouslySetInnerHTML={{ __html: '@page{size:A4 landscape;margin:10mm} @media print{html,body{margin:0;padding:0;-webkit-print-color-adjust:exact;print-color-adjust:exact}}' }} />
    <div className="mx-auto mb-4 flex max-w-[297mm] items-center justify-between print:hidden"><Link href="/loose-diamond-sales" className="text-sm font-medium text-slate-700">← Back to register</Link><PrintButton /></div>
    <main className="mx-auto min-h-[190mm] max-w-[277mm] bg-white p-6 shadow-lg print:min-h-0 print:max-w-none print:p-0 print:shadow-none">
      <div className="mb-4 border-b border-slate-400 pb-3"><h1 className="text-center text-lg font-bold">Loose Diamond Sales Register</h1><p className="text-center text-sm font-semibold">{company.name}</p>{address && <p className="text-center text-xs">{address}</p>}<p className="mt-1 text-center text-[10px] text-slate-600">Generated on {new Date().toLocaleDateString('en-IN')}</p></div>
      <table className="w-full border-collapse text-[9px]"><thead><tr className="bg-slate-100">{['Sr.','Sale No.','Date','Invoice No.','Customer','Entry / Description','Certificate','Qty (ct)','Rate / ct','HSN','GST %','Taxable','GST Amt','Total','Paid','Balance','Status'].map((h) => <th key={h} className="border border-slate-500 px-1.5 py-1.5 text-left">{h}</th>)}</tr></thead><tbody>{(sales ?? []).flatMap((sale: any, index: number) => {
        const c = customerMap[sale.customer_id]
        const inv = invoiceMap[sale.invoice_id]
        const saleItems = itemMap[sale.id] ?? []
        return (saleItems.length ? saleItems : [null]).map((item: any, itemIndex: number) => <tr key={`${sale.id}-${itemIndex}`}>
          {itemIndex === 0 && <><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1 text-center">{index + 1}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1">{sale.sale_number}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1">{new Date(sale.sale_date).toLocaleDateString('en-IN')}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1">{inv?.invoice_number ?? '—'}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1">{c?.name ?? '—'}{c?.gstin ? <div>{c.gstin}</div> : null}</td></>}
          <td className="border border-slate-400 px-1 py-1">{item ? (item.line_type === 'manual' ? `${item.description_snapshot} (manual)` : item.inventory_tag_snapshot) : '—'}</td><td className="border border-slate-400 px-1 py-1">{item?.certificate_number_snapshot ?? '—'}</td><td className="border border-slate-400 px-1 py-1 text-right">{item ? Number(item.quantity ?? item.carat).toFixed(item.line_type === 'manual' ? 2 : 3) : '—'}</td><td className="border border-slate-400 px-1 py-1 text-right">{item ? money(item.rate_per_carat) : '—'}</td><td className="border border-slate-400 px-1 py-1">{item?.hsn_code ?? '—'}</td><td className="border border-slate-400 px-1 py-1 text-right">{item ? `${Number(item.tax_rate ?? 0).toFixed(2)}%` : '—'}</td><td className="border border-slate-400 px-1 py-1 text-right">{item ? money(item.subtotal) : '—'}</td><td className="border border-slate-400 px-1 py-1 text-right">{item ? money(item.tax_amount) : '—'}</td>{itemIndex === 0 && <><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1 text-right">{money(sale.total)}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1 text-right">{money(inv?.amount_paid)}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1 text-right">{money(inv?.balance)}</td><td rowSpan={Math.max(saleItems.length,1)} className="border border-slate-400 px-1 py-1">{sale.status}</td></>}
        </tr>)
      })}</tbody><tfoot><tr className="font-bold"><td colSpan={7} className="border border-slate-500 px-2 py-2 text-right">Total</td><td className="border border-slate-500 px-1 py-2 text-right">{(items ?? []).reduce((s: number, i: any) => s + Number(i.quantity ?? i.carat ?? 0), 0).toFixed(3)}</td><td className="border border-slate-500 px-1 py-2" /><td className="border border-slate-500 px-1 py-2" /><td className="border border-slate-500 px-1 py-2" /><td className="border border-slate-500 px-1 py-2 text-right">{money((sales ?? []).reduce((s: number, v: any) => s + Number(v.subtotal ?? 0), 0))}</td><td className="border border-slate-500 px-1 py-2 text-right">{money((sales ?? []).reduce((s: number, v: any) => s + Number(v.tax_amount ?? 0), 0))}</td><td className="border border-slate-500 px-1 py-2 text-right">{money((sales ?? []).reduce((s: number, v: any) => s + Number(v.total ?? 0), 0))}</td><td className="border border-slate-500 px-1 py-2 text-right">{money((invoices ?? []).reduce((s: number, v: any) => s + Number(v.amount_paid ?? 0), 0))}</td><td className="border border-slate-500 px-1 py-2 text-right">{money((invoices ?? []).reduce((s: number, v: any) => s + Number(v.balance ?? 0), 0))}</td><td className="border border-slate-500 px-1 py-2" /></tr></tfoot></table>
      <p className="mt-3 text-[9px] text-slate-600">This register is for internal verification. Use the linked tax invoice PDF for the statutory customer invoice and the sale detail page for individual stone snapshots.</p>
    </main>
  </div>
}
