-- Undo 20261206090000_credited_ticket_lock_and_restore.sql.
--
-- Run by hand, only after the web app is back on a version that does not
-- send restored_at (anything before the PR that added it): ticketToRow sends
-- it once the column exists, and a save would fail without it.
--
-- Puts the five locks back to reading only an 'issued' bill (a fully credited
-- ticket unlocks again), drops the status guard, and drops restored_at with
-- whatever restores it recorded - those only ever kept a ticket on the board
-- for the day, so nothing of record is lost.
--
--   psql "$DB_URL" -f supabase/rollbacks/20261206090000_credited_ticket_lock_and_restore.down.sql

begin;

-- tickets_vehicle_follows_invoice, as in 20261103090000_ticket_vehicle_edit.sql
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
       and status = 'issued'
  ) then
    raise exception 'ticket % has an issued invoice — its vehicle cannot be changed', new.key
      using errcode = '42501';
  end if;
  return new;
end $$;

-- works_follow_ticket_lock, as in 20261103100000_line_discounts.sql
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
       and status = 'issued'
  ) then
    raise exception 'the ticket has an issued invoice and its works cannot be changed'
      using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;

-- tickets_customer_follows_invoice, as in 20261103110000_ticket_customer_edit.sql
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
       and status = 'issued'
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

-- tickets_final_price_guard, as in 20261112090000_ticket_final_price.sql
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
       and status = 'issued'
  ) then
    raise exception 'the ticket has an issued invoice and its final price cannot be changed'
      using errcode = '42501';
  end if;

  return new;
end $$;

-- ticket_is_open, as in 20261110100000_legacy_history_tickets.sql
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
          and status = 'issued')
$$;

drop trigger if exists tickets_status_follows_credit on public.tickets;
drop function if exists public.tickets_status_follows_credit();

drop trigger if exists tickets_stamp_restored_at on public.tickets;
drop function if exists public.tickets_stamp_restored_at();
alter table public.tickets drop column if exists restored_at;

-- So `supabase db push` would apply the migration again, should it be wanted.
delete from supabase_migrations.schema_migrations where version = '20261206090000';

commit;
