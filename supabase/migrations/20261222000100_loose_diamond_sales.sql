-- Loose diamond sales are handled outside the general POS.
-- Each sale creates a normal GST invoice and atomically consumes the selected stone items.

create sequence if not exists public.loose_diamond_sale_number_seq;

create table if not exists public.loose_diamond_sales (
  id uuid primary key default gen_random_uuid(),
  sale_number text not null unique default (
    'LDS-' || lpad(nextval('public.loose_diamond_sale_number_seq')::text, 6, '0')
  ),
  invoice_id uuid not null unique references public.invoices(id) on delete restrict,
  customer_id uuid not null references public.customers(id) on delete restrict,
  sale_date date not null default current_date,
  status text not null default 'draft'
    check (status in ('draft', 'completed', 'voided')),
  subtotal numeric(14,2) not null default 0 check (subtotal >= 0),
  tax_amount numeric(14,2) not null default 0 check (tax_amount >= 0),
  total numeric(14,2) not null default 0 check (total >= 0),
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.loose_diamond_sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.loose_diamond_sales(id) on delete cascade,
  invoice_item_id uuid not null references public.invoice_items(id) on delete restrict,
  stone_item_id uuid not null references public.stone_items(id) on delete restrict,
  inventory_tag_snapshot text not null,
  certificate_number_snapshot text,
  certificate_issuer_snapshot text,
  verification_url_snapshot text,
  category text not null,
  description_snapshot text not null,
  shape text,
  color text,
  clarity text,
  cut text,
  polish text,
  symmetry text,
  fluorescence text,
  carat numeric(10,4) not null check (carat > 0),
  cost_per_carat numeric(14,2) not null default 0 check (cost_per_carat >= 0),
  rate_per_carat numeric(14,2) not null check (rate_per_carat > 0),
  tax_rate numeric(5,2) not null default 1.5 check (tax_rate >= 0 and tax_rate <= 100),
  subtotal numeric(14,2) not null check (subtotal > 0),
  tax_amount numeric(14,2) not null default 0 check (tax_amount >= 0),
  total numeric(14,2) not null check (total > 0),
  created_at timestamptz not null default now(),
  unique (sale_id, stone_item_id)
);

create index if not exists loose_diamond_sales_date_idx
  on public.loose_diamond_sales (sale_date desc, created_at desc);
create index if not exists loose_diamond_sales_customer_idx
  on public.loose_diamond_sales (customer_id, sale_date desc);
create index if not exists loose_diamond_sale_items_stone_idx
  on public.loose_diamond_sale_items (stone_item_id);

-- Keep a separate invoice channel for auditing and reporting.
alter table public.invoices drop constraint if exists chk_invoice_channel;
alter table public.invoices
  add constraint chk_invoice_channel
  check (channel = any (array['pos','online','phone','whatsapp','walk_in','loose_diamond']::text[]));

alter table public.loose_diamond_sales enable row level security;
alter table public.loose_diamond_sale_items enable row level security;

revoke all on table public.loose_diamond_sales from public, anon, authenticated;
revoke all on table public.loose_diamond_sale_items from public, anon, authenticated;
grant select on table public.loose_diamond_sales to authenticated;
-- Do not expose acquisition cost to sales users through PostgREST SELECT *.
grant select (
  id, sale_id, invoice_item_id, stone_item_id,
  inventory_tag_snapshot, certificate_number_snapshot,
  certificate_issuer_snapshot, verification_url_snapshot,
  category, description_snapshot, shape, color, clarity, cut,
  polish, symmetry, fluorescence, carat, rate_per_carat,
  tax_rate, subtotal, tax_amount, total, created_at
) on table public.loose_diamond_sale_items to authenticated;

drop policy if exists loose_diamond_sales_staff_read on public.loose_diamond_sales;
create policy loose_diamond_sales_staff_read
  on public.loose_diamond_sales
  for select to authenticated
  using (public.auth_role() = any (array['admin','manager','sales','accountant','viewer']::text[]));

drop policy if exists loose_diamond_sale_items_staff_read on public.loose_diamond_sale_items;
create policy loose_diamond_sale_items_staff_read
  on public.loose_diamond_sale_items
  for select to authenticated
  using (
    public.auth_role() = any (array['admin','manager','sales','accountant','viewer']::text[])
  );

