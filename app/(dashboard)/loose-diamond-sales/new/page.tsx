import { requireRole } from '@/lib/guard'
import { LooseDiamondSaleForm } from './loose-diamond-sale-form'

export const dynamic = 'force-dynamic'

export default async function NewLooseDiamondSalePage() {
  const { supabase, role } = await requireRole(['admin', 'manager', 'sales', 'accountant'])
  const db = supabase as any
  const showCosts = ['admin', 'manager', 'accountant'].includes(role)
  const [{ data: customers }, { data: masters, error: masterError }] = await Promise.all([
    db.from('customers').select('id, name, phone, gstin, state').eq('is_active', true).order('name'),
    db.from('stone_master').select('id, category, name, is_active').in('category', ['diamond', 'lab_grown']).eq('is_active', true),
  ])

  const masterIds = (masters ?? []).map((m: any) => m.id)
  const stoneColumns = 'id, inventory_tag, stone_master_id, carat, shape, color, clarity, cut, polish, symmetry, fluorescence, certificate_id, selling_per_carat, status' + (showCosts ? ', cost_per_carat' : '')
  const { data: stones, error: stoneError } = masterIds.length
    ? await db.from('stone_items').select(stoneColumns).eq('status', 'available').in('stone_master_id', masterIds).order('inventory_tag')
    : { data: [] as any[], error: null }

  const certIds = Array.from(new Set((stones ?? []).map((s: any) => s.certificate_id).filter(Boolean)))
  const { data: certificates } = certIds.length
    ? await db.from('certificates').select('id, certificate_number, issuer, verification_url').in('id', certIds)
    : { data: [] as any[] }
  const masterMap = Object.fromEntries((masters ?? []).map((m: any) => [m.id, m]))
  const certMap = Object.fromEntries((certificates ?? []).map((c: any) => [c.id, c]))
  const available = (stones ?? []).map((s: any) => ({
    ...s,
    category: masterMap[s.stone_master_id]?.category ?? 'diamond',
    stone_name: masterMap[s.stone_master_id]?.name ?? null,
    certificate_number: certMap[s.certificate_id]?.certificate_number ?? null,
    certificate_issuer: certMap[s.certificate_id]?.issuer ?? null,
    verification_url: certMap[s.certificate_id]?.verification_url ?? null,
  }))

  return <LooseDiamondSaleForm customers={customers ?? []} stones={available} showCosts={showCosts} loadError={masterError?.message ?? stoneError?.message ?? null} />
}
