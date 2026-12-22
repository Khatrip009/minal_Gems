# Minal Gems - Loose Diamond POS Separation and Invoice Layout Patch

This is a source overlay for the Minal Gems repository, not a replacement application.

## What this patch changes

1. Removes catalogue designs classified as `loose_stone` from the general POS item picker. It also respects the existing `pos_enabled` flags on designs and variants.
2. Blocks loose-diamond / loose-stone invoice lines in the general `pos` channel at the database trigger level, including the reference HSN `71023910`. Loose diamond sales must use the dedicated workflow.
3. Adds a separate Loose Diamond Sales workflow for individually tagged natural and lab-grown diamonds. It records the selected stone, tag, certificate details, 4Cs, carat, rate per carat, tax and line totals as immutable sale snapshots.
4. Creates a normal GST invoice from the sale workflow, links the sold stones to invoice items, moves each stone to `sold`, records a stone transaction, posts the diamond COGS/inventory journal and optionally records a payment.
5. Adds a dedicated register, sale detail/verification page, individual invoice print links and a printable sales-register report.
6. Reworks the invoice print page to follow the supplied Tally-style PDF structure: seller/invoice metadata, consignee, buyer, goods grid, GST breakdown, amount-in-words, PAN/bank details, declaration and authorised signatory.
7. Reserves a **55 mm top print margin** for the pre-printed letterhead. The preview shows the blank space; printing uses the 55 mm `@page` top margin and hides the preview spacer to avoid doubling it.
8. Restricts the new sale-item acquisition-cost snapshot column from ordinary authenticated SELECT access. Admin, manager and accountant users obtain it through a role-checked RPC.

## Files in this overlay

- `supabase/migrations/20261222000100_loose_diamond_sales.sql`
- `app/(dashboard)/invoices/new/page.tsx`
- `app/(dashboard)/invoices/new/new-invoice-form.tsx`
- `app/(dashboard)/loose-diamond-sales/page.tsx`
- `app/(dashboard)/loose-diamond-sales/new/page.tsx`
- `app/(dashboard)/loose-diamond-sales/new/loose-diamond-sale-form.tsx`
- `app/(dashboard)/loose-diamond-sales/[id]/page.tsx`
- `app/(print)/invoices/print/[id]/page.tsx`
- `app/(print)/loose-diamond-sales/report/print/page.tsx`
- `app/(print)/loose-diamond-sales/report/print/print-button.tsx`
- `lib/nav.ts`

## Apply safely

1. Take a current database backup and apply this first in a staging Supabase project.
2. Copy the overlay files into the matching paths in the existing repository. Do not replace the rest of the application with this ZIP.
3. Review the HSN and GST defaults before production use. The natural-diamond HSN `71023910` and 1.5% GST default mirror the supplied invoice example; they are not a determination of the correct tax treatment for every stone category, transaction or place of supply. In particular, verify the correct HSN/tax treatment for lab-grown diamonds with the company's tax adviser.
4. Apply the migration using the project's normal migration deployment procedure (`supabase db push`) or the Supabase SQL Editor against the intended project. Confirm the target project before running it.
5. Install dependencies in the normal CI/development environment, then run `npm run lint` and `npm run build`.

## End-to-end test plan

Use staging data and a non-production customer.

1. Create/confirm an active customer with the correct GSTIN and state.
2. Create/confirm an active `stone_master` row categorized `diamond` or `lab_grown`, plus an available `stone_items` record with a unique inventory tag, carat, 4C details, certificate (when available), cost per carat and selling rate per carat.
3. Open **Sell → Loose Diamond Sales**, create a sale, choose the customer and one or more available stones, review the per-carat selling rate, tax and total, optionally enter a payment, and submit.
4. Verify the sale appears in the register, opens its detail page, and has an individual invoice print/PDF link. Check the sale-item snapshots, certificate link, invoice total, payment and balance.
5. Print the invoice on A4 with browser headers/footers disabled and scale 100%. Confirm the **first 55 mm from the top is blank** for the letterhead and compare the remaining table structure to the supplied invoice.
6. Open the sales register and use **Print / Save PDF**. Verify each sale, stone tag, certificate, invoice number, carat, rate, tax, total, paid amount, balance and status.
7. Confirm the sold stone has `stone_items.status = 'sold'` and a matching `stone_transactions` sale row. Confirm the invoice and COGS postings are present and balanced.
8. Try to add a loose-stone design or a manual diamond line in the general POS. It should not appear in the picker, and a direct invoice-item insert in the `pos` channel with the blocked description/HSN should fail.
9. In staging, void the test invoice using the existing authorised invoice-void workflow. Confirm the stone is returned to `available`, an `invoice_void` stone transaction is recorded, the sale status becomes `voided`, and the invoice-related postings (including the loose-diamond COGS event) are reversed by the existing invoice-void process.

## Verification performed in this environment

- All changed TypeScript/TSX files passed TypeScript syntax parsing.
- A representative static A4 invoice layout was rendered and visually inspected. It preserves the 55 mm letterhead space and fits the sample invoice sections on one page.
- A full Next.js build, ESLint run and live database migration execution were **not** verified here: the uploaded workspace did not contain a usable Next.js package/docs installation, and dependency installation timed out. Run these checks in the project's normal development/CI environment before deployment.

## Important

The migration and application code are supplied as a patch only. This package has not been applied to the live Supabase project and the application has not been deployed. Do not use it in production until the migration has been reviewed/applied in staging and the end-to-end checks above pass.