revoke all on sequence public.loose_diamond_sale_number_seq from public, anon, authenticated;

-- Database-level guard: the general POS cannot sell loose-stone catalogue designs
-- or manually add an untracked loose diamond / loose stone line.
create or replace function public.guard_loose_stone_pos_invoice_item()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_channel text;
  v_product_type text;
begin
  select i.channel into v_channel
    from public.invoices i
   where i.id = new.invoice_id;

  if coalesce(v_channel, 'pos') = 'pos' then
    if new.inventory_item_id is not null then
      select d.product_type into v_product_type
        from public.inventory_items ii
        join public.product_variants pv on pv.id = ii.variant_id
        join public.product_designs d on d.id = pv.design_id
       where ii.id = new.inventory_item_id;

      if v_product_type is null then
        select d.product_type into v_product_type
          from public.craftsman_jobs cj
          join public.product_designs d on d.id = cj.design_id
         where cj.inventory_item_id = new.inventory_item_id
         order by cj.created_at desc
         limit 1;
      end if;
    end if;

    if v_product_type = 'loose_stone'
       or (new.inventory_item_id is null and lower(coalesce(new.item_description, '')) like '%diamond%')
       or (new.inventory_item_id is null and lower(coalesce(new.item_description, '')) like '%loose stone%')
       or btrim(coalesce(new.hsn_code, '')) = '71023910' then
      raise exception 'Loose diamonds and loose stones must be sold from Loose Diamond Sales, not the general POS.';
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function public.guard_loose_stone_pos_invoice_item() from public, anon, authenticated;
drop trigger if exists trg_guard_loose_stone_pos_invoice_item on public.invoice_items;
create trigger trg_guard_loose_stone_pos_invoice_item
  before insert or update of inventory_item_id, item_description, invoice_id
  on public.invoice_items
  for each row execute function public.guard_loose_stone_pos_invoice_item();

-- Acquisition cost is only available to management and accounting roles.
create or replace function public.rpc_get_loose_diamond_sale_costs(p_sale_id uuid)
returns table (sale_item_id uuid, cost_per_carat numeric)
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if auth.uid() is null
     or coalesce(public.auth_role(), '') not in ('admin','manager','accountant') then
    raise exception 'Only admin, manager or accountant users may view diamond acquisition costs.';
  end if;

  return query
    select sdi.id, sdi.cost_per_carat
      from public.loose_diamond_sale_items sdi
     where sdi.sale_id = p_sale_id
     order by sdi.inventory_tag_snapshot;
end;
$function$;

revoke all on function public.rpc_get_loose_diamond_sale_costs(uuid)
  from public, anon, authenticated;
grant execute on function public.rpc_get_loose_diamond_sale_costs(uuid)
  to authenticated;

