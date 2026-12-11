-- Minal Gems Stage 1: transactional email outbox
-- Apply only after taking a verified database backup.
-- Authentication emails remain managed by Supabase Auth SMTP templates.

create table if not exists public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique
    check (length(btrim(idempotency_key)) between 1 and 256),
  template_key text not null check (template_key in (
    'customer_welcome', 'order_received', 'order_confirmed', 'order_shipped',
    'order_delivered', 'order_cancelled', 'invoice_issued', 'payment_received',
    'return_received', 'return_completed', 'refund_processed', 'repair_received',
    'repair_ready', 'repair_delivered', 'new_order_staff_alert',
    'payment_received_staff_alert', 'refund_staff_alert', 'repair_job_staff_alert'
  )),
  template_version text not null default 'unrendered'
    check (length(btrim(template_version)) between 1 and 64),
  rendered_payload jsonb
    check (rendered_payload is null or jsonb_typeof(rendered_payload) = 'object'),
  recipient_email text not null
    check (length(recipient_email) <= 254 and position('@' in recipient_email) > 1 and recipient_email !~ '[[:space:]]'),
  recipient_name text,
  template_data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(template_data) = 'object'),
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'sent', 'failed')),
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sent', 'delivered', 'delayed', 'bounced', 'complained', 'suppressed', 'failed')),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts between 1 and 12),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  provider_message_id text,
  last_error text,
  sent_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists email_outbox_queue_idx
  on public.email_outbox (status, next_attempt_at, created_at)
  where status in ('queued', 'processing');

create index if not exists email_outbox_recipient_created_idx
  on public.email_outbox (recipient_email, created_at desc);

create unique index if not exists email_outbox_provider_message_uidx
  on public.email_outbox (provider_message_id)
  where provider_message_id is not null;

create table if not exists public.email_delivery_events (
  id uuid primary key default gen_random_uuid(),
  provider_event_id text not null unique,
  provider_message_id text,
  event_type text not null,
  event_data jsonb not null default '{}'::jsonb
    check (jsonb_typeof(event_data) = 'object'),
  occurred_at timestamptz,
  received_at timestamptz not null default now()
);

create index if not exists email_delivery_events_message_idx
  on public.email_delivery_events (provider_message_id, received_at desc);

alter table public.email_outbox enable row level security;
alter table public.email_delivery_events enable row level security;

-- Queue and delivery logs are private. Only the server-side service role may access them.
revoke all on table public.email_outbox from public, anon, authenticated;
revoke all on table public.email_delivery_events from public, anon, authenticated;
grant all privileges on table public.email_outbox to service_role;
grant all privileges on table public.email_delivery_events to service_role;

create or replace function public.email_outbox_set_updated_at()
returns trigger
language plpgsql
set search_path = pg_catalog, public
as $function$
begin
  new.updated_at := now();
  return new;
end;
$function$;

revoke all on function public.email_outbox_set_updated_at() from public, anon, authenticated;

drop trigger if exists trg_email_outbox_updated_at on public.email_outbox;
create trigger trg_email_outbox_updated_at
before update on public.email_outbox
for each row execute function public.email_outbox_set_updated_at();

-- Atomically claim a batch. SKIP LOCKED permits multiple workers without double-claiming rows.
create or replace function public.claim_email_outbox(p_limit integer default 20, p_email_id uuid default null)
returns table (
  id uuid,
  idempotency_key text,
  template_key text,
  recipient_email text,
  recipient_name text,
  template_data jsonb,
  template_version text,
  rendered_payload jsonb,
  attempts integer,
  max_attempts integer
)
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  -- A crashed worker must not leave a row locked forever.
  update public.email_outbox e
     set status = 'failed',
         delivery_status = 'failed',
         locked_at = null,
         last_error = coalesce(e.last_error, 'Maximum attempts reached after stale worker lock')
   where e.status = 'processing'
     and e.locked_at < now() - interval '15 minutes'
     and e.attempts >= e.max_attempts;

  return query
  with candidates as (
    select e.id
      from public.email_outbox e
     where (
       ((e.status = 'queued' and e.next_attempt_at <= now())
        or
        (e.status = 'processing'
        and e.locked_at < now() - interval '15 minutes'
         and e.attempts < e.max_attempts))
       and (p_email_id is null or e.id = p_email_id)
     )
     order by e.created_at asc
     limit greatest(1, least(coalesce(p_limit, 20), 50))
     for update skip locked
  ), claimed as (
    update public.email_outbox e
       set status = 'processing',
           locked_at = now(),
           attempts = e.attempts + 1
      from candidates c
     where e.id = c.id
    returning e.id, e.idempotency_key, e.template_key, e.recipient_email,
              e.recipient_name, e.template_data, e.template_version,
              e.rendered_payload, e.attempts, e.max_attempts
  )
  select * from claimed;
