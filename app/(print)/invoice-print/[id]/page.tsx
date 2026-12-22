import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

/** Legacy URL retained for existing links; all invoices use the canonical Tally-style renderer. */
export default async function LegacyInvoicePrintPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  redirect(`/invoices/print/${id}`)
}