-- One transactional entry point: validates staff access, reserves/sells stones,
-- creates invoice lines + stone snapshots, posts stock COGS, and optionally records payment.
create or replace function public.rpc_create_loose_diamond_sale(
  p_customer_id uuid,
  p_items jsonb,
  p_tax_rate numeric default 1.5,
  p_payment_amount numeric default 0,
  p_payment_method text default 'cash',
  p_payment_reference text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_customer record;
  v_company_state text;
  v_place_of_supply text;
  v_item jsonb;
  v_stone record;
  v_stone_id uuid;
  v_rate numeric(14,2);
  v_line_subtotal numeric(14,2);
  v_line_tax numeric(14,2);
  v_subtotal numeric(14,2) := 0;
  v_tax_total numeric(14,2) := 0;
  v_cogs_total numeric(14,2) := 0;
  v_invoice_id uuid;
  v_invoice_number text;
  v_sale_id uuid;
  v_sale_number text;
  v_invoice_item_id uuid;
  v_total numeric(14,2);
  v_payment numeric(14,2) := coalesce(p_payment_amount, 0);
  v_item_count integer;
  v_distinct_count integer;
  v_cogs_account uuid;
  v_stock_account uuid;
  v_category_label text;
begin
  if auth.uid() is null
     or coalesce(public.auth_role(), '') not in ('admin','manager','sales','accountant') then
    raise exception 'Only active sales, admin, manager or accountant users may create loose diamond sales.';
  end if;

  if p_customer_id is null then
    raise exception 'Select a customer before creating the sale.';
  end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 then
    raise exception 'Select at least one loose diamond.';
  end if;
  if jsonb_array_length(p_items) > 100 then
    raise exception 'A single sale may contain at most 100 loose diamonds.';
  end if;
  if p_tax_rate is null or p_tax_rate < 0 or p_tax_rate > 100 then
    raise exception 'Invalid GST rate.';
  end if;
  if v_payment < 0 then
    raise exception 'Payment amount cannot be negative.';
  end if;
  if v_payment > 0 and coalesce(p_payment_method, '') not in ('cash','card','upi','bank','cheque') then
    raise exception 'Unsupported payment method.';
  end if;

  select count(*), count(distinct nullif(value->>'stone_item_id',''))
    into v_item_count, v_distinct_count
    from jsonb_array_elements(p_items) as rows(value);
  if v_item_count <> v_distinct_count then
    raise exception 'The same diamond cannot be added twice to one sale.';
  end if;

  select c.id, c.name, c.state, c.is_active
    into v_customer
    from public.customers c
   where c.id = p_customer_id;
  if not found or v_customer.is_active is not true then
    raise exception 'Customer was not found or is inactive.';
  end if;

  select coalesce(
           nullif(btrim(cs.state_name), ''),
           nullif(btrim(cs.state), ''),
           nullif(btrim(cs.state_code), ''),
           ''
         )
    into v_company_state
    from public.company_settings cs
   order by cs.updated_at desc
   limit 1;
  v_company_state := coalesce(v_company_state, '');
  v_place_of_supply := coalesce(nullif(btrim(v_customer.state), ''), v_company_state);

  -- Lock and validate every selected stone before any invoice is created.
  for v_item in select value from jsonb_array_elements(p_items) as x(value) loop
    v_stone_id := nullif(v_item->>'stone_item_id', '')::uuid;
    if v_stone_id is null then
      raise exception 'Each sale line must identify a stone inventory item.';
    end if;

    select
      si.id, si.inventory_tag, si.stone_master_id, si.carat,
      si.shape, si.color, si.clarity, si.cut, si.polish, si.symmetry,
      si.fluorescence, si.cost_per_carat, si.selling_per_carat,
      si.status, sm.category, sm.name as stone_name,
      cert.certificate_number, cert.issuer as certificate_issuer,
      cert.verification_url
    into v_stone
    from public.stone_items si
    join public.stone_master sm on sm.id = si.stone_master_id
    left join public.certificates cert on cert.id = si.certificate_id
    where si.id = v_stone_id
    for update of si;

    if not found then
      raise exception 'Diamond inventory item % was not found.', v_stone_id;
    end if;
    if v_stone.status <> 'available' then
      raise exception 'Diamond % is %, not available for sale.', v_stone.inventory_tag, v_stone.status;
    end if;
    if v_stone.category not in ('diamond','lab_grown') then
      raise exception 'Inventory item % is not classified as a diamond.', v_stone.inventory_tag;
    end if;

    v_rate := coalesce(nullif(v_item->>'rate_per_carat','')::numeric, v_stone.selling_per_carat, 0);
    if v_rate <= 0 then
      raise exception 'Enter a selling rate greater than zero for diamond %.', v_stone.inventory_tag;
    end if;

    v_line_subtotal := round(v_stone.carat * v_rate, 2);
    v_line_tax := round(v_line_subtotal * p_tax_rate / 100, 2);
    v_subtotal := v_subtotal + v_line_subtotal;
    v_tax_total := v_tax_total + v_line_tax;
    v_cogs_total := v_cogs_total + round(v_stone.carat * coalesce(v_stone.cost_per_carat, 0), 2);
  end loop;

  if v_subtotal <= 0 then
    raise exception 'Sale total must be greater than zero.';
  end if;

  insert into public.invoices (
    customer_id, invoice_date, status, payment_status,
    subtotal, discount, tax_amount, total, amount_paid, balance,
    place_of_supply, company_state, performed_by, salesperson_id,
    invoice_type, channel, notes
  ) values (
    p_customer_id, current_date, 'draft', 'unpaid',
    v_subtotal, 0, v_tax_total, v_subtotal + v_tax_total, 0,
    v_place_of_supply, v_company_state, auth.uid(), auth.uid(),
    'tax_invoice', 'loose_diamond', nullif(btrim(p_notes), '')
  ) returning id, invoice_number into v_invoice_id, v_invoice_number;

  insert into public.loose_diamond_sales (
    invoice_id, customer_id, sale_date, status, subtotal, tax_amount, total, notes, created_by
  ) values (
    v_invoice_id, p_customer_id, current_date, 'draft',
    v_subtotal, v_tax_total, v_subtotal + v_tax_total,
    nullif(btrim(p_notes), ''), auth.uid()
  ) returning id, sale_number into v_sale_id, v_sale_number;

  for v_item in select value from jsonb_array_elements(p_items) as x(value) loop
    v_stone_id := nullif(v_item->>'stone_item_id', '')::uuid;

    select
      si.id, si.inventory_tag, si.stone_master_id, si.carat,
      si.shape, si.color, si.clarity, si.cut, si.polish, si.symmetry,
      si.fluorescence, si.cost_per_carat, si.selling_per_carat,
      si.status, sm.category, sm.name as stone_name,
      cert.certificate_number, cert.issuer as certificate_issuer,
      cert.verification_url
    into v_stone
    from public.stone_items si
    join public.stone_master sm on sm.id = si.stone_master_id
    left join public.certificates cert on cert.id = si.certificate_id
    where si.id = v_stone_id
    for update of si;

    v_rate := coalesce(nullif(v_item->>'rate_per_carat','')::numeric, v_stone.selling_per_carat, 0);
    v_line_subtotal := round(v_stone.carat * v_rate, 2);
    v_line_tax := round(v_line_subtotal * p_tax_rate / 100, 2);
    v_category_label := case
      when v_stone.category = 'lab_grown' then 'Lab-Grown Diamond'
      else 'Natural Cut & Polish Diamond'
    end;

    insert into public.invoice_items (
      invoice_id, inventory_item_id, item_description, hsn_code,
      net_metal_weight_g, metal_value, stone_pcs_total, stone_carat_total,
      stone_value, subtotal, discount, tax_rate, tax_amount, total,
      display_order, stone_details, notes
    ) values (
      v_invoice_id, null,
      v_category_label || ' (' || v_stone.inventory_tag || ')', '71023910',
      0, 0, 1, v_stone.carat, v_line_subtotal,
      v_line_subtotal, 0, p_tax_rate, v_line_tax, v_line_subtotal + v_line_tax,
      (select count(*)::integer from public.invoice_items where invoice_id = v_invoice_id),
      jsonb_build_array(jsonb_build_object(
        'inventory_tag', v_stone.inventory_tag,
        'category', v_stone.category,
        'shape', v_stone.shape,
        'color', v_stone.color,
        'clarity', v_stone.clarity,
        'cut', v_stone.cut,
        'carat', v_stone.carat,
        'rate_per_carat', v_rate
      )),
      'Loose diamond stock tag: ' || v_stone.inventory_tag
    ) returning id into v_invoice_item_id;

    insert into public.invoice_item_stones (
      invoice_item_id, stone_item_id, carat, pcs, rate_per_carat,
      sale_value, cost_value, notes, stone_master_id, category,
      shape, color, clarity, cut
    ) values (
      v_invoice_item_id, v_stone.id, v_stone.carat, 1, v_rate,
      v_line_subtotal,
      round(v_stone.carat * coalesce(v_stone.cost_per_carat, 0), 2),
      'Loose diamond sale ' || v_sale_number,
      v_stone.stone_master_id, v_stone.category,
      v_stone.shape, v_stone.color, v_stone.clarity, v_stone.cut
    );

    insert into public.loose_diamond_sale_items (
      sale_id, invoice_item_id, stone_item_id,
      inventory_tag_snapshot, certificate_number_snapshot,
      certificate_issuer_snapshot, verification_url_snapshot,
      category, description_snapshot, shape, color, clarity, cut,
      polish, symmetry, fluorescence, carat, cost_per_carat,
      rate_per_carat, tax_rate, subtotal, tax_amount, total
    ) values (
      v_sale_id, v_invoice_item_id, v_stone.id,
      v_stone.inventory_tag, v_stone.certificate_number,
      v_stone.certificate_issuer, v_stone.verification_url,
      v_stone.category, v_category_label, v_stone.shape, v_stone.color,
      v_stone.clarity, v_stone.cut, v_stone.polish, v_stone.symmetry,
      v_stone.fluorescence, v_stone.carat,
      coalesce(v_stone.cost_per_carat, 0), v_rate, p_tax_rate,
      v_line_subtotal, v_line_tax, v_line_subtotal + v_line_tax
    );
  end loop;

  -- Recalculate once more after stone snapshots and issue the invoice. The
  -- existing invoice triggers will move each stone to sold and post GST revenue.
  perform public.fn_recalc_invoice(v_invoice_id);
  update public.invoices
     set status = 'issued'
   where id = v_invoice_id;

  select total into v_total from public.invoices where id = v_invoice_id;
  update public.loose_diamond_sales
     set status = 'completed', subtotal = v_subtotal,
         tax_amount = v_tax_total, total = v_total, updated_at = now()
   where id = v_sale_id;

  -- Post diamond stock cost against the dedicated diamond inventory account.
  if v_cogs_total > 0 then
    v_cogs_account := public.fn_pa('COGS_STONES');
    v_stock_account := public.fn_pa('STONE_STOCK_DIAMONDS');
    if v_cogs_account is null or v_stock_account is null then
      raise exception 'Diamond COGS or diamond inventory account is not configured.';
    end if;

    perform public.fn_post_journal(
      'loose_diamond_sale_cogs', 'invoice', v_invoice_id,
      'sale', 'Cost of loose diamond sale ' || v_sale_number,
      current_date,
      jsonb_build_array(
        jsonb_build_object('account_id', v_cogs_account, 'debit', v_cogs_total, 'credit', 0,
                           'description', 'Diamond cost of goods sold'),
        jsonb_build_object('account_id', v_stock_account, 'debit', 0, 'credit', v_cogs_total,
                           'description', 'Diamond stock reduction')
      ),
      auth.uid()
    );
  end if;

  if v_payment > 0 then
    if v_payment > v_total + 0.01 then
      raise exception 'Payment amount cannot exceed invoice total.';
    end if;
    insert into public.invoice_payments (
      invoice_id, amount, payment_method, payment_date, reference, paid_by
    ) values (
      v_invoice_id, v_payment, p_payment_method, current_date,
      nullif(btrim(p_payment_reference), ''), auth.uid()
    );

  end if;

  return v_sale_id;
end;
$function$;

revoke all on function public.rpc_create_loose_diamond_sale(uuid, jsonb, numeric, numeric, text, text, text)
  from public, anon, authenticated;
grant execute on function public.rpc_create_loose_diamond_sale(uuid, jsonb, numeric, numeric, text, text, text)
  to authenticated;

comment on table public.loose_diamond_sales is
  'Dedicated loose-diamond sales register. Each completed sale is linked to a GST invoice.';
comment on table public.loose_diamond_sale_items is
  'Stone-level audit snapshots for every loose diamond sold through the dedicated sales workflow.';


-- Keep the dedicated register in sync if an invoice is later voided.
create or replace function public.sync_loose_diamond_sale_status()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if new.status = 'voided' and old.status is distinct from 'voided' then
    update public.loose_diamond_sales
       set status = 'voided', updated_at = now()
     where invoice_id = new.id;
  elsif new.status = 'issued' and old.status is distinct from 'issued' then
    update public.loose_diamond_sales
       set status = 'completed', updated_at = now()
     where invoice_id = new.id;
  end if;
  return new;
end;
$function$;

revoke all on function public.sync_loose_diamond_sale_status() from public, anon, authenticated;
drop trigger if exists trg_sync_loose_diamond_sale_status on public.invoices;
create trigger trg_sync_loose_diamond_sale_status
  after update of status on public.invoices
  for each row execute function public.sync_loose_diamond_sale_status();
