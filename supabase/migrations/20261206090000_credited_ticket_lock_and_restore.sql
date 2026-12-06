-- A fully credited ticket stays closed; an archived one can be put back on
-- the board for a day. (2026-12-06)
--
-- 1. Fully credited = closed.
--
--    A credit note for the whole of a bill turns the bill 'cancelled'. Every
--    lock on a ticket asked only for a bill still 'issued', so a full credit
--    unlocked the lot - vehicle, customer, works, final price - and the web
--    moved the ticket back to מוכן to be worked on and billed again. The
--    garage's rule now: a fully credited job is a closed record. It stays in
--    שולם and only its internal notes can still be written; a job that has to
--    be done again is a new ticket.
--
--    So each lock reads a bill as 'issued' OR 'cancelled'. ticket_is_open
--    follows, or a customer's or a car's edit would try to carry itself onto a
--    credited ticket and be refused by the lock below it. Each function is
--    recreated verbatim from the migration named above it, with that one test
--    changed.
--
--    And the status: a credited ticket may still reach שולם (the credit lands
--    on a ticket in מוכן when an open חשבונית מס is credited) or be cancelled,
--    and nothing else - the board's drag would otherwise reopen it.
--
-- 2. Back on the board from the archive.
--
--    A paid ticket leaves the board the morning after it was paid (isArchived,
--    by paid_at). restored_at puts it back: stamped by the database when a
--    client sets it, and the board counts the day from whichever of the two is
--    later - so a restored ticket is on the board today and in the archive
--    again tomorrow. Nothing else about it changes: not the status, not the
--    payment, not paid_at, which is a fact about the money.
--
--    Only a ticket in שולם: anything else is on the board already, and a
--    cancelled one never comes back (tickets are frozen whole once cancelled).

-- 1. ---------------------------------------------------------------------------

-- tickets_vehicle_follows_invoice, recreated from 20261103090000_ticket_vehicle_edit.sql
create or replace function public.tickets_vehicle_follows_invoice() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  if (new.plate, new.car, new.year, new.km, new.vehicle_code)
       is not distinct from
     (old.plate, old.car, old.year, old.km, old.vehicle_code) then
    return new;
  end if;

  if exists (
    select 1 from public.invoices
     where ticket_id = new.id
       and doc_type in ('invoice_receipt', 'tax_invoice')
       and status in ('issued', 'cancelled')
  ) then
    raise exception 'ticket % has an issued invoice — its vehicle cannot be changed', new.key
      using errcode = '42501';
  end if;
  return new;
end $$;

-- works_follow_ticket_lock, recreated from 20261103100000_line_discounts.sql
create or replace function public.works_follow_ticket_lock() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  tid uuid;
begin
  if tg_table_name = 'works' then
    tid := coalesce(new.ticket_id, old.ticket_id);
  else
    select w.ticket_id into tid from public.works w
     where w.id = coalesce(new.work_id, old.work_id);
  end if;

  if exists (select 1 from public.tickets where id = tid and status = 'cancelled') then
    raise exception 'the ticket is cancelled and its works cannot be changed'
      using errcode = '42501';
  end if;

  if exists (
    select 1 from public.invoices
     where ticket_id = tid
       and doc_type in ('invoice_receipt', 'tax_invoice')
       and status in ('issued', 'cancelled')
  ) then
    raise exception 'the ticket has an issued invoice and its works cannot be changed'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

-- tickets_customer_follows_invoice, recreated from 20261103110000_ticket_customer_edit.sql
create or replace function public.tickets_customer_follows_invoice() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  if (new.customer_id, new.customer_name, new.phone, new.email, new.address)
       is not distinct from
     (old.customer_id, old.customer_name, old.phone, old.email, old.address) then
    return new;
  end if;

  if exists (
    select 1 from public.invoices
     where ticket_id = new.id
       and doc_type in ('invoice_receipt', 'tax_invoice')
       and status in ('issued', 'cancelled')
  ) then
    raise exception 'ticket % has an issued invoice — its customer cannot be changed', new.key
      using errcode = '42501';
  end if;

  if new.customer_id is distinct from old.customer_id then
    if new.customer_id is null then
      raise exception 'ticket % cannot be detached from its customer', new.key
        using errcode = '23502';
    end if;
    if not exists (
      select 1 from public.customers
       where id = new.customer_id and garage_id = new.garage_id
    ) then
      raise exception 'customer not found or not in this garage' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;

