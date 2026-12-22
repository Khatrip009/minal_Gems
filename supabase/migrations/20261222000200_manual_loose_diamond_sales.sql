-- Manual loose-diamond sale mode.
-- Manual lines are invoiced and audited, but deliberately do not consume stone inventory.

ALTER TABLE public.loose_diamond_sale_items
  ALTER COLUMN stone_item_id DROP NOT NULL,
  ALTER COLUMN inventory_tag_snapshot DROP NOT NULL;

ALTER TABLE public.loose_diamond_sales
  ADD COLUMN IF NOT EXISTS sale_mode text NOT NULL DEFAULT 'tracked';

ALTER TABLE public.loose_diamond_sales
  DROP CONSTRAINT IF EXISTS loose_diamond_sales_sale_mode_check;
ALTER TABLE public.loose_diamond_sales
  ADD CONSTRAINT loose_diamond_sales_sale_mode_check
  CHECK (sale_mode IN ('tracked', 'manual'));

ALTER TABLE public.loose_diamond_sale_items
  ADD COLUMN IF NOT EXISTS line_type text NOT NULL DEFAULT 'tracked',
  ADD COLUMN IF NOT EXISTS quantity numeric(14,4),
  ADD COLUMN IF NOT EXISTS unit text NOT NULL DEFAULT 'carat',
  ADD COLUMN IF NOT EXISTS hsn_code text NOT NULL DEFAULT '71023910';

UPDATE public.loose_diamond_sale_items
   SET quantity = carat
 WHERE quantity IS NULL;

ALTER TABLE public.loose_diamond_sale_items
  DROP CONSTRAINT IF EXISTS loose_diamond_sale_items_line_type_check;
ALTER TABLE public.loose_diamond_sale_items
  ADD CONSTRAINT loose_diamond_sale_items_line_type_check
  CHECK (line_type IN ('tracked', 'manual'));

ALTER TABLE public.loose_diamond_sale_items
  DROP CONSTRAINT IF EXISTS loose_diamond_sale_items_entry_mode_consistency_check;
ALTER TABLE public.loose_diamond_sale_items
  ADD CONSTRAINT loose_diamond_sale_items_entry_mode_consistency_check
  CHECK (
    (line_type = 'tracked' AND stone_item_id IS NOT NULL AND inventory_tag_snapshot IS NOT NULL)
    OR (line_type = 'manual' AND stone_item_id IS NULL AND inventory_tag_snapshot IS NULL)
  );

ALTER TABLE public.loose_diamond_sale_items
  DROP CONSTRAINT IF EXISTS loose_diamond_sale_items_manual_quantity_check;
ALTER TABLE public.loose_diamond_sale_items
  ADD CONSTRAINT loose_diamond_sale_items_manual_quantity_check
  CHECK (quantity IS NULL OR quantity > 0);

-- Expose non-sensitive manual-line fields to active staff. Acquisition cost
-- remains available only through rpc_get_loose_diamond_sale_costs().
GRANT SELECT (
  line_type, quantity, unit, hsn_code
) ON TABLE public.loose_diamond_sale_items TO authenticated;

-- Populate quantity for subsequent tracked-inventory sales made by the original RPC.
CREATE OR REPLACE FUNCTION public.set_loose_diamond_sale_item_quantity()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $function$
BEGIN
  IF NEW.quantity IS NULL THEN
    NEW.quantity := NEW.carat;
  END IF;
  IF NEW.unit IS NULL OR BTRIM(NEW.unit) = '' THEN
    NEW.unit := 'carat';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.set_loose_diamond_sale_item_quantity() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS trg_set_loose_diamond_sale_item_quantity ON public.loose_diamond_sale_items;
CREATE TRIGGER trg_set_loose_diamond_sale_item_quantity
  BEFORE INSERT OR UPDATE OF carat, quantity, unit
  ON public.loose_diamond_sale_items
  FOR EACH ROW EXECUTE FUNCTION public.set_loose_diamond_sale_item_quantity();

