# Minal Gems - Loose Diamond POS Separation and Invoice Layout Patch

This is a source overlay for the Minal Gems repository, not a replacement application.

## What this patch changes

1. Removes catalogue designs classified as `loose_stone` from the general POS item picker. It also respects the existing `pos_enabled` flags on designs and variants.
2. Blocks loose-diamond / loose-stone invoice lines in the general `pos` channel at the database trigger level, including the reference HSN `71023910`. Loose diamond sales must use the dedicated workflow.
3. Adds a separate Loose Diamond Sales workflow with two entry modes: (a) tracked inventory, selecting individually tagged natural/lab-grown diamonds and capturing tag, certificate, 4Cs, carat and rate snapshots; and (b) manual entry, where staff enter a description, natural/lab-grown type, quantity in carats, rate per carat, HSN and a per-line GST rate without requiring a stock tag.
4. Creates a normal GST invoice from either entry mode. Tracked sales link the stones to invoice items, move each stone to `sold`, record a stone transaction and post the diamond COGS/inventory journal. Manual sales preserve a line-level audit snapshot and invoice but deliberately do not consume stock or post COGS because no individual stock/cost record was selected. Both modes optionally record a payment.
5. Adds a dedicated register, sale detail/verification page, individual invoice print links and a printable sales-register report.
6. Reworks the invoice print page to follow the supplied Tally-style PDF structure: seller/invoice metadata, consignee, buyer, goods grid, GST breakdown, amount-in-words, PAN/bank details, declaration and authorised signatory.
7. Reserves a **55 mm top print margin** for the pre-printed letterhead. The preview shows the blank space; printing uses the 55 mm `@page` top margin and hides the preview spacer to avoid doubling it.
8. Restricts the new sale-item acquisition-cost snapshot column from ordinary authenticated SELECT access. Admin, manager and accountant users obtain it through a role-checked RPC.

## Files in this overlay

- `supabase/migrations/20261222000100_loose_diamond_sales.sql`
- `supabase/migrations/20261222000200_manual_loose_diamond_sales.sql`
- `supabase/migrations/20261222000300_manual_quantity_two_decimals.sql`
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
4. Apply the migrations in filename order using the project's normal migration deployment procedure (`supabase db push`) or the Supabase SQL Editor against the intended project. The second migration extends the first one; the third migration updates the manual-entry quantity rule for databases where the first two migrations have already been applied. Do not apply the second or third migration without the first migration. Confirm the target project before running them.
5. Install dependencies in the normal CI/development environment, then run `npm run lint` and `npm run build`.

## End-to-end test plan

Use staging data and a non-production customer.

1. Create/confirm an active customer with the correct GSTIN and state.
2. Create/confirm an active `stone_master` row categorized `diamond` or `lab_grown`, plus an available `stone_items` record with a unique inventory tag, carat, 4C details, certificate (when available), cost per carat and selling rate per carat.
3. Open **Sell → Loose Diamond Sales** and test both modes. For **Tracked inventory**, choose a customer and one or more available stones, review the per-carat selling rate, GST and total, optionally enter a payment, and submit. For **Manual entry**, add one or more rows with description, natural/lab-grown type, quantity in carats, rate per carat, HSN and per-line GST rate; then submit with a test customer.
4. Verify the sale appears in the register, opens its detail page, and has an individual invoice print/PDF link. Check the sale-item snapshots, certificate link, invoice total, payment and balance.
5. Print the invoice on A4 with browser headers/footers disabled and scale 100%. Confirm the **first 55 mm from the top is blank** for the letterhead and compare the remaining table structure to the supplied invoice.
6. Open the sales register and use **Print / Save PDF**. Verify each sale, stone tag, certificate, invoice number, carat, rate, tax, total, paid amount, balance and status.
7. For tracked mode, confirm every selected stone has `stone_items.status = 'sold'` and a matching `stone_transactions` sale row, with balanced COGS/inventory postings. For manual mode, confirm there is no `stone_item_id`, no inventory status change and no COGS journal entry; verify the quantity × rate, each GST rate, tax amount and invoice total on the invoice and register.
8. Try to add a loose-stone design or manual diamond line in the general POS. It should not appear in the picker, and a direct invoice-item insert in the `pos` channel with the blocked description/HSN should fail. Manual loose-diamond lines are permitted only through the dedicated `loose_diamond` channel.
9. In staging, void both test invoices using the existing authorised invoice-void workflow. For tracked mode, confirm the stone is returned to `available`, an `invoice_void` stone transaction is recorded, and the tracked COGS/inventory postings are reversed. For manual mode, confirm the sale status becomes `voided`; there should be no stock restoration because the sale did not consume tracked inventory.

## Manual-entry behavior and tax note

- Manual quantity is entered in **carats with a maximum of 2 decimal places** and the rate is **per carat**, matching the required client workflow and supplied invoice example. Values such as `149.41` are accepted; values with 3 or more decimal places are rejected in both the form and the database RPC. The invoice, sale-detail and register outputs also display manual quantities to 2 decimals. Existing tracked-inventory carat precision is unchanged. Tracked inventory carat precision remains unchanged. Each manual row has its own GST percentage and HSN field. Multiple manual lines can be added to one invoice.
- The database recalculates all amounts from the submitted quantity, rate and tax rate; client-side totals are only a preview.
- Manual rows are explicitly marked `line_type = 'manual'` and the sale is marked `sale_mode = 'manual'`. No stone tag, certificate or 4C record is invented.
- Manual sales do not update `stone_items`, `stone_lots` or stock ledgers. They do not create COGS because there is no selected inventory cost. Use tracked inventory mode whenever the stock already exists in the ERP.
- HSN `71023910` and the default GST rate `1.5%` are defaults taken from the reference invoice, not a legal tax determination. Confirm the correct HSN and tax for each category/transaction before production.

## Verification performed in this environment

- All changed TypeScript/TSX files passed TypeScript syntax parsing, including the manual-entry form, sale detail/register and print register.
- A representative static A4 invoice layout was rendered and visually inspected. It preserves the 55 mm letterhead space and fits the sample invoice sections on one page.
- A full Next.js build, ESLint run and live database migration execution (including the new manual-entry migration) were **not** verified here: the uploaded workspace did not contain a usable Next.js package/docs installation, and dependency installation timed out. Run these checks in the project's normal development/CI environment before deployment.

## Important

The migration and application code are supplied as a patch only. This package has not been applied to the live Supabase project and the application has not been deployed. Do not use it in production until the migration has been reviewed/applied in staging and the end-to-end checks above pass.


## Migration 004 — invoice INSERT correction

If migrations 001, 002 and 003 have already been applied, apply only `20261222000400_fix_manual_loose_diamond_invoice_insert.sql`. It fixes the manual invoice INSERT by supplying the `balance` value, and adds `loose_diamond` to the allowed invoice channel constraint used by this workflow. The migration replaces the manual-sale RPC; it does not rewrite prior sales.
