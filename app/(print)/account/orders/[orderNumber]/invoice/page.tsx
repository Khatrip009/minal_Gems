import { notFound, redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getCurrentCustomer } from '@/lib/storefront/actions'

export const dynamic = 'force-dynamic'

/** Customer invoice alias. Ownership is checked here and again in the canonical renderer. */
export default async function AccountOrderInvoicePage({
  params,
}: {
  params: Promise<{ orderNumber: string }>
}) {
  const { orderNumber } = await params
  const customerAuth = await getCurrentCustomer()

  if (!customerAuth) {
    redirect(`/login?next=${encodeURIComponent(`/account/orders/${orderNumber}/invoice`)}`)
  }

  const supabase = await createClient()
  const { data: order, error } = await supabase
    .from('orders')
    .select('invoice_id')
    .eq('order_number', orderNumber)
    .eq('customer_id', customerAuth.customer.id)
    .maybeSingle()

  if (error || !order?.invoice_id) notFound()
  redirect(`/invoices/print/${order.invoice_id}`)
}
