import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { createServiceClient } from '@/lib/supabase/service'
import Link from 'next/link'
import { amountInWords } from '@/lib/number-to-words'
import { PrintButton } from './print-button'
import { ArrowLeft } from 'lucide-react'
import { resolveAssetUrl } from '@/lib/storage-client'
import { getCompanySettings } from '@/lib/company-settings'

export const dynamic = 'force-dynamic'

const fmtMoney = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n)
    ? n.toLocaleString('en-IN', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      })
    : '—'
}
const fmtDate = (d: string | null | undefined) => {
  if (!d) return '—'
  return new Date(d).toLocaleDateString('en-IN', { dateStyle: 'medium' })
}
const fmtWeight = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? `${n.toFixed(3)} g` : null
}
const fmtCarat = (v: unknown) => {
  const n = Number(v)
  return Number.isFinite(n) && n > 0 ? `${n.toFixed(3)} ct` : null
}

// ── Metal type derivation ──────────────────────────────────────────
const metalTypeFromCode = (purity: string | null | undefined): string | null => {
  if (!purity) return null
  const p = purity.toUpperCase()
  if (p.includes('PT') || p.includes('PLATINUM')) return 'Platinum'
  if (p.includes('925') || p.includes('SILVER')) return 'Silver'
  if (p.includes('GOLD') || p.includes('K') || /^(22|24|18|14|10|9)/.test(p))
    return 'Gold'
  return null
}
const metalTypeLabel = (
  code: string | null | undefined,
  purityCode?: string | null,
): string | null => {
  if (code) {
    const c = code.toLowerCase()
    if (c === 'gold') return 'Gold'
    if (c === 'silver') return 'Silver'
    if (c === 'platinum') return 'Platinum'
    return code.charAt(0).toUpperCase() + code.slice(1)
  }
  return metalTypeFromCode(purityCode)
}
const makingTypeLabel = (t: string | null | undefined) => {
  if (!t) return null
  const map: Record<string, string> = {
    fixed: 'Fixed',
    per_gram: 'Per gram',
    percent_of_metal: '% of metal',
    percent_of_total: '% of total',
  }
  return map[t] ?? t
}

// ── Stone row shape ────────────────────────────────────────────────
type StoneRow = {
  type: string | null
  name: string | null
  shape: string | null
  color: string | null
  clarity: string | null
  cut: string | null
  pcs: number
  carat: number
  rate: number | null
  value: number | null
}

function qualityFromStone(stoneOrLot: any) {
  if (!stoneOrLot) {
    return {
      type: null,
      name: null,
      shape: null,
      color: null,
      clarity: null,
      cut: null,
    }
  }
  const sm = stoneOrLot.stone_master ?? null
  return {
    type: sm?.category ?? null,
    name: sm?.name ?? null,
    shape: stoneOrLot.shape ?? sm?.shape ?? null,
    color: stoneOrLot.color ?? sm?.color ?? null,
    clarity: stoneOrLot.clarity ?? sm?.clarity ?? null,
    cut: stoneOrLot.cut ?? null,
  }
}

function qualityFromJunction(s: any) {
  const hasSnapshot =
    !!s?.category || !!s?.shape || !!s?.color || !!s?.clarity
  if (hasSnapshot) {
    const sm = s?.stone_master ?? null
    return {
      type: s.category ?? sm?.category ?? null,
      name: sm?.name ?? null,
      shape: s.shape ?? sm?.shape ?? null,
      color: s.color ?? sm?.color ?? null,
      clarity: s.clarity ?? sm?.clarity ?? null,
      cut: s.cut ?? null,
    }
  }
  if (s?.stone_master) {
    const sm = s.stone_master
    return {
      type: sm.category ?? null,
      name: sm.name ?? null,
      shape: sm.shape ?? null,
      color: sm.color ?? null,
      clarity: sm.clarity ?? null,
      cut: null,
    }
  }
  return qualityFromStone(s?.stone_items ?? s?.stone_lots)
}