-- tickets_final_price_guard, recreated from 20261112090000_ticket_final_price.sql
create or replace function public.tickets_final_price_guard() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  if tg_op = 'UPDATE' and new.final_price is not distinct from old.final_price then
    return new;
  end if;
  if tg_op = 'INSERT' and new.final_price is null then
    return new;
  end if;

  if not public.is_garage_admin() then
    raise exception 'only an admin can set the final price of a ticket'
      using errcode = '42501';
  end if;

  if tg_op = 'UPDATE' and exists (
    select 1 from public.invoices
     where ticket_id = new.id
       and doc_type in ('invoice_receipt', 'tax_invoice')
       and status in ('issued', 'cancelled')
  ) then
    raise exception 'the ticket has an issued invoice and its final price cannot be changed'
      using errcode = '42501';
  end if;

  return new;
end $$;

-- ticket_is_open, recreated from 20261110100000_legacy_history_tickets.sql
create or replace function public.ticket_is_open(p_ticket_id uuid, p_status text) returns boolean
    language sql stable security definer
    set search_path to ''
    as $$
  select p_status <> 'cancelled'
     and not exists (
       select 1 from public.tickets
        where id = p_ticket_id and legacy_source is not null)
     and not exists (
       select 1 from public.invoices
        where ticket_id = p_ticket_id
          and doc_type in ('invoice_receipt', 'tax_invoice')
          and status in ('issued', 'cancelled'))
$$;
-- the status of a credited ticket

create or replace function public.tickets_status_follows_credit() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  if new.status is not distinct from old.status
     or new.status in ('paid', 'cancelled') then
    return new;
  end if;

  if exists (
    select 1 from public.invoices
     where ticket_id = new.id
       and doc_type in ('invoice_receipt', 'tax_invoice')
       and status = 'cancelled'
  ) and not exists (
    select 1 from public.invoices
     where ticket_id = new.id
       and doc_type in ('invoice_receipt', 'tax_invoice')
       and status = 'issued'
  ) then
    raise exception 'ticket % was fully credited and stays closed', new.key
      using errcode = '42501';
  end if;
  return new;
end $$;

alter function public.tickets_status_follows_credit() owner to postgres;

comment on function public.tickets_status_follows_credit() is
  'A ticket whose bill was fully credited stays closed: its status may only become paid or cancelled. See 20261206090000_credited_ticket_lock_and_restore.sql.';

drop trigger if exists tickets_status_follows_credit on public.tickets;
create trigger tickets_status_follows_credit
  before update of status on public.tickets
  for each row execute function public.tickets_status_follows_credit();

-- 2. ---------------------------------------------------------------------------

alter table public.tickets
  add column if not exists restored_at timestamptz;

comment on column public.tickets.restored_at is
  'When a paid ticket was put back on the board from the archive. Stamped by tickets_stamp_restored_at; the board ages a paid ticket from the later of this and paid_at. See isArchived() in @garage/shared.';

create or replace function public.tickets_stamp_restored_at() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  if new.restored_at is not distinct from old.restored_at or new.restored_at is null then
    return new;
  end if;
  if old.status <> 'paid' or new.status <> 'paid' then
    raise exception 'ticket % is not in the archive - only a paid ticket can be put back on the board', new.key
      using errcode = '42501';
  end if;
  -- The database's clock, not the client's: it decides when the ticket leaves
  -- the board again.
  new.restored_at := now();
  return new;
end $$;

alter function public.tickets_stamp_restored_at() owner to postgres;

drop trigger if exists tickets_stamp_restored_at on public.tickets;
create trigger tickets_stamp_restored_at
  before update of restored_at on public.tickets
  for each row execute function public.tickets_stamp_restored_at();