end;
$function$;

revoke all on function public.claim_email_outbox(integer, uuid) from public, anon, authenticated;
grant execute on function public.claim_email_outbox(integer, uuid) to service_role;

-- Shared enqueue helper used only by database triggers.
create or replace function public.enqueue_email_event(
  p_idempotency_key text,
  p_template_key text,
  p_recipient_email text,
  p_recipient_name text,
  p_template_data jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
begin
  if coalesce(trim(p_recipient_email), '') = ''
     or length(trim(p_recipient_email)) > 254
     or position('@' in trim(p_recipient_email)) < 2
     or trim(p_recipient_email) ~ '[[:space:]]' then
    return;
  end if;

  insert into public.email_outbox (
    idempotency_key, template_key, recipient_email, recipient_name, template_data
  ) values (
    p_idempotency_key,
    p_template_key,
    lower(trim(p_recipient_email)),
    nullif(trim(p_recipient_name), ''),
    coalesce(p_template_data, '{}'::jsonb)
  )
  on conflict (idempotency_key) do nothing;
end;
$function$;

revoke all on function public.enqueue_email_event(text, text, text, text, jsonb) from public, anon, authenticated;

-- Internal operational alerts go to active non-customer profiles with an email address.
-- This supports legacy staff role values and the planned admin/staff model.
-- If no staff profile has an email, company_settings.email is the fallback recipient.
create or replace function public.enqueue_staff_email_event(
  p_idempotency_key text,
  p_template_key text,
  p_template_data jsonb
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_staff record;
  v_company_email text;
  v_company_name text;
  v_recipient_count integer := 0;
begin
  for v_staff in
    select p.id, p.full_name, p.email
      from public.profiles p
     where p.is_active = true
       and p.role <> 'customer'
       and coalesce(trim(p.email), '') <> ''
  loop
    perform public.enqueue_email_event(
      p_idempotency_key || ':staff:' || v_staff.id::text,
      p_template_key,
      v_staff.email,
      v_staff.full_name,
      p_template_data
    );
    v_recipient_count := v_recipient_count + 1;
  end loop;

  if v_recipient_count = 0 then
    select cs.email, cs.name
      into v_company_email, v_company_name
      from public.company_settings cs
     order by cs.updated_at desc
     limit 1;

    if v_company_email is not null then
      perform public.enqueue_email_event(
        p_idempotency_key || ':company',
        p_template_key,
        v_company_email,
        v_company_name,
        p_template_data
      );
    end if;
  end if;
end;
$function$;

revoke all on function public.enqueue_staff_email_event(text, text, jsonb) from public, anon, authenticated;

-- Customer welcome email. Supabase Auth still sends confirmation / invite / recovery messages.
create or replace function public.trg_email_customer_welcome()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_customer record;
  v_email_confirmed_at timestamptz;
begin
  if new.role <> 'customer' or new.customer_id is null or not new.is_active then
    return new;
  end if;

  select u.email_confirmed_at
    into v_email_confirmed_at
    from auth.users u
   where u.id = new.id;

  -- Do not send a welcome email until Supabase Auth has verified the address.
  if v_email_confirmed_at is null then
    return new;
  end if;

  select c.id, c.name, c.email
    into v_customer
    from public.customers c
   where c.id = new.customer_id;

  if v_customer.email is not null then
    perform public.enqueue_email_event(
      'customer:' || v_customer.id::text || ':welcome',
      'customer_welcome',
      v_customer.email,
      v_customer.name,
      jsonb_build_object('customer_name', v_customer.name)
    );
  end if;
  return new;
end;
$function$;

revoke all on function public.trg_email_customer_welcome() from public, anon, authenticated;
drop trigger if exists trg_email_customer_welcome on public.profiles;
create trigger trg_email_customer_welcome
after insert on public.profiles
for each row execute function public.trg_email_customer_welcome();

-- Also enqueue on the Auth confirmation update (covers users confirmed after their profile was created).
create or replace function public.trg_email_customer_welcome_after_confirmation()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_profile record;
begin
  if tg_op = 'UPDATE' then
    if old.email_confirmed_at is not null then
      return new;
    end if;
  end if;
  if new.email_confirmed_at is null then
    return new;
  end if;

  select p.id, p.customer_id, p.full_name, p.role, c.name, c.email
    into v_profile
    from public.profiles p
    join public.customers c on c.id = p.customer_id
   where p.id = new.id
     and p.role = 'customer'
     and p.is_active = true;

  if v_profile.email is not null then
    perform public.enqueue_email_event(
      'customer:' || v_profile.customer_id::text || ':welcome',
      'customer_welcome',
      v_profile.email,
      coalesce(v_profile.name, v_profile.full_name),
      jsonb_build_object('customer_name', coalesce(v_profile.name, v_profile.full_name))
    );
  end if;
  return new;
end;
$function$;

revoke all on function public.trg_email_customer_welcome_after_confirmation() from public, anon, authenticated;
drop trigger if exists trg_email_customer_welcome_auth_insert on auth.users;
create trigger trg_email_customer_welcome_auth_insert
after insert on auth.users
for each row execute function public.trg_email_customer_welcome_after_confirmation();

drop trigger if exists trg_email_customer_welcome_auth_confirm on auth.users;
create trigger trg_email_customer_welcome_auth_confirm
after update of email_confirmed_at on auth.users
for each row execute function public.trg_email_customer_welcome_after_confirmation();

-- Order lifecycle emails.
create or replace function public.trg_email_order_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_template text;
  v_event text;
begin
  if tg_op = 'INSERT' then
    v_template := 'order_received';
    v_event := 'received';
  elsif new.status is distinct from old.status then
    v_template := case
      when new.status in ('paid', 'confirmed') then 'order_confirmed'
      when new.status = 'shipped' then 'order_shipped'
      when new.status = 'delivered' then 'order_delivered'
      when new.status = 'cancelled' then 'order_cancelled'
      else null
    end;
    v_event := case
      when new.status in ('paid', 'confirmed') then 'confirmed'
      when new.status = 'shipped' then 'shipped'
      when new.status = 'delivered' then 'delivered'
      when new.status = 'cancelled' then 'cancelled'
      else null
    end;
  end if;

  if v_template is not null then
    perform public.enqueue_email_event(
      'order:' || new.id::text || ':' || v_event,
      v_template,
      new.customer_email,
      new.customer_name,
      jsonb_build_object(
        'order_id', new.id,
        'order_number', new.order_number,
        'customer_name', new.customer_name,
        'total', new.total,
        'currency', new.currency,
        'status', new.status
      )
    );
  end if;

  if tg_op = 'INSERT' then
    perform public.enqueue_staff_email_event(
      'order:' || new.id::text || ':staff-alert',
      'new_order_staff_alert',
      jsonb_build_object(
        'order_id', new.id,
        'order_number', new.order_number,
        'customer_name', new.customer_name,
        'customer_phone', new.customer_phone,
        'total', new.total,
        'currency', new.currency
      )
    );
  end if;
  return new;
end;
$function$;

revoke all on function public.trg_email_order_events() from public, anon, authenticated;
drop trigger if exists trg_email_order_events on public.orders;
create trigger trg_email_order_events
after insert or update of status on public.orders
for each row execute function public.trg_email_order_events();

-- Invoice issued emails (covers both invoices inserted as issued and draft -> issued transitions).
create or replace function public.trg_email_invoice_issued()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_customer record;
  v_should_send boolean := false;
begin
  if tg_op = 'INSERT' then
    v_should_send := new.status = 'issued';
  else
    v_should_send := old.status is distinct from new.status and new.status = 'issued';
  end if;

  if not v_should_send or new.invoice_type is distinct from 'tax_invoice' then
    return new;
  end if;

  select c.name, c.email into v_customer
    from public.customers c
   where c.id = new.customer_id;

  perform public.enqueue_email_event(
    'invoice:' || new.id::text || ':issued',
    'invoice_issued',
    v_customer.email,
    v_customer.name,
    jsonb_build_object(
      'invoice_id', new.id,
      'invoice_number', new.invoice_number,
      'customer_name', v_customer.name,
      'invoice_date', new.invoice_date,
      'total', new.total,
      'balance', new.balance,
      'currency', 'INR'
    )
  );
  return new;
end;
$function$;

revoke all on function public.trg_email_invoice_issued() from public, anon, authenticated;
drop trigger if exists trg_email_invoice_issued on public.invoices;
create trigger trg_email_invoice_issued
after insert or update of status on public.invoices
for each row execute function public.trg_email_invoice_issued();

-- Payment receipts are emitted for each non-voided payment record.
create or replace function public.trg_email_invoice_payment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_invoice record;
  v_customer record;
begin
  if new.voided_at is not null
     or new.payment_method in ('store_credit', 'exchange_credit', 'gold_scheme') then
    return new;
  end if;

  select i.id, i.invoice_number, i.customer_id
    into v_invoice
    from public.invoices i
   where i.id = new.invoice_id;

  select c.name, c.email into v_customer
    from public.customers c
   where c.id = v_invoice.customer_id;

  perform public.enqueue_email_event(
    'invoice-payment:' || new.id::text || ':receipt',
    'payment_received',
    v_customer.email,
    v_customer.name,
    jsonb_build_object(
      'invoice_number', v_invoice.invoice_number,
      'receipt_number', new.receipt_number,
      'customer_name', v_customer.name,
      'payment_date', new.payment_date,
      'payment_method', new.payment_method,
      'payment_reference', new.reference,
      'payment_amount', new.amount,
      'currency', 'INR'
    )
  );

  perform public.enqueue_staff_email_event(
    'invoice-payment:' || new.id::text || ':staff-alert',
    'payment_received_staff_alert',
    jsonb_build_object(
      'invoice_number', v_invoice.invoice_number,
      'receipt_number', new.receipt_number,
      'customer_name', v_customer.name,
      'payment_method', new.payment_method,
      'payment_reference', new.reference,
      'payment_amount', new.amount,
      'currency', 'INR'
    )
  );
  return new;
end;
$function$;

revoke all on function public.trg_email_invoice_payment() from public, anon, authenticated;
drop trigger if exists trg_email_invoice_payment on public.invoice_payments;
create trigger trg_email_invoice_payment
after insert on public.invoice_payments
for each row execute function public.trg_email_invoice_payment();

-- Return lifecycle notifications.
create or replace function public.trg_email_return_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_customer record;
  v_template text;
  v_event text;
begin
  if tg_op = 'INSERT' then
    if new.status = 'completed' then
      v_template := 'return_completed';
      v_event := 'completed';
    else
      v_template := 'return_received';
      v_event := 'received';
    end if;
  elsif old.status is distinct from new.status and new.status = 'completed' then
    v_template := 'return_completed';
    v_event := 'completed';
  end if;

  if v_template is null then
    return new;
  end if;

  select c.name, c.email into v_customer
    from public.customers c
   where c.id = new.customer_id;

  perform public.enqueue_email_event(
    'return:' || new.id::text || ':' || v_event,
    v_template,
    v_customer.email,
    v_customer.name,
    jsonb_build_object(
      'return_number', new.return_number,
      'customer_name', v_customer.name,
      'return_type', new.return_type,
      'return_date', new.return_date,
      'refund_amount', new.total_refund_amount,
      'status', new.status,
      'reason', new.reason
    )
  );
  return new;
end;
$function$;

revoke all on function public.trg_email_return_events() from public, anon, authenticated;
drop trigger if exists trg_email_return_events on public.returns;
create trigger trg_email_return_events
after insert or update of status on public.returns
for each row execute function public.trg_email_return_events();

-- Refund confirmation email.
create or replace function public.trg_email_refund_payment()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_return record;
  v_customer record;
begin
  if new.voided_at is not null then
    return new;
  end if;

  select r.id, r.return_number, r.customer_id
    into v_return
    from public.returns r
   where r.id = new.return_id;

  select c.name, c.email into v_customer
    from public.customers c
   where c.id = v_return.customer_id;

  perform public.enqueue_email_event(
    'refund-payment:' || new.id::text || ':processed',
    'refund_processed',
    v_customer.email,
    v_customer.name,
    jsonb_build_object(
      'refund_number', new.refund_number,
      'return_number', v_return.return_number,
      'customer_name', v_customer.name,
      'refund_amount', new.amount,
      'payment_method', new.payment_method,
      'payment_reference', new.reference,
      'payment_date', new.payment_date,
      'currency', 'INR'
    )
  );

  perform public.enqueue_staff_email_event(
    'refund-payment:' || new.id::text || ':staff-alert',
    'refund_staff_alert',
    jsonb_build_object(
      'refund_number', new.refund_number,
      'return_number', v_return.return_number,
      'customer_name', v_customer.name,
      'refund_amount', new.amount,
      'payment_method', new.payment_method,
      'payment_reference', new.reference,
      'currency', 'INR'
    )
  );
  return new;
end;
$function$;

revoke all on function public.trg_email_refund_payment() from public, anon, authenticated;
drop trigger if exists trg_email_refund_payment on public.refund_payments;
create trigger trg_email_refund_payment
after insert on public.refund_payments
for each row execute function public.trg_email_refund_payment();

-- Repair job lifecycle notifications. Production jobs are intentionally excluded.
create or replace function public.trg_email_repair_job_events()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_customer record;
  v_template text;
  v_event text;
begin
  if new.job_type not in ('repair', 'alteration') then
    return new;
  end if;

  if tg_op = 'INSERT' then
    v_template := 'repair_received';
    v_event := 'received';
  elsif old.status is distinct from new.status and new.status = 'completed' then
    v_template := 'repair_ready';
    v_event := 'ready';
  elsif old.status is distinct from new.status and new.status = 'delivered' then
    v_template := 'repair_delivered';
    v_event := 'delivered';
  end if;

  if v_template is null then
    return new;
  end if;

  select c.name, c.email into v_customer
    from public.customers c
   where c.id = new.customer_id;

  perform public.enqueue_email_event(
    'repair-job:' || new.id::text || ':' || v_event,
    v_template,
    v_customer.email,
    v_customer.name,
    jsonb_build_object(
      'job_number', new.job_number,
      'customer_name', v_customer.name,
      'item_description', new.item_description,
      'job_type', new.job_type,
      'status', new.status,
      'due_date', new.due_date,
      'repair_charge', new.repair_charge
    )
  );

  if tg_op = 'INSERT' then
    perform public.enqueue_staff_email_event(
      'repair-job:' || new.id::text || ':staff-alert',
      'repair_job_staff_alert',
      jsonb_build_object(
        'job_number', new.job_number,
        'customer_name', v_customer.name,
        'item_description', new.item_description,
        'job_type', new.job_type,
        'due_date', new.due_date
      )
    );
  end if;
  return new;
end;
$function$;

revoke all on function public.trg_email_repair_job_events() from public, anon, authenticated;
drop trigger if exists trg_email_repair_job_events on public.craftsman_jobs;
create trigger trg_email_repair_job_events
after insert or update of status on public.craftsman_jobs
for each row execute function public.trg_email_repair_job_events();

comment on table public.email_outbox is
  'Private transactional email queue. Supabase Auth messages remain in Supabase Auth SMTP; this queue is for business notifications sent through Resend.';
comment on table public.email_delivery_events is
  'Private, idempotent Resend delivery webhook event log.';