function stoneRowsForItem(item: any): StoneRow[] {
  const designStones = Array.isArray(item.design_stones)
    ? item.design_stones
    : []

  const designQualityAt = (i: number) => {
    const ds = designStones[i] ?? designStones[0] ?? null
    if (!ds) {
      return {
        type: null,
        name: null,
        shape: null,
        color: null,
        clarity: null,
        cut: null,
      }
    }
    const sm = ds.stone_master ?? null
    return {
      type: sm?.category ?? null,
      name: sm?.name ?? null,
      shape: ds.shape ?? sm?.shape ?? null,
      color: ds.color ?? sm?.color ?? null,
      clarity: ds.clarity ?? sm?.clarity ?? null,
      cut: ds.cut ?? null,
    }
  }

  const enrich = (row: StoneRow, idx: number): StoneRow => {
    if (row.type && (row.shape || row.color || row.clarity)) return row
    const dq = designQualityAt(idx)
    return {
      ...row,
      type: row.type ?? dq.type,
      name: row.name ?? dq.name,
      shape: row.shape ?? dq.shape,
      color: row.color ?? dq.color,
      clarity: row.clarity ?? dq.clarity,
      cut: row.cut ?? dq.cut,
    }
  }

  if (
    Array.isArray(item.invoice_item_stones) &&
    item.invoice_item_stones.length > 0
  ) {
    return item.invoice_item_stones.map((s: any, idx: number) => {
      const q = qualityFromJunction(s)
      const carat = Number(s.carat ?? 0)
      const rate = Number(s.rate_per_carat ?? 0)
      const base: StoneRow = {
        ...q,
        pcs: Number(s.pcs ?? 1),
        carat,
        rate: rate > 0 ? rate : null,
        value:
          Number(s.sale_value ?? 0) > 0
            ? Number(s.sale_value)
            : rate > 0
              ? rate * carat
              : null,
      }
      return enrich(base, idx)
    })
  }

  if (
    Array.isArray(item.inventory_item_stones) &&
    item.inventory_item_stones.length > 0
  ) {
    return item.inventory_item_stones.map((s: any, idx: number) => {
      const q = qualityFromJunction(s)
      const carat = Number(s.carat ?? 0)
      const valuation = Number(s.valuation ?? 0)
      const rate = carat > 0 && valuation > 0 ? valuation / carat : 0
      const base: StoneRow = {
        ...q,
        pcs: Number(s.pcs ?? 1),
        carat,
        rate: rate > 0 ? rate : null,
        value: valuation > 0 ? valuation : null,
      }
      return enrich(base, idx)
    })
  }

  if (Array.isArray(item.stone_details) && item.stone_details.length > 0) {
    return item.stone_details.map((s: any, idx: number) => {
      const carat = Number(s.carat ?? 0)
      const rate = Number(s.rate_per_carat ?? 0)
      const base: StoneRow = {
        type: s.category ?? s.type ?? s.stone_type ?? null,
        name: s.name ?? null,
        shape: s.shape ?? null,
        color: s.color ?? null,
        clarity: s.clarity ?? null,
        cut: s.cut ?? null,
        pcs: Number(s.pcs ?? 1),
        carat,
        rate: rate > 0 ? rate : null,
        value:
          Number(s.sale_value ?? 0) > 0
            ? Number(s.sale_value)
            : rate > 0
              ? rate * carat
              : null,
      }
      return enrich(base, idx)
    })
  }

  if (designStones.length > 0) {
    return designStones.map((s: any) => {
      const sm = s.stone_master ?? null
      const caratEach = Number(s.carat_each ?? 0)
      const pcs = Number(s.pcs ?? 1)
      return {
        type: sm?.category ?? null,
        name: sm?.name ?? null,
        shape: s.shape ?? sm?.shape ?? null,
        color: s.color ?? sm?.color ?? null,
        clarity: s.clarity ?? sm?.clarity ?? null,
        cut: s.cut ?? null,
        pcs,
        carat: caratEach * pcs,
        rate: null,
        value: null,
      }
    })
  }

  return []
}

function groupStones(rows: StoneRow[]): StoneRow[] {
  const groups = new Map<string, StoneRow>()
  for (const s of rows) {
    const key = [
      s.type ?? '',
      s.name ?? '',
      s.shape ?? '',
      s.color ?? '',
      s.clarity ?? '',
      s.cut ?? '',
    ].join('|')
    const existing = groups.get(key)
    if (existing) {
      existing.pcs += s.pcs
      existing.carat += s.carat
      if (s.value != null) {
        existing.value = (existing.value ?? 0) + s.value
      }
    } else {
      groups.set(key, { ...s })
    }
  }
  return Array.from(groups.values())
}

function materialRows(item: any) {
  if (!Array.isArray(item.material_details)) return []
  return item.material_details.map((m: any) => ({
    name: m.name ?? m.material_name ?? '—',
    qty: Number(m.qty ?? m.quantity ?? 0),
    unit: m.unit ?? 'pc',
    rate: Number(m.rate ?? 0),
    value:
      Number(m.value ?? 0) ||
      Number(m.rate ?? 0) * Number(m.qty ?? m.quantity ?? 0),
  }))
}

function firstOrSelf<T>(x: T | T[] | null | undefined): T | null {
  if (x == null) return null
  if (Array.isArray(x)) return x[0] ?? null
  return x
}

