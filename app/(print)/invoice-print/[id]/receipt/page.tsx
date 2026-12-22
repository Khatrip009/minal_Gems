import { redirect } from 'next/navigation'

export const dynamic = 'force-dynamic'

/** Legacy combined invoice/payment view; route it through the shared invoice template. */
export default async function LegacyInvoiceWithPaymentsPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  redirect(`/invoices/print/${id}?view=receipt`)
}
