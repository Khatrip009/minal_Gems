'use client'

import { Download } from 'lucide-react'

type Props = {
  invoice: {
    id: string
  }
}

/** Open the single canonical HTML invoice renderer; browser Print can save it as PDF. */
export function InvoicePdfButton({ invoice }: Props) {
  return (
    <a
      href={`/invoices/print/${encodeURIComponent(invoice.id)}`}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50"
    >
      <Download className="h-3.5 w-3.5" /> Print / Save PDF
    </a>
  )
}