export default async function InvoicePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>
}) {
  const [{ id }, query] = await Promise.all([params, searchParams])
  const requestedView = Array.isArray(query.view) ? query.view[0] : query.view
  const includePaymentSummary = requestedView === 'receipt'

  // One canonical invoice renderer is shared by staff and the owning customer.
  // Customers are switched to the service client only after ownership is proven.
  const sessionClient = await createClient()
  const { data: { user }, error: authError } = await sessionClient.auth.getUser()
  if (authError || !user) {
    redirect(`/login?next=${encodeURIComponent(`/invoices/print/${id}`)}`)
  }

  const { data: profile, error: profileError } = await sessionClient
    .from('profiles')
    .select('role, is_active, customer_id')
    .eq('id', user.id)
    .maybeSingle()

  if (profileError || !profile || !profile.is_active) {
    redirect('/login?reason=no-profile')
  }

  const staffRoles = ['admin', 'manager', 'sales', 'accountant']
  const isStaffViewer = staffRoles.includes(profile.role)
  let supabase = sessionClient
  let verifiedCustomerOrder: any = null
  const isCustomerViewer = !isStaffViewer

  if (!isStaffViewer) {
    if (profile.role !== 'customer' || !profile.customer_id) redirect('/403')

    const serviceClient = createServiceClient()
    const { data: ownedOrder, error: ownershipError } = await serviceClient
      .from('orders')
      .select('id, order_number, invoice_id, shipping_address, customer_id')
      .eq('invoice_id', id)
      .eq('customer_id', profile.customer_id)
      .maybeSingle()

    if (ownershipError || !ownedOrder) notFound()
    verifiedCustomerOrder = ownedOrder
    supabase = serviceClient
  }

  // ★ Load company profile — used in header and signatory
  const company = await getCompanySettings(supabase)

  // ── 1. Invoice + customer ───────────────────────────────────────
  const { data: invoice, error: invoiceErr } = await supabase
    .from('invoices')
    .select('*, customers(*)')
    .eq('id', id)
    .maybeSingle()

  if (invoiceErr || !invoice) {
    console.error('[invoice] header load failed:', invoiceErr)
    notFound()
  }

  // ── 2. Order link ───────────────────────────────────────────────
  const linkedOrderResult = verifiedCustomerOrder
    ? { data: verifiedCustomerOrder }
    : await supabase
        .from('orders')
        .select('id, order_number, shipping_address')
        .eq('invoice_id', id)
        .maybeSingle()
  const linkedOrder = linkedOrderResult.data

  const shippingAddress = (linkedOrder?.shipping_address ?? null) as Record<
    string,
    any
  > | null

  // ── 3. Items ────────────────────────────────────────────────────
  const { data: bareItems, error: itemsErr } = await supabase
    .from('invoice_items')
    .select('*')
    .eq('invoice_id', id)
    .order('display_order', { ascending: true })

  if (itemsErr) console.error('[invoice] items load failed:', itemsErr)

  const items = (bareItems ?? []).map((it: any) => ({ ...it })) as any[]

  // ── 4. Enrich: invoice_item_stones ──────────────────────────────
  const itemIds = items.map((i) => i.id)
  const stonesByItem = new Map<string, any[]>()
  if (itemIds.length > 0) {
    try {
      const { data: stones } = await supabase
        .from('invoice_item_stones')
        .select(
          `
          invoice_item_id, carat, pcs, rate_per_carat, sale_value,
          stone_master_id, category, shape, color, clarity, cut,
          stone_master ( name, category, shape, color, clarity ),
          stone_items (
            carat, shape, color, clarity, cut,
            stone_master ( name, category, shape, color, clarity )
          ),
          stone_lots (
            shape, color, clarity, cut,
            stone_master ( name, category, shape, color, clarity )
          )
        `,
        )
        .in('invoice_item_id', itemIds)
      for (const s of stones ?? []) {
        const arr = stonesByItem.get(s.invoice_item_id) ?? []
        arr.push(s)
        stonesByItem.set(s.invoice_item_id, arr)
      }
    } catch (err) {
      console.warn('[invoice] invoice_item_stones enrichment skipped:', err)
    }
  }
  for (const it of items) {
    it.invoice_item_stones = stonesByItem.get(it.id) ?? []
  }

  // ── 5. Enrich: inventory → design + inventory_item_stones ───────
  const inventoryIds = items
    .map((i) => i.inventory_item_id)
    .filter(Boolean) as string[]

  const designIdByInventory = new Map<string, string>()
  const invStonesByInventory = new Map<string, any[]>()

  if (inventoryIds.length > 0) {
    try {
      const { data: inv } = await supabase
        .from('inventory_items')
        .select(
          `
          id,
          product_variants!variant_id ( product_designs!design_id ( id ) ),
          craftsman_jobs!inventory_item_id ( design_id )
        `,
        )
        .in('id', inventoryIds)
      for (const row of inv ?? []) {
        const variantDesign = (row as any).product_variants?.product_designs?.id
        const cj = firstOrSelf<any>((row as any).craftsman_jobs)
        const designId = variantDesign || cj?.design_id
        if (designId) designIdByInventory.set(row.id, designId)
      }
    } catch (err) {
      console.warn('[invoice] inventory design enrichment skipped:', err)
    }

    try {
      const { data: invStones } = await supabase
        .from('inventory_item_stones')
        .select(
          `
          inventory_item_id, carat, pcs, valuation,
          stone_master_id, category, shape, color, clarity, cut,
          stone_master ( name, category, shape, color, clarity ),
          stone_items (
            carat, shape, color, clarity, cut,
            stone_master ( name, category, shape, color, clarity )
          ),
          stone_lots (
            shape, color, clarity, cut,
            stone_master ( name, category, shape, color, clarity )
          )
        `,
        )
        .in('inventory_item_id', inventoryIds)
      for (const s of invStones ?? []) {
        const arr = invStonesByInventory.get(s.inventory_item_id) ?? []
        arr.push(s)
        invStonesByInventory.set(s.inventory_item_id, arr)
      }
    } catch (err) {
      console.warn('[invoice] inventory_item_stones enrichment skipped:', err)
    }
  }
  for (const it of items) {
    it.inventory_item_stones = it.inventory_item_id
      ? invStonesByInventory.get(it.inventory_item_id) ?? []
      : []
  }

  const designIds = Array.from(new Set(designIdByInventory.values()))

  // ── 6. Enrich: product images ───────────────────────────────────
  const designImageMap: Record<string, string> = {}
  if (designIds.length > 0) {
    try {
      const { data: assets } = await supabase
        .from('product_assets')
        .select('design_id, url, is_primary')
        .in('design_id', designIds)
        .eq('asset_type', 'image')
        .order('is_primary', { ascending: false })
      for (const a of assets ?? []) {
        if (a.design_id && a.url && !designImageMap[a.design_id]) {
          designImageMap[a.design_id] = resolveAssetUrl(a.url)
        }
      }
    } catch (err) {
      console.warn('[invoice] product_assets enrichment skipped:', err)
    }
  }

  // ── 7. Enrich: design stones ────────────────────────────────────
  const designStonesMap: Record<string, any[]> = {}
  if (designIds.length > 0) {
    try {
      const { data: dStones } = await supabase
        .from('product_design_stones')
        .select(
          `
          design_id, carat_each, pcs, shape, color, clarity, cut,
          stone_master ( name, category, shape, color, clarity )
        `,
        )
        .in('design_id', designIds)
      for (const s of dStones ?? []) {
        const arr = designStonesMap[s.design_id] ?? []
        arr.push(s)
        designStonesMap[s.design_id] = arr
      }
    } catch (err) {
      console.warn('[invoice] product_design_stones enrichment skipped:', err)
    }
  }
  for (const it of items) {
    const designId = it.inventory_item_id
      ? designIdByInventory.get(it.inventory_item_id) ?? null
      : null
    it.design_stones = designId ? designStonesMap[designId] ?? [] : []
  }

  // ── 8. Payments + gold buys ─────────────────────────────────────
  const [{ data: payments }, { data: goldBuys }] = await Promise.all([
    supabase.from('invoice_payments').select('*').eq('invoice_id', id),
    supabase
      .from('metal_transactions')
      .select(
        `
        id, gross_weight_change_g, fine_weight_change_g, purity_percent,
        created_at, metal_lot_id,
        metal_lots ( lot_number, rate_per_gram, metal_purities ( code, purity_percent ) )
      `,
      )
      .eq('reference_type', 'invoice')
      .eq('reference_id', id)
      .eq('txn_type', 'buyback')
      .order('created_at', { ascending: true }),
  ])

  const customer = invoice.customers
  const allPayments = payments ?? []
  const activePayments = allPayments.filter((p: any) => !p.voided_at)
  const goldPayments = activePayments.filter((p: any) =>
    String(p.payment_method ?? '').includes('gold'),
  )
  const totalGoldValue = goldPayments.reduce(
    (sum: number, p: any) => sum + Number(p.amount),
    0,
  )
  const amountPaid = Number(invoice.amount_paid ?? 0)
  const cashPaid = Math.max(0, amountPaid - totalGoldValue)
  const balance = Number(invoice.balance ?? 0)

  // ── 9. Customer display ─────────────────────────────────────────
  const displayName =
    shippingAddress?.name ?? customer?.name ?? 'Walk-in customer'
  const displayPhone = shippingAddress?.phone ?? customer?.phone ?? null
  const displayEmail = customer?.email ?? null
  const displayAddressLines = shippingAddress
    ? [
        shippingAddress.line1,
        shippingAddress.line2,
        shippingAddress.city,
        shippingAddress.state,
        shippingAddress.pincode,
      ].filter(Boolean)
    : [customer?.address, customer?.city, customer?.state, customer?.pincode]
        .filter(Boolean)
  const hasAddress = displayAddressLines.length > 0
  const displayGstin = customer?.gstin ?? null

  const resolvedPlaceOfSupply =
    invoice.place_of_supply ??
    shippingAddress?.state ??
    customer?.state ??
    null

  // ── 10. Tax split ───────────────────────────────────────────────
  const storedCgst = Number(invoice.cgst_amount ?? 0)
  const storedSgst = Number(invoice.sgst_amount ?? 0)
  const storedIgst = Number(invoice.igst_amount ?? 0)
  const hasStoredSplit =
    storedCgst > 0 || storedSgst > 0 || storedIgst > 0

  const companyState = (invoice.company_state ?? '').trim()
  const placeOfSupplyStr = (resolvedPlaceOfSupply ?? '').trim()
  const isInterState =
    companyState.length > 0 &&
    placeOfSupplyStr.length > 0 &&
    companyState.toLowerCase() !== placeOfSupplyStr.toLowerCase()

  type TaxRow = {
    taxable: number
    cgst: number
    sgst: number
    igst: number
    total: number
  }
  const taxBreakup = new Map<number, TaxRow>()
  for (const it of items) {
    const rate = Number(it.tax_rate) || 0
    if (rate === 0) continue
    const cur =
      taxBreakup.get(rate) ?? {
        taxable: 0,
        cgst: 0,
        sgst: 0,
        igst: 0,
        total: 0,
      }
    const lineTax = Number(it.tax_amount) || 0
    cur.taxable += Number(it.subtotal) || 0
    cur.total += lineTax
    taxBreakup.set(rate, cur)
  }

  if (hasStoredSplit && taxBreakup.size > 0) {
    const totalTaxable = Array.from(taxBreakup.values()).reduce(
      (s, t) => s + t.taxable,
      0,
    )
    const firstRate = Array.from(taxBreakup.keys())[0]
    taxBreakup.clear()
    taxBreakup.set(firstRate, {
      taxable: totalTaxable,
      cgst: storedCgst,
      sgst: storedSgst,
      igst: storedIgst,
      total: storedCgst + storedSgst + storedIgst,
    })
  } else {
    for (const [rate, row] of taxBreakup.entries()) {
      const lineTax = row.total
      if (isInterState) {
        row.igst = lineTax
        row.cgst = 0
        row.sgst = 0
      } else {
        row.cgst = lineTax / 2
        row.sgst = lineTax / 2
        row.igst = 0
      }
      taxBreakup.set(rate, row)
    }
  }

  const effectiveIsInterState = hasStoredSplit
    ? storedIgst > 0 && storedCgst === 0 && storedSgst === 0
    : isInterState

  const isVoid = invoice.status === 'voided'
  const taxRows = Array.from(taxBreakup.entries()).map(([rate, row]) => ({ rate, ...row }))
  const totalTax = Number(invoice.tax_amount ?? 0)
  const roundOff = Number(invoice.round_off ?? 0)
  const grandTotal = Number(invoice.total ?? 0)
  const totalCarat = items.reduce((sum: number, item: any) => sum + Number(item.stone_carat_total ?? 0), 0)
  const isManualLooseDiamondInvoice = items.length > 0 && items.every((item: any) => Array.isArray(item.stone_details) && item.stone_details.some((detail: any) => detail.line_type === 'manual'))
  const isLooseDiamondInvoice = invoice.channel === 'loose_diamond' || items.some((item: any) => String(item.hsn_code ?? '') === '71023910')
  const inrWords = (amount: number) => amountInWords(amount)
    .replace(/^Rupees\s*/, 'INR ')
    .replace(/ and Paise (.+) Only$/, ' and $1 paise Only')
  const amountText = inrWords(grandTotal)
  const taxText = inrWords(totalTax)
  const sellerState = company.state_name ?? company.state ?? '—'
  const sellerStateCode = company.state_code ?? '—'
  const sellerLines = [company.name, company.address, company.city, company.state, company.pincode].filter(Boolean)
  const shipName = shippingAddress?.name ?? displayName
  const shipAddressLines = shippingAddress
    ? [shippingAddress.line1, shippingAddress.line2, shippingAddress.city, shippingAddress.state, shippingAddress.pincode].filter(Boolean)
    : displayAddressLines
  const buyerAddressLines = displayAddressLines
  const formatPercent = (n: number) => `${Number(n || 0).toFixed(2).replace(/\.00$/, '')}%`

  return (
    <div className="min-h-screen bg-slate-100 font-sans text-slate-900 print:bg-white">
      <style dangerouslySetInnerHTML={{ __html: `
        @page { size: A4 portrait; margin: 55mm 8mm 8mm; }
        html, body { margin: 0; padding: 0; }
        body { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        .invoice-paper { width: 210mm; min-height: 297mm; margin: 24px auto; background: #fff; box-shadow: 0 2px 18px rgba(0,0,0,.12); }
        .invoice-content { padding: 0 8mm 8mm; }
        .tally-table { width: 100%; border-collapse: collapse; table-layout: fixed; }
        .tally-table th, .tally-table td { border: 1px solid #333; padding: 2px 4px; vertical-align: top; }
        .tally-small { font-size: 9px; line-height: 1.18; }
        .tally-tiny { font-size: 8px; line-height: 1.15; }
        .no-break { break-inside: avoid; page-break-inside: avoid; }
        @media print {
          .invoice-paper { width: auto; min-height: 0; margin: 0; box-shadow: none; }
          .invoice-content { padding: 0; }
          .letterhead-space { display: none !important; }
          .print-hide { display: none !important; }
          .tally-table { break-inside: auto; }
          tr, .no-break { break-inside: avoid; page-break-inside: avoid; }
        }
      ` }} />

      <div className="print-hide sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-3 shadow-sm">
        <Link
          href={isCustomerViewer && linkedOrder?.order_number
            ? `/account/orders/${linkedOrder.order_number}`
            : `/invoices/${invoice.id}`}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:text-slate-900"
        >
          <ArrowLeft className="h-4 w-4" /> {isCustomerViewer ? 'Back to Order' : 'Back to Invoice'}
        </Link>
        <PrintButton />
      </div>

      <main className="invoice-paper relative">
        {/* Physical letterhead safe zone: intentionally empty for the pre-printed company header. */}
        <div className="letterhead-space h-[55mm]" aria-label="55 millimetre letterhead printing margin" />
        <div className="invoice-content tally-small">
          <div className="mb-1 text-center text-[15px] font-bold">Tax Invoice</div>
          {isVoid && <div className="no-break mb-2 border border-rose-700 bg-rose-50 p-2 text-rose-800"><strong>VOID INVOICE</strong> · {invoice.void_reason ?? 'No reason supplied'} · {fmtDate(invoice.voided_at)}</div>}

          <table className="tally-table">
            <tbody>
              <tr>
                <td className="w-[49%]" rowSpan={2}>
                  <div className="font-bold">{company.name}</div>
                  {sellerLines.slice(1).map((line: any, i: number) => <div key={i}>{line}</div>)}
                  {company.gstin && <div><strong>GSTIN/UIN:</strong> {company.gstin}</div>}
                  <div><strong>State Name:</strong> {sellerState}, <strong>Code:</strong> {sellerStateCode}</div>
                  {company.phone && <div><strong>Phone:</strong> {company.phone}</div>}
                </td>
                <td className="w-[25.5%]"><div>Invoice No.</div><strong>{invoice.invoice_number}</strong></td>
                <td className="w-[25.5%]"><div>Dated</div><strong>{fmtDate(invoice.invoice_date)}</strong></td>
              </tr>
              <tr>
                <td><div>Delivery Note</div><div>&nbsp;</div></td>
                <td><div>Mode/Terms of Payment</div><div>{invoice.payment_status === 'paid' ? 'Paid' : invoice.payment_status === 'partially_paid' ? 'Part payment' : ''}</div></td>
              </tr>
              <tr>
                <td rowSpan={2}>
                  <div>Consignee (Ship to)</div>
                  <div className="mt-1 font-bold">{shipName}</div>
                  {shipAddressLines.map((line: any, i: number) => <div key={i}>{line}</div>)}
                  {displayGstin && <div><strong>GSTIN/UIN:</strong> {displayGstin}</div>}
                  <div><strong>State Name:</strong> {shippingAddress?.state ?? customer?.state ?? '—'}{customer?.state ? ', Code: ' + (String(customer.gstin ?? '').slice(0, 2) || '—') : ''}</div>
                </td>
                <td><div>Reference No. & Date.</div><div>&nbsp;</div></td>
                <td><div>Other References</div><div>{linkedOrder?.order_number ?? ''}</div></td>
              </tr>
              <tr>
                <td><div>Buyer's Order No.</div><div>&nbsp;</div></td>
                <td><div>Dated</div><div>&nbsp;</div></td>
              </tr>
              <tr>
                <td rowSpan={2}>
                  <div>Buyer (Bill to)</div>
                  <div className="mt-1 font-bold">{displayName}</div>
                  {buyerAddressLines.map((line: any, i: number) => <div key={i}>{line}</div>)}
                  {displayGstin && <div><strong>GSTIN/UIN:</strong> {displayGstin}</div>}
                  <div><strong>State Name:</strong> {customer?.state ?? resolvedPlaceOfSupply ?? '—'}{customer?.gstin ? ', Code: ' + customer.gstin.slice(0, 2) : ''}</div>
                </td>
                <td><div>Dispatch Doc No.</div><div>&nbsp;</div></td>
                <td><div>Delivery Note Date</div><div>&nbsp;</div></td>
              </tr>
              <tr>
                <td><div>Dispatched through</div><div>&nbsp;</div></td>
                <td><div>Destination</div><div>{shippingAddress?.city ?? customer?.city ?? ''}</div></td>
              </tr>
              <tr>
                <td className="h-[22px]" />
                <td colSpan={2}><div>Terms of Delivery</div><div>{invoice.terms ?? ''}</div></td>
              </tr>
            </tbody>
          </table>

          <table className="tally-table mt-0">
            <colgroup><col style={{ width: '4%' }} /><col style={{ width: '43%' }} /><col style={{ width: '11%' }} /><col style={{ width: '15%' }} /><col style={{ width: '10%' }} /><col style={{ width: '6%' }} /><col style={{ width: '11%' }} /></colgroup>
            <thead><tr className="text-center"><th>Sl<br/>No.</th><th>Description of Goods</th><th>HSN/SAC</th><th>Quantity</th><th>Rate</th><th>per</th><th>Amount</th></tr></thead>
            <tbody>
              {items.map((item: any, index: number) => {
                const carat = Number(item.stone_carat_total ?? 0)
                const lineBase = Math.max(0, Number(item.subtotal ?? 0) - Number(item.discount ?? 0))
                const isDiamondLine = isLooseDiamondInvoice || String(item.hsn_code ?? '') === '71023910'
                const isManualDiamondLine = Array.isArray(item.stone_details) && item.stone_details.some((detail: any) => detail.line_type === 'manual')
                const qty = isDiamondLine && carat > 0 ? carat : 1
                const rate = qty > 0 ? lineBase / qty : lineBase
                const details = isDiamondLine ? (item.invoice_item_stones ?? []).map((stone: any) => [stone.shape, stone.color, stone.clarity, stone.cut].filter(Boolean).join(' / ')).filter(Boolean).join('; ') : ''
                return <tr key={item.id}>
                  <td className="text-center">{index + 1}</td>
                  <td><strong>{item.item_description}</strong>{details && <div className="tally-tiny">{details}</div>}</td>
                  <td className="text-center">{item.hsn_code ?? company.default_hsn ?? '7113'}</td>
                  <td className="text-right whitespace-nowrap">{isDiamondLine && carat > 0 ? carat.toFixed(isManualDiamondLine ? 2 : 3) : '1.000'}</td>
                  <td className="text-right whitespace-nowrap">{fmtMoney(rate)}</td>
                  <td className="text-center">{isDiamondLine ? 'carat' : 'pcs'}</td>
                  <td className="text-right whitespace-nowrap font-semibold">{fmtMoney(lineBase)}</td>
                </tr>
              })}
              <tr>
                <td colSpan={6} className="h-[35mm] align-bottom">
                  <div className="flex flex-col items-end gap-0.5 pr-2 font-semibold italic">
                    {effectiveIsInterState ? <div>IGST</div> : <><div>CGST</div><div>SGST</div></>}
                    <div>Round Off</div>
                  </div>
                </td>
                <td className="align-bottom text-right font-semibold">
                  <div className="flex flex-col items-end gap-0.5">
                    {effectiveIsInterState ? <div>{fmtMoney(storedIgst || totalTax)}</div> : <><div>{fmtMoney(storedCgst || totalTax / 2)}</div><div>{fmtMoney(storedSgst || totalTax - totalTax / 2)}</div></>}
                    <div>{fmtMoney(Math.abs(roundOff))}{roundOff < 0 ? ' Dr' : ''}</div>
                  </div>
                </td>
              </tr>
              <tr className="font-bold"><td colSpan={3} className="text-right">Total</td><td className="text-right">{isLooseDiamondInvoice ? `${totalCarat.toFixed(isManualLooseDiamondInvoice ? 2 : 3)} carat` : `${items.length} pcs`}</td><td /><td /><td className="text-right whitespace-nowrap">₹ {fmtMoney(grandTotal)}</td></tr>
            </tbody>
          </table>

          <table className="tally-table border-t-0">
            <tbody><tr><td className="border-t-0"><div className="flex justify-between"><span>Amount Chargeable (in words)</span><span className="italic">E. &amp; O.E</span></div><div className="font-bold">{amountText}</div></td></tr></tbody>
          </table>

          <table className="tally-table mt-0 text-center tally-tiny">
            <thead><tr><th rowSpan={2} className="w-[18%]">HSN/SAC</th><th rowSpan={2} className="w-[19%]">Taxable Value</th>{effectiveIsInterState ? <th colSpan={2}>IGST</th> : <><th colSpan={2}>CGST</th><th colSpan={2}>SGST/UTGST</th></>}<th rowSpan={2}>Total Tax Amount</th></tr><tr>{effectiveIsInterState ? <><th>Rate</th><th>Amount</th></> : <><th>Rate</th><th>Amount</th><th>Rate</th><th>Amount</th></>}</tr></thead>
            <tbody>
              {taxRows.map((row) => <tr key={row.rate}><td>{isLooseDiamondInvoice ? '71023910' : (items[0]?.hsn_code ?? '—')}</td><td className="text-right">{fmtMoney(row.taxable)}</td>{effectiveIsInterState ? <><td>{formatPercent(row.rate)}</td><td className="text-right">{fmtMoney(row.igst)}</td></> : <><td>{formatPercent(row.rate / 2)}</td><td className="text-right">{fmtMoney(row.cgst)}</td><td>{formatPercent(row.rate / 2)}</td><td className="text-right">{fmtMoney(row.sgst)}</td></>}<td className="text-right">{fmtMoney(row.total)}</td></tr>)}
              <tr className="font-bold"><td>Total</td><td className="text-right">{fmtMoney(taxRows.reduce((sum, row) => sum + row.taxable, 0))}</td>{effectiveIsInterState ? <><td /><td className="text-right">{fmtMoney(storedIgst || totalTax)}</td></> : <><td /><td className="text-right">{fmtMoney(storedCgst || totalTax / 2)}</td><td /><td className="text-right">{fmtMoney(storedSgst || totalTax - totalTax / 2)}</td></>}<td className="text-right">{fmtMoney(totalTax)}</td></tr>
            </tbody>
          </table>
          <table className="tally-table border-t-0"><tbody><tr><td className="border-t-0"><strong>Tax Amount (in words):</strong> &nbsp; {taxText}</td></tr></tbody></table>

          {includePaymentSummary && (
            <>
              <table className="tally-table mt-2">
                <thead>
                  <tr><th colSpan={4} className="text-left">Payment &amp; Settlement Summary</th></tr>
                  <tr className="text-center">
                    <th>Invoice Total</th>
                    <th>Total Paid</th>
                    <th>Gold Exchange</th>
                    <th>Balance Due</th>
                  </tr>
                </thead>
                <tbody>
                  <tr className="text-right font-bold">
                    <td>₹ {fmtMoney(grandTotal)}</td>
                    <td>₹ {fmtMoney(amountPaid)}</td>
                    <td>₹ {fmtMoney(totalGoldValue)}</td>
                    <td>₹ {fmtMoney(balance)}</td>
                  </tr>
                </tbody>
              </table>
              <table className="tally-table mt-0">
                <thead>
                  <tr><th colSpan={4} className="text-left">Payment Details</th></tr>
                  <tr><th>Date</th><th>Mode</th><th>Reference / Notes</th><th className="text-right">Amount</th></tr>
                </thead>
                <tbody>
                  {activePayments.length === 0 ? (
                    <tr><td colSpan={4} className="text-center italic">No payments recorded</td></tr>
                  ) : activePayments.map((payment: any) => (
                    <tr key={payment.id}>
                      <td>{fmtDate(payment.payment_date ?? payment.created_at)}</td>
                      <td>{String(payment.payment_method ?? '—').replace(/_/g, ' ')}</td>
                      <td>{[payment.reference, payment.notes].filter(Boolean).join(' · ') || '—'}</td>
                      <td className="text-right">₹ {fmtMoney(payment.amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {Array.isArray(goldBuys) && goldBuys.length > 0 && (
                <table className="tally-table mt-0">
                  <thead>
                    <tr><th colSpan={5} className="text-left">Gold Exchange Details</th></tr>
                    <tr><th>Lot / Reference</th><th>Purity</th><th className="text-right">Gross Weight</th><th className="text-right">Fine Weight</th><th className="text-right">Rate / Gram</th></tr>
                  </thead>
                  <tbody>
                    {goldBuys.map((buy: any) => (
                      <tr key={buy.id}>
                        <td>{buy.metal_lots?.lot_number ?? 'Gold exchange'}</td>
                        <td>{buy.metal_lots?.metal_purities?.code ?? (buy.purity_percent ? `${buy.purity_percent}%` : '—')}</td>
                        <td className="text-right">{Number(buy.gross_weight_change_g ?? 0).toFixed(3)} g</td>
                        <td className="text-right">{Number(buy.fine_weight_change_g ?? 0).toFixed(3)} g</td>
                        <td className="text-right">₹ {fmtMoney(buy.metal_lots?.rate_per_gram ?? 0)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </>
          )}

          <table className="tally-table mt-0">
            <tbody>
              <tr>
                <td className="w-[50%] align-bottom" rowSpan={2}>
                  <div className="font-semibold underline">Company's PAN</div>
                  <div className="font-bold">{company.pan ?? '—'}</div>
                  <div className="mt-2 font-semibold underline">Declaration</div>
                  <p>We declare that this invoice shows the actual price of the goods described and that all particulars are true and correct.</p>
                </td>
                <td className="w-[50%]">
                  <div className="font-semibold">Company's Bank Details</div>
                  <div className="grid grid-cols-[34%_66%] gap-y-0.5">
                    <span>Bank Name</span><strong>: {company.bank_name ?? '—'}</strong>
                    <span>A/c No.</span><strong>: {company.bank_account ?? '—'}</strong>
                    <span>Branch &amp; IFS Code</span><strong>: {[company.bank_branch, company.bank_ifsc].filter(Boolean).join(' & ') || '—'}</strong>
                  </div>
                </td>
              </tr>
              <tr>
                <td className="h-[25mm] align-bottom text-right">
                  <div className="mb-8 font-semibold">for {company.name}</div>
                  <div className="border-t border-slate-500 pt-1">Authorised Signatory</div>
                </td>
              </tr>
            </tbody>
          </table>
          <div className="mt-2 text-center tally-tiny">This is a Computer Generated Invoice</div>
        </div>
      </main>
    </div>
  )
}
