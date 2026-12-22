# Minal Gems — Unified Invoice Styling Patch

## Purpose

Make every tax-invoice print/PDF entry point use one canonical invoice renderer: the Tally-style layout already implemented at `/invoices/print/[id]`.

The canonical renderer keeps the A4 layout and **55 mm top letterhead clearance** (`@page { margin: 55mm 8mm 8mm; }`). The on-screen preview retains a blank letterhead zone; that spacer is hidden in print so the top space is not doubled.

## What changes

1. `/invoices/print/[id]` remains the sole tax-invoice renderer and supports staff users plus the customer who owns the linked order.
2. Customer access is verified against `orders.invoice_id` and `orders.customer_id` before the server switches to the service-role client. Non-owner customers cannot view the invoice.
3. `/invoice-print/[id]` is retained as a backward-compatible redirect to `/invoices/print/[id]` so older links and bookmarks receive the same styling.
4. `/account/orders/[orderNumber]/invoice` verifies the signed-in customer's ownership of the order, then redirects to the same canonical invoice route.
5. Dashboard invoice-detail, order-detail and download/print actions now point directly to the canonical route. The combined invoice/payment view also uses the canonical design; standalone payment receipts remain separate documents.

## Files in this overlay

- `app/(print)/invoices/print/[id]/page.tsx`
- `app/(print)/invoice-print/[id]/page.tsx`
- `app/(print)/account/orders/[orderNumber]/invoice/page.tsx`
- `app/(dashboard)/invoices/[id]/page.tsx`
- `app/(dashboard)/orders/[id]/page.tsx`
- `app/(dashboard)/orders/[id]/order-actions.tsx`
- `app/(dashboard)/invoices/[id]/invoice-pdf-button.tsx`
- `app/(print)/invoice-print/[id]/receipt/page.tsx`

## Apply

Copy all eight source files into the same paths in the existing repository. This is an incremental source overlay; it does not include or replace the rest of the application and it has no database migration.

This patch assumes the existing loose-diamond/manual-entry source patches (through migration 004) are already applied. Do not restore older invoice page files over these versions after applying this patch.

## Verify in staging

1. Open a normal POS invoice from the invoice detail page and print it.
2. Open a normal invoice from the invoice list and print it.
3. Open a loose-diamond tracked sale invoice and a manual loose-diamond sale invoice.
4. Open an online-order invoice while signed in as the owning customer.
5. Try opening that same invoice as a different customer; it must return not found.
6. Confirm the same Tally-style structure and 55 mm top letterhead clearance for every tax invoice.
7. Confirm payment receipt pages remain separate receipt documents.

## Verification performed here

- TypeScript/TSX transpile syntax checks passed for all eight changed files.
- Grep audit confirmed the independent jsPDF invoice generator has been removed; invoice and combined invoice/payment links now resolve to the canonical renderer. The old routes remain only as backward-compatible redirects.
- Full Next.js build and live Supabase/customer-session tests were not run because dependencies are not installed in this workspace and no live credentials were supplied.

### Combined invoice/payment print

The legacy `/invoice-print/[id]/receipt` URL previously rendered a second tax-invoice layout with payment details. It now redirects to `/invoices/print/[id]?view=receipt`, which keeps the canonical Tally invoice styling and appends a payment/settlement summary and payment detail table. The dashboard payment-summary link now opens `/invoices/print/[id]?view=receipt` directly, using the canonical invoice styling with a payment section. The standalone customer payment receipt at `/account/orders/[orderNumber]/receipt` remains a separate receipt document. The separate dashboard `Download PDF` action has also been changed to open the canonical invoice page, so it no longer creates a differently styled jsPDF file.
