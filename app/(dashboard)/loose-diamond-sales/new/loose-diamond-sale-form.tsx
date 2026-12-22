'use client'

import { useMemo, useState, type FormEvent } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { PageHeader } from '@/components/primitives/page-header'

type Customer = { id: string; name: string; phone: string | null; gstin: string | null; state: string | null }
type Stone = {
  id: string
  inventory_tag: string
  category: string
  stone_name: string | null
  carat: number | string
  shape: string | null
  color: string | null
  clarity: string | null
  cut: string | null
  polish: string | null
  symmetry: string | null
  fluorescence: string | null
  certificate_number: string | null
  certificate_issuer: string | null
  verification_url: string | null
  cost_per_carat?: number | string | null
  selling_per_carat: number | string | null
}
type ManualLine = {
  id: string
  description: string
  category: 'diamond' | 'lab_grown'
  quantity: string
  rate: string
  taxRate: string
  hsnCode: string
}

const money = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const inputClass = 'mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm'
const defaultManualLine = (): ManualLine => ({
  id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
  description: 'Natural Cut & Polish Diamond',
  category: 'diamond',
  quantity: '',
  rate: '',
  taxRate: '1.5',
  hsnCode: '71023910',
})

export function LooseDiamondSaleForm({ customers, stones, showCosts, loadError }: { customers: Customer[]; stones: Stone[]; showCosts: boolean; loadError: string | null }) {
  const router = useRouter()
  const supabase = createClient()
  const [entryMode, setEntryMode] = useState<'tracked' | 'manual'>('tracked')
  const [customerId, setCustomerId] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Record<string, { rate: string }>>({})
  const [taxRate, setTaxRate] = useState('1.5')
  const [manualLines, setManualLines] = useState<ManualLine[]>(() => [defaultManualLine()])
  const [paymentAmount, setPaymentAmount] = useState('')
  const [paymentMethod, setPaymentMethod] = useState('cash')
  const [paymentReference, setPaymentReference] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)

  const visibleStones = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return stones
    return stones.filter((s) => [s.inventory_tag, s.stone_name, s.category, s.shape, s.color, s.clarity, s.cut, s.certificate_number].join(' ').toLowerCase().includes(q))
  }, [search, stones])

  const trackedLines = useMemo(() => stones.filter((s) => selected[s.id]).map((s) => ({
    stone: s,
    rate: Number(selected[s.id].rate) || 0,
    subtotal: Math.round(Number(s.carat) * (Number(selected[s.id].rate) || 0) * 100) / 100,
    tax: Math.round(Number(s.carat) * (Number(selected[s.id].rate) || 0) * (Number(taxRate) || 0)) / 100,
  })), [selected, stones])

  const manualCalculated = useMemo(() => manualLines.map((line) => {
    const quantity = Number(line.quantity) || 0
    const rate = Number(line.rate) || 0
    const taxRateValue = Number(line.taxRate) || 0
    const subtotal = Math.round(quantity * rate * 100) / 100
    const tax = Math.round(subtotal * taxRateValue) / 100
    return { ...line, quantityValue: quantity, rateValue: rate, taxRateValue, subtotal, tax, total: subtotal + tax }
  }), [manualLines])

  const activeLines = entryMode === 'tracked' ? trackedLines : manualCalculated
  const subtotal = entryMode === 'tracked'
    ? trackedLines.reduce((sum, line) => sum + line.subtotal, 0)
    : manualCalculated.reduce((sum, line) => sum + line.subtotal, 0)
  const tax = entryMode === 'tracked'
    ? trackedLines.reduce((sum, line) => sum + Math.round(line.subtotal * (Number(taxRate) || 0)) / 100, 0)
    : manualCalculated.reduce((sum, line) => sum + line.tax, 0)
  const total = subtotal + tax
  const paid = Number(paymentAmount) || 0
  const balance = Math.max(0, total - paid)
  const hasValidManualLine = manualCalculated.some((line) => line.description.trim() && line.quantityValue > 0 && line.rateValue > 0)

  function toggleStone(stone: Stone) {
    setSelected((prev) => {
      const next = { ...prev }
      if (next[stone.id]) delete next[stone.id]
      else next[stone.id] = { rate: String(stone.selling_per_carat ?? '') }
      return next
    })
  }

  function updateManualLine(id: string, patch: Partial<ManualLine>) {
    setManualLines((current) => current.map((line) => line.id === id ? { ...line, ...patch } : line))
  }

  function addManualLine() {
    setManualLines((current) => [...current, defaultManualLine()])
  }

  function removeManualLine(id: string) {
    setManualLines((current) => current.filter((line) => line.id !== id))
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (!customerId) return toast.error('Select a customer')
    if (entryMode === 'tracked') {
      if (trackedLines.length === 0) return toast.error('Select at least one available loose diamond')
      if (trackedLines.some((line) => !(line.rate > 0))) return toast.error('Enter a selling rate per carat for every selected diamond')
      if (Number(taxRate) < 0 || Number(taxRate) > 100) return toast.error('Enter a valid GST rate')
    } else {
      if (manualLines.length === 0) return toast.error('Add at least one manual diamond line')
      if (manualLines.some((line) => !/^[0-9]+(?:\.[0-9]{1,2})?$/.test(line.quantity.trim()) || Number(line.quantity) <= 0 || Number(line.quantity) > 999999.99)) {
        return toast.error('Enter a valid quantity in carats with up to 2 decimal places for each manual diamond line')
      }
      if (manualCalculated.some((line) => !line.description.trim() || !(line.rateValue > 0) || line.taxRateValue < 0 || line.taxRateValue > 100)) {
        return toast.error('Complete every manual line with description, rate and a valid GST rate')
      }
      if (manualLines.some((line) => !/^\d{4,8}$/.test(line.hsnCode.trim()))) return toast.error('HSN must contain 4 to 8 digits')
    }
    if (subtotal <= 0) return toast.error('Sale taxable value must be greater than zero')
    if (paid < 0 || paid > total + 0.01) return toast.error('Payment cannot exceed invoice total')

    setSaving(true)
    try {
      const rpcName = entryMode === 'tracked' ? 'rpc_create_loose_diamond_sale' : 'rpc_create_manual_loose_diamond_sale'
      const rpcArgs = entryMode === 'tracked'
        ? {
            p_customer_id: customerId,
            p_items: trackedLines.map((line) => ({ stone_item_id: line.stone.id, rate_per_carat: line.rate })),
            p_tax_rate: Number(taxRate),
            p_payment_amount: paid,
            p_payment_method: paymentMethod,
            p_payment_reference: paymentReference.trim() || null,
            p_notes: notes.trim() || null,
          }
        : {
            p_customer_id: customerId,
            p_items: manualLines.map((line) => ({
              description: line.description.trim(),
              category: line.category,
              quantity: Number(line.quantity),
              rate_per_carat: Number(line.rate),
              tax_rate: Number(line.taxRate),
              hsn_code: line.hsnCode.trim(),
            })),
            p_payment_amount: paid,
            p_payment_method: paymentMethod,
            p_payment_reference: paymentReference.trim() || null,
            p_notes: notes.trim() || null,
          }
      const { data, error } = await (supabase as any).rpc(rpcName, rpcArgs)
      if (error) throw error
      if (!data) throw new Error('Sale creation did not return a sale ID')
      toast.success(entryMode === 'tracked' ? 'Tracked diamond sale and GST invoice created' : 'Manual diamond sale and GST invoice created')
      router.push(`/loose-diamond-sales/${data}`)
      router.refresh()
    } catch (err: any) {
      toast.error(err?.message ?? 'Could not create loose diamond sale')
    } finally {
      setSaving(false)
    }
  }

  return <form onSubmit={submit} className="space-y-5 pb-10">
    <PageHeader title="New Loose Diamond Sale" description="Create a GST invoice either from individually tracked stock or by entering loose-diamond quantity and price manually." backHref="/loose-diamond-sales" backLabel="Back to register" />
    <section className="rounded-lg border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold">Sale entry method</h2>
      <div className="grid gap-3 sm:grid-cols-2">
        <button type="button" onClick={() => setEntryMode('tracked')} className={`rounded-md border p-3 text-left ${entryMode === 'tracked' ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900' : 'border-border hover:bg-surface-muted'}`}>
          <span className="block text-sm font-semibold">Tracked inventory</span>
          <span className="mt-1 block text-xs text-fg-muted">Select available tagged diamonds. The system records each stone and moves it to sold.</span>
        </button>
        <button type="button" onClick={() => setEntryMode('manual')} className={`rounded-md border p-3 text-left ${entryMode === 'manual' ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900' : 'border-border hover:bg-surface-muted'}`}>
          <span className="block text-sm font-semibold">Manual entry</span>
          <span className="mt-1 block text-xs text-fg-muted">Enter description, quantity in carats, rate per carat and GST. No stone tag is required.</span>
        </button>
      </div>
      {entryMode === 'manual' && <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">Manual entries create invoice and sales-register records only. They do not add, reserve or reduce individual stone inventory because no stock tag is selected.</p>}
    </section>

    <section className="rounded-lg border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold">Customer</h2>
      <select required value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-md border border-border bg-surface px-3 py-2.5 text-sm">
        <option value="">Select customer…</option>
        {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
      </select>
      {customerId && customers.find((c) => c.id === customerId)?.gstin && <p className="mt-2 text-xs text-fg-muted">GSTIN: {customers.find((c) => c.id === customerId)?.gstin}</p>}
    </section>

    {entryMode === 'tracked' ? <section className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4"><div><h2 className="text-sm font-semibold">Available loose diamonds</h2><p className="mt-1 text-xs text-fg-muted">Only available diamond and lab-grown stone inventory is listed. Selected stones are locked and sold when the invoice is issued.</p></div><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tag, certificate, 4C…" className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm sm:w-72" /></div>
      {loadError && <div className="border-b border-red-200 bg-red-50 p-3 text-sm text-red-800">Inventory lookup warning: {loadError}</div>}
      {visibleStones.length === 0 ? <p className="p-8 text-center text-sm text-fg-muted">No matching available loose diamonds.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-surface-muted text-left text-xs text-fg-muted"><tr><th className="px-3 py-3">Select</th><th className="px-3 py-3">Stock tag / Certificate</th><th className="px-3 py-3">Type & 4Cs</th><th className="px-3 py-3 text-right">Carat</th>{showCosts && <th className="px-3 py-3 text-right">Cost / ct</th>}<th className="px-3 py-3 text-right">Selling rate / ct</th></tr></thead><tbody className="divide-y divide-border">{visibleStones.map((stone) => <tr key={stone.id} className={selected[stone.id] ? 'bg-brand-50/50' : ''}><td className="px-3 py-3"><input aria-label={`Select ${stone.inventory_tag}`} type="checkbox" checked={!!selected[stone.id]} onChange={() => toggleStone(stone)} className="h-4 w-4" /></td><td className="px-3 py-3"><div className="font-mono text-xs font-semibold">{stone.inventory_tag}</div><div className="text-xs text-fg-muted">{stone.certificate_number ? (stone.verification_url ? <a href={stone.verification_url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{stone.certificate_number}</a> : stone.certificate_number) : 'No certificate'}{stone.certificate_issuer ? ` · ${stone.certificate_issuer}` : ''}</div></td><td className="px-3 py-3"><div className="font-medium">{stone.category === 'lab_grown' ? 'Lab-grown diamond' : 'Natural diamond'}</div><div className="text-xs text-fg-muted">{[stone.shape, stone.color, stone.clarity, stone.cut].filter(Boolean).join(' · ') || '4C details not entered'}</div></td><td className="px-3 py-3 text-right tabular-nums">{Number(stone.carat).toFixed(3)}</td>{showCosts && <td className="px-3 py-3 text-right tabular-nums">{money(Number(stone.cost_per_carat) || 0)}</td>}<td className="px-3 py-3 text-right"><input aria-label={`Selling rate per carat for ${stone.inventory_tag}`} disabled={!selected[stone.id]} type="number" min="0.01" step="0.01" value={selected[stone.id]?.rate ?? ''} onChange={(e) => setSelected((prev) => ({ ...prev, [stone.id]: { rate: e.target.value } }))} className="w-32 rounded-md border border-border bg-surface px-2 py-1.5 text-right text-sm disabled:opacity-50" /></td></tr>)}</tbody></table></div>}
      <div className="border-t border-border px-4 py-3 text-xs text-fg-muted">Showing {visibleStones.length} of {stones.length} available stones · {trackedLines.length} selected · {trackedLines.reduce((sum, line) => sum + Number(line.stone.carat), 0).toFixed(3)} ct selected</div>
    </section> : <section className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex items-center justify-between gap-3 border-b border-border p-4"><div><h2 className="text-sm font-semibold">Manual loose-diamond items</h2><p className="mt-1 text-xs text-fg-muted">Add one row per diamond description/rate. Quantity is in carats and each row can have its own GST rate.</p></div><button type="button" onClick={addManualLine} className="rounded-md bg-slate-900 px-3 py-2 text-xs font-semibold text-white">+ Add item</button></div>
      <div className="space-y-4 p-4">
        {manualLines.map((line, index) => {
          const calc = manualCalculated.find((entry) => entry.id === line.id)
          return <div key={line.id} className="rounded-lg border border-border p-3 sm:p-4">
            <div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">Item {index + 1}</h3><button type="button" onClick={() => removeManualLine(line.id)} disabled={manualLines.length === 1} className="text-xs font-medium text-red-700 disabled:opacity-40">Remove</button></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <label className="text-xs font-medium text-fg-muted sm:col-span-2 lg:col-span-2">Description<input required maxLength={250} value={line.description} onChange={(e) => updateManualLine(line.id, { description: e.target.value })} className={inputClass} placeholder="Natural Cut & Polish Diamond" /></label>
              <label className="text-xs font-medium text-fg-muted">Diamond type<select value={line.category} onChange={(e) => updateManualLine(line.id, { category: e.target.value as ManualLine['category'] })} className={inputClass}><option value="diamond">Natural diamond</option><option value="lab_grown">Lab-grown diamond</option></select></label>
              <label className="text-xs font-medium text-fg-muted">Quantity (carat, 2 decimals)<input required type="number" min="0.01" max="999999.99" step="0.01" value={line.quantity} onChange={(e) => { const value = e.target.value; if (value === '' || /^\d*(?:\.\d{0,2})?$/.test(value)) updateManualLine(line.id, { quantity: value }) }} className={inputClass} placeholder="149.41" /></label>
              <label className="text-xs font-medium text-fg-muted">Rate / carat (₹)<input required type="number" min="0.01" step="0.01" value={line.rate} onChange={(e) => updateManualLine(line.id, { rate: e.target.value })} className={inputClass} placeholder="13500.00" /></label>
              <label className="text-xs font-medium text-fg-muted">GST (%)<input required type="number" min="0" max="100" step="0.01" value={line.taxRate} onChange={(e) => updateManualLine(line.id, { taxRate: e.target.value })} className={inputClass} /></label>
              <label className="text-xs font-medium text-fg-muted">HSN / SAC<input required inputMode="numeric" maxLength={8} value={line.hsnCode} onChange={(e) => updateManualLine(line.id, { hsnCode: e.target.value.replace(/\D/g, '').slice(0, 8) })} className={inputClass} /></label>
            </div>
            <div className="mt-3 flex flex-wrap justify-end gap-x-6 gap-y-1 border-t border-border pt-3 text-xs"><span className="text-fg-muted">Taxable: <strong className="text-fg">{money(calc?.subtotal ?? 0)}</strong></span><span className="text-fg-muted">GST: <strong className="text-fg">{money(calc?.tax ?? 0)}</strong></span><span className="text-fg-muted">Line total: <strong className="text-fg">{money(calc?.total ?? 0)}</strong></span></div>
          </div>
        })}
      </div>
    </section>}

    <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
      <section className="space-y-3 rounded-lg border border-border bg-surface p-4 sm:p-5"><h2 className="text-sm font-semibold">Payment & sale details</h2><label className="block text-xs font-medium text-fg-muted">Notes<textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" placeholder="Optional sale notes" /></label>{entryMode === 'tracked' && <label className="block text-xs font-medium text-fg-muted">GST rate (%)<input type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} className={inputClass} /><span className="mt-1 block font-normal">Applied to all selected tagged diamonds.</span></label>}<div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-medium text-fg-muted">Payment received now<input type="number" min="0" max={total.toFixed(2)} step="0.01" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} className={inputClass} placeholder="0.00" /></label><label className="text-xs font-medium text-fg-muted">Payment method<select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className={inputClass}><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="cheque">Cheque</option></select></label><label className="text-xs font-medium text-fg-muted sm:col-span-2">Payment reference<input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} className={inputClass} placeholder="UTR / transaction / cheque no." /></label></div></section>
      <section className="h-fit rounded-lg border border-border bg-surface p-4 sm:p-5"><h2 className="mb-3 text-sm font-semibold">Invoice summary</h2><dl className="space-y-2 text-sm"><div className="flex justify-between"><dt className="text-fg-muted">{entryMode === 'tracked' ? 'Diamonds selected' : 'Manual line items'}</dt><dd>{activeLines.length}</dd></div><div className="flex justify-between"><dt className="text-fg-muted">Taxable value</dt><dd>{money(subtotal)}</dd></div><div className="flex justify-between"><dt className="text-fg-muted">GST</dt><dd>{money(tax)}</dd></div><div className="flex justify-between border-t border-border pt-3 text-base font-bold"><dt>Total</dt><dd>{money(total)}</dd></div><div className="flex justify-between"><dt className="text-fg-muted">Paid now</dt><dd>{money(paid)}</dd></div><div className="flex justify-between font-semibold"><dt>Balance</dt><dd>{money(balance)}</dd></div></dl><button type="submit" disabled={saving || (entryMode === 'tracked' ? trackedLines.length === 0 : !hasValidManualLine) || !customerId} className="mt-5 w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Creating sale…' : 'Create sale & tax invoice'}</button><Link href="/loose-diamond-sales" className="mt-3 block text-center text-xs text-fg-muted hover:underline">Cancel</Link></section>
    </div>
  </form>
}
