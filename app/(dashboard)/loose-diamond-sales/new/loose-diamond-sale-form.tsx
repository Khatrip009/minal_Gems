'use client'

import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { toast } from 'sonner'
import { createClient } from '@/lib/supabase/client'
import { PageHeader } from '@/components/primitives/page-header'

 type Customer = { id: string; name: string; phone: string | null; gstin: string | null; state: string | null }
 type Stone = { id: string; inventory_tag: string; category: string; stone_name: string | null; carat: number | string; shape: string | null; color: string | null; clarity: string | null; cut: string | null; polish: string | null; symmetry: string | null; fluorescence: string | null; certificate_number: string | null; certificate_issuer: string | null; verification_url: string | null; cost_per_carat?: number | string | null; selling_per_carat: number | string | null }

const money = (value: number) => `₹${value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export function LooseDiamondSaleForm({ customers, stones, showCosts, loadError }: { customers: Customer[]; stones: Stone[]; showCosts: boolean; loadError: string | null }) {
  const router = useRouter()
  const supabase = createClient()
  const [customerId, setCustomerId] = useState('')
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<Record<string, { rate: string }>>({})
  const [taxRate, setTaxRate] = useState('1.5')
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

  const lines = useMemo(() => stones.filter((s) => selected[s.id]).map((s) => ({
    stone: s,
    rate: Number(selected[s.id].rate) || 0,
    subtotal: Number(s.carat) * (Number(selected[s.id].rate) || 0),
  })), [selected, stones])
  const subtotal = lines.reduce((sum, line) => sum + line.subtotal, 0)
  const tax = subtotal * (Number(taxRate) || 0) / 100
  const total = subtotal + tax
  const paid = Number(paymentAmount) || 0
  const balance = Math.max(0, total - paid)

  function toggleStone(stone: Stone) {
    setSelected((prev) => {
      const next = { ...prev }
      if (next[stone.id]) delete next[stone.id]
      else next[stone.id] = { rate: String(stone.selling_per_carat ?? '') }
      return next
    })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!customerId) return toast.error('Select a customer')
    if (lines.length === 0) return toast.error('Select at least one available loose diamond')
    if (lines.some((line) => !(line.rate > 0))) return toast.error('Enter a selling rate per carat for every selected diamond')
    if (Number(taxRate) < 0 || Number(taxRate) > 100) return toast.error('Enter a valid GST rate')
    if (paid < 0 || paid > total + 0.01) return toast.error('Payment cannot exceed invoice total')

    setSaving(true)
    try {
      const { data, error } = await (supabase as any).rpc('rpc_create_loose_diamond_sale', {
        p_customer_id: customerId,
        p_items: lines.map((line) => ({ stone_item_id: line.stone.id, rate_per_carat: line.rate })),
        p_tax_rate: Number(taxRate),
        p_payment_amount: paid,
        p_payment_method: paymentMethod,
        p_payment_reference: paymentReference.trim() || null,
        p_notes: notes.trim() || null,
      })
      if (error) throw error
      if (!data) throw new Error('Sale creation did not return a sale ID')
      toast.success('Loose diamond sale and GST invoice created')
      router.push(`/loose-diamond-sales/${data}`)
      router.refresh()
    } catch (err: any) {
      toast.error(err?.message ?? 'Could not create loose diamond sale')
    } finally {
      setSaving(false)
    }
  }

  return <form onSubmit={submit} className="space-y-5 pb-10">
    <PageHeader title="New Loose Diamond Sale" description="Sell individually tagged natural or lab-grown diamonds. The system creates the tax invoice, records each stone snapshot and marks sold stones unavailable." backHref="/loose-diamond-sales" backLabel="Back to register" />
    {loadError && <div className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">Inventory lookup warning: {loadError}</div>}
    <section className="rounded-lg border border-border bg-surface p-4 sm:p-5">
      <h2 className="mb-3 text-sm font-semibold">Customer</h2>
      <select required value={customerId} onChange={(e) => setCustomerId(e.target.value)} className="w-full rounded-md border border-border bg-surface px-3 py-2.5 text-sm">
        <option value="">Select customer…</option>
        {customers.map((c) => <option key={c.id} value={c.id}>{c.name}{c.phone ? ` · ${c.phone}` : ''}</option>)}
      </select>
      {customerId && customers.find((c) => c.id === customerId)?.gstin && <p className="mt-2 text-xs text-fg-muted">GSTIN: {customers.find((c) => c.id === customerId)?.gstin}</p>}
    </section>
    <section className="overflow-hidden rounded-lg border border-border bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-4"><div><h2 className="text-sm font-semibold">Available loose diamonds</h2><p className="mt-1 text-xs text-fg-muted">Only available diamond and lab-grown stone inventory is listed. Selected stones are locked and sold when the invoice is issued.</p></div><input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search tag, certificate, 4C…" className="w-full rounded-md border border-border bg-surface px-3 py-2 text-sm sm:w-72" /></div>
      {visibleStones.length === 0 ? <p className="p-8 text-center text-sm text-fg-muted">No matching available loose diamonds.</p> : <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-sm"><thead className="bg-surface-muted text-left text-xs text-fg-muted"><tr><th className="px-3 py-3">Select</th><th className="px-3 py-3">Stock tag / Certificate</th><th className="px-3 py-3">Type & 4Cs</th><th className="px-3 py-3 text-right">Carat</th>{showCosts && <th className="px-3 py-3 text-right">Cost / ct</th>}<th className="px-3 py-3 text-right">Selling rate / ct</th></tr></thead><tbody className="divide-y divide-border">{visibleStones.map((stone) => <tr key={stone.id} className={selected[stone.id] ? 'bg-brand-50/50' : ''}><td className="px-3 py-3"><input aria-label={`Select ${stone.inventory_tag}`} type="checkbox" checked={!!selected[stone.id]} onChange={() => toggleStone(stone)} className="h-4 w-4" /></td><td className="px-3 py-3"><div className="font-mono text-xs font-semibold">{stone.inventory_tag}</div><div className="text-xs text-fg-muted">{stone.certificate_number ? (stone.verification_url ? <a href={stone.verification_url} target="_blank" rel="noreferrer" className="text-brand-700 hover:underline">{stone.certificate_number}</a> : stone.certificate_number) : 'No certificate'}{stone.certificate_issuer ? ` · ${stone.certificate_issuer}` : ''}</div></td><td className="px-3 py-3"><div className="font-medium">{stone.category === 'lab_grown' ? 'Lab-grown diamond' : 'Natural diamond'}</div><div className="text-xs text-fg-muted">{[stone.shape, stone.color, stone.clarity, stone.cut].filter(Boolean).join(' · ') || '4C details not entered'}</div></td><td className="px-3 py-3 text-right tabular-nums">{Number(stone.carat).toFixed(3)}</td>{showCosts && <td className="px-3 py-3 text-right tabular-nums">{money(Number(stone.cost_per_carat) || 0)}</td>}<td className="px-3 py-3 text-right"><input aria-label={`Selling rate per carat for ${stone.inventory_tag}`} disabled={!selected[stone.id]} type="number" min="0.01" step="0.01" value={selected[stone.id]?.rate ?? ''} onChange={(e) => setSelected((prev) => ({ ...prev, [stone.id]: { rate: e.target.value } }))} className="w-32 rounded-md border border-border bg-surface px-2 py-1.5 text-right text-sm disabled:opacity-50" /></td></tr>)}</tbody></table></div>}
      <div className="border-t border-border px-4 py-3 text-xs text-fg-muted">Showing {visibleStones.length} of {stones.length} available stones · {lines.length} selected · {lines.reduce((sum, line) => sum + Number(line.stone.carat), 0).toFixed(3)} ct selected</div>
    </section>
    <div className="grid gap-5 lg:grid-cols-[1fr_360px]">
      <section className="space-y-3 rounded-lg border border-border bg-surface p-4 sm:p-5"><h2 className="text-sm font-semibold">Sale details</h2><label className="block text-xs font-medium text-fg-muted">Notes<textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" placeholder="Optional sale notes" /></label><div className="grid gap-3 sm:grid-cols-2"><label className="text-xs font-medium text-fg-muted">GST rate (%)<input type="number" min="0" max="100" step="0.01" value={taxRate} onChange={(e) => setTaxRate(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" /></label><label className="text-xs font-medium text-fg-muted">Payment received now<input type="number" min="0" max={total.toFixed(2)} step="0.01" value={paymentAmount} onChange={(e) => setPaymentAmount(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" placeholder="0.00" /></label><label className="text-xs font-medium text-fg-muted">Payment method<select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm"><option value="cash">Cash</option><option value="upi">UPI</option><option value="card">Card</option><option value="bank">Bank transfer</option><option value="cheque">Cheque</option></select></label><label className="text-xs font-medium text-fg-muted">Payment reference<input value={paymentReference} onChange={(e) => setPaymentReference(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-surface px-3 py-2 text-sm" placeholder="UTR / transaction / cheque no." /></label></div></section>
      <section className="h-fit rounded-lg border border-border bg-surface p-4 sm:p-5"><h2 className="mb-3 text-sm font-semibold">Invoice summary</h2><dl className="space-y-2 text-sm"><div className="flex justify-between"><dt className="text-fg-muted">Diamonds</dt><dd>{lines.length}</dd></div><div className="flex justify-between"><dt className="text-fg-muted">Taxable value</dt><dd>{money(subtotal)}</dd></div><div className="flex justify-between"><dt className="text-fg-muted">GST ({Number(taxRate) || 0}%)</dt><dd>{money(tax)}</dd></div><div className="flex justify-between border-t border-border pt-3 text-base font-bold"><dt>Total</dt><dd>{money(total)}</dd></div><div className="flex justify-between"><dt className="text-fg-muted">Paid now</dt><dd>{money(paid)}</dd></div><div className="flex justify-between font-semibold"><dt>Balance</dt><dd>{money(balance)}</dd></div></dl><button type="submit" disabled={saving || lines.length === 0 || !customerId} className="mt-5 w-full rounded-md bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{saving ? 'Creating sale…' : 'Create sale & tax invoice'}</button><Link href="/loose-diamond-sales" className="mt-3 block text-center text-xs text-fg-muted hover:underline">Cancel</Link></section>
    </div>
  </form>
}