CREATE OR REPLACE FUNCTION public.rpc_create_manual_loose_diamond_sale(
  p_customer_id uuid,
  p_items jsonb,
  p_payment_amount numeric DEFAULT 0,
  p_payment_method text DEFAULT 'cash',
  p_payment_reference text DEFAULT NULL,
  p_notes text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $function$
DECLARE
  v_customer record;
  v_company_state text;
  v_place_of_supply text;
  v_item jsonb;
  v_description text;
  v_category text;
  v_hsn text;
  v_quantity numeric(14,4);
  v_rate numeric(14,2);
  v_tax_rate numeric(5,2);
  v_line_subtotal numeric(14,2);
  v_line_tax numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_tax_total numeric(14,2) := 0;
  v_invoice_id uuid;
  v_sale_id uuid;
  v_sale_number text;
  v_invoice_item_id uuid;
  v_total numeric(14,2);
  v_payment numeric(14,2) := COALESCE(p_payment_amount, 0);
  v_item_count integer;
BEGIN
  IF auth.uid() IS NULL
     OR COALESCE(public.auth_role(), '') NOT IN ('admin','manager','sales','accountant') THEN
    RAISE EXCEPTION 'Only active sales, admin, manager or accountant users may create manual loose diamond sales.';
  END IF;

  IF p_customer_id IS NULL THEN
    RAISE EXCEPTION 'Select a customer before creating the sale.';
  END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array'
     OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Add at least one manual loose-diamond line.';
  END IF;
  IF jsonb_array_length(p_items) > 100 THEN
    RAISE EXCEPTION 'A single sale may contain at most 100 manual lines.';
  END IF;
  IF v_payment < 0 THEN
    RAISE EXCEPTION 'Payment amount cannot be negative.';
  END IF;
  IF v_payment > 0 AND COALESCE(p_payment_method, '') NOT IN ('cash','card','upi','bank','cheque') THEN
    RAISE EXCEPTION 'Unsupported payment method.';
  END IF;

  SELECT c.id, c.name, c.state, c.is_active
    INTO v_customer
    FROM public.customers c
   WHERE c.id = p_customer_id;
  IF NOT FOUND OR v_customer.is_active IS NOT TRUE THEN
    RAISE EXCEPTION 'Customer was not found or is inactive.';
  END IF;

  SELECT COALESCE(
           NULLIF(BTRIM(cs.state_name), ''),
           NULLIF(BTRIM(cs.state), ''),
           NULLIF(BTRIM(cs.state_code), ''),
           ''
         )
    INTO v_company_state
    FROM public.company_settings cs
   ORDER BY cs.updated_at DESC
   LIMIT 1;
  v_company_state := COALESCE(v_company_state, '');
  v_place_of_supply := COALESCE(NULLIF(BTRIM(v_customer.state), ''), v_company_state);

  -- Validate and calculate on the database, never trusting browser totals.
  SELECT COUNT(*) INTO v_item_count
    FROM jsonb_array_elements(p_items);
  IF v_item_count = 0 THEN
    RAISE EXCEPTION 'Add at least one manual loose-diamond line.';
  END IF;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    v_description := NULLIF(BTRIM(v_item->>'description'), '');
    v_category := COALESCE(NULLIF(v_item->>'category', ''), 'diamond');
    v_hsn := COALESCE(NULLIF(BTRIM(v_item->>'hsn_code'), ''), '71023910');
    v_quantity := NULLIF(v_item->>'quantity', '')::numeric;
    v_rate := NULLIF(v_item->>'rate_per_carat', '')::numeric;
    v_tax_rate := COALESCE(NULLIF(v_item->>'tax_rate', '')::numeric, 1.5);

    IF v_description IS NULL OR LENGTH(v_description) > 250 THEN
      RAISE EXCEPTION 'Each manual line needs a description of at most 250 characters.';
    END IF;
    IF v_category NOT IN ('diamond','lab_grown') THEN
      RAISE EXCEPTION 'Manual line category must be natural diamond or lab-grown diamond.';
    END IF;
    IF v_quantity IS NULL OR v_quantity <= 0 OR v_quantity > 999999.9999
       OR v_quantity <> ROUND(v_quantity, 3) THEN
      RAISE EXCEPTION 'Enter a valid quantity in carats (up to 3 decimal places) for %.', v_description;
    END IF;
    IF v_rate IS NULL OR v_rate <= 0 THEN
      RAISE EXCEPTION 'Enter a selling rate per carat greater than zero for %.', v_description;
    END IF;
    IF v_tax_rate IS NULL OR v_tax_rate < 0 OR v_tax_rate > 100 THEN
      RAISE EXCEPTION 'Enter a valid GST rate between 0 and 100 for %.', v_description;
    END IF;
    IF v_hsn !~ '^[0-9]{4,8}$' THEN
      RAISE EXCEPTION 'HSN must contain 4 to 8 digits for %.', v_description;
    END IF;

    v_line_subtotal := ROUND(v_quantity * v_rate, 2);
    v_line_tax := ROUND(v_line_subtotal * v_tax_rate / 100, 2);
    v_subtotal := v_subtotal + v_line_subtotal;
    v_tax_total := v_tax_total + v_line_tax;
  END LOOP;

  IF v_subtotal <= 0 THEN
    RAISE EXCEPTION 'Sale taxable value must be greater than zero.';
  END IF;

  INSERT INTO public.invoices (
    customer_id, invoice_date, status, payment_status,
    subtotal, discount, tax_amount, total, amount_paid, balance,
    place_of_supply, company_state, performed_by, salesperson_id,
    invoice_type, channel, notes
  ) VALUES (
    p_customer_id, CURRENT_DATE, 'draft', 'unpaid',
    v_subtotal, 0, v_tax_total, v_subtotal + v_tax_total, 0,
    v_place_of_supply, v_company_state, auth.uid(), auth.uid(),
    'tax_invoice', 'loose_diamond', NULLIF(BTRIM(p_notes), '')
  ) RETURNING id INTO v_invoice_id;

  INSERT INTO public.loose_diamond_sales (
    invoice_id, customer_id, sale_date, status, subtotal, tax_amount, total, notes, created_by, sale_mode
  ) VALUES (
    v_invoice_id, p_customer_id, CURRENT_DATE, 'draft',
    v_subtotal, v_tax_total, v_subtotal + v_tax_total,
    NULLIF(BTRIM(p_notes), ''), auth.uid(), 'manual'
  ) RETURNING id, sale_number INTO v_sale_id, v_sale_number;

  FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    v_description := BTRIM(v_item->>'description');
    v_category := COALESCE(NULLIF(v_item->>'category', ''), 'diamond');
    v_hsn := COALESCE(NULLIF(BTRIM(v_item->>'hsn_code'), ''), '71023910');
    v_quantity := (v_item->>'quantity')::numeric;
    v_rate := (v_item->>'rate_per_carat')::numeric;
    v_tax_rate := COALESCE(NULLIF(v_item->>'tax_rate', '')::numeric, 1.5);
    v_line_subtotal := ROUND(v_quantity * v_rate, 2);
    v_line_tax := ROUND(v_line_subtotal * v_tax_rate / 100, 2);

    INSERT INTO public.invoice_items (
      invoice_id, inventory_item_id, display_order, item_description, hsn_code,
      net_metal_weight_g, metal_value, stone_pcs_total, stone_carat_total,
      stone_details, stone_value, subtotal, discount, tax_rate, tax_amount, total, notes
    ) VALUES (
      v_invoice_id, NULL,
      (SELECT COUNT(*)::integer FROM public.invoice_items WHERE invoice_id = v_invoice_id),
      v_description, v_hsn,
      0, 0, 0, v_quantity,
      jsonb_build_array(jsonb_build_object(
        'line_type', 'manual', 'category', v_category,
        'quantity', v_quantity, 'unit', 'carat', 'rate_per_carat', v_rate,
        'tax_rate', v_tax_rate, 'hsn_code', v_hsn
      )),
      v_line_subtotal, v_line_subtotal, 0, v_tax_rate, v_line_tax,
      v_line_subtotal + v_line_tax,
      'Manual loose diamond line; no individual inventory item consumed.'
    ) RETURNING id INTO v_invoice_item_id;

    INSERT INTO public.loose_diamond_sale_items (
      sale_id, invoice_item_id, stone_item_id, inventory_tag_snapshot,
      category, description_snapshot, carat, cost_per_carat, rate_per_carat,
      tax_rate, subtotal, tax_amount, total,
      line_type, quantity, unit, hsn_code
    ) VALUES (
      v_sale_id, v_invoice_item_id, NULL, NULL,
      v_category, v_description, v_quantity, 0, v_rate,
      v_tax_rate, v_line_subtotal, v_line_tax, v_line_subtotal + v_line_tax,
      'manual', v_quantity, 'carat', v_hsn
    );
  END LOOP;

  PERFORM public.fn_recalc_invoice(v_invoice_id);
  UPDATE public.invoices SET status = 'issued' WHERE id = v_invoice_id;

  SELECT total INTO v_total FROM public.invoices WHERE id = v_invoice_id;
  UPDATE public.loose_diamond_sales
     SET status = 'completed', subtotal = v_subtotal,
         tax_amount = v_tax_total, total = v_total, updated_at = NOW()
   WHERE id = v_sale_id;

  -- Manual mode deliberately does not create a stock or COGS journal entry:
  -- no individual stone or acquisition cost was supplied/consumed.
  IF v_payment > 0 THEN
    IF v_payment > v_total + 0.01 THEN
      RAISE EXCEPTION 'Payment amount cannot exceed invoice total.';
    END IF;
    INSERT INTO public.invoice_payments (
      invoice_id, amount, payment_method, payment_date, reference, paid_by
    ) VALUES (
      v_invoice_id, v_payment, p_payment_method, CURRENT_DATE,
      NULLIF(BTRIM(p_payment_reference), ''), auth.uid()
    );
  END IF;

  RETURN v_sale_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.rpc_create_manual_loose_diamond_sale(uuid, jsonb, numeric, text, text, text)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rpc_create_manual_loose_diamond_sale(uuid, jsonb, numeric, text, text, text)
  TO authenticated;

COMMENT ON FUNCTION public.rpc_create_manual_loose_diamond_sale(uuid, jsonb, numeric, text, text, text) IS
  'Creates a GST invoice and audit register entries for manually entered loose-diamond quantities; it does not consume tracked stone inventory.';
