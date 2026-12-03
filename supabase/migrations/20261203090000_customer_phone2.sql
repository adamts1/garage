-- A second phone for a customer (2026-12-03): "טלפון נוסף", optional.
--
-- It lives on the customer and, like the first phone, a copy rides on each
-- ticket so the work order (screen and print, both apps) reads it from the
-- ticket alone:
--
--   customers.phone2   the record.
--   tickets.phone2     copied from the customer when the ticket is opened, and
--                      kept in step while the ticket is open — the same rule
--                      customers_propagate_to_tickets applies to phone.
--
-- It is NOT a document field: invoices never print it, so it is left out of
-- tickets_customer_follows_invoice and stays editable on a billed ticket's
-- customer. It is not part of the name+phone identity rule either; that rule
-- is about the first phone.
--
-- The customers search matches it by its digits, like the first phone.

alter table public.customers add column if not exists phone2 text;
alter table public.tickets   add column if not exists phone2 text;

create index if not exists customers_phone2_trgm
  on public.customers using gin (public.phone_key(phone2) extensions.gin_trgm_ops);

-- ---------------------------------------------------------------------------
-- 1. search: the second phone answers like the first

create or replace function public.search_customers(q text default '')
returns setof public.customers
language sql stable
security invoker
set search_path = ''
as $$
  with k as (
    select btrim(coalesce(q, '')) as t,
           '%' || lower(public.like_escape(btrim(coalesce(q, '')))) || '%' as l,
           public.phone_key(q) as d,
           public.plate_key(q) as p
  ),
  hit as (
    select c.id from public.customers c, k where k.t <> '' and lower(c.name) like k.l
    union
    select c.id from public.customers c, k where k.t <> '' and lower(c.email) like k.l
    union
    select c.id from public.customers c, k where k.t <> '' and lower(c.city) like k.l
    union
    select c.id from public.customers c, k where k.t <> '' and c.id_number like k.l
    union
    select c.id from public.customers c, k
     where length(k.d) >= 3 and public.phone_key(c.phone) like '%' || k.d || '%'
    union
    select c.id from public.customers c, k
     where length(k.d) >= 3 and public.phone_key(c.phone2) like '%' || k.d || '%'
    union
    select v.customer_id from public.cars car join public.vehicles v on v.car_id = car.id, k
     where length(k.p) >= 3 and car.plate_key like '%' || k.p || '%'
  )
  select c.*
    from public.customers c, k
   where k.t = '' or c.id in (select id from hit)
   order by
     (k.t <> '' and (public.phone_key(c.phone) = k.d or public.phone_key(c.phone2) = k.d
                     or c.id_number = k.t or lower(c.name) = lower(k.t))) desc,
     (k.t <> '' and lower(c.name) like lower(public.like_escape(k.t)) || '%') desc,
     case when k.t = '' then c.created_at end desc,
     c.name, c.id
$$;

comment on function public.search_customers(text) is
  'The garage''s customers matching q — name, email, ת״ז, city, phone or second phone digits (3+), or a car''s plate (3+). Empty q lists all, newest first. RLS-scoped (invoker). See 20261110120000_search_customers_and_cars.sql, 20261203090000_customer_phone2.sql.';

-- ---------------------------------------------------------------------------
-- 2. a customer's details reach their open tickets — now with phone2.
--    Same as 20261104090000 §5 otherwise.

create or replace function public.customers_propagate_to_tickets() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
declare
  addr_changed boolean := (new.address, new.city) is distinct from (old.address, old.city);
begin
  if (new.name, new.phone, new.phone2, new.email) is not distinct from (old.name, old.phone, old.phone2, old.email)
     and not addr_changed then
    return null;
  end if;

  update public.tickets t
     set customer_name = case when new.name   is distinct from old.name   then new.name   else t.customer_name end,
         phone         = case when new.phone  is distinct from old.phone  then new.phone  else t.phone end,
         phone2        = case when new.phone2 is distinct from old.phone2 then new.phone2 else t.phone2 end,
         email         = case when new.email  is distinct from old.email  then new.email  else t.email end,
         address       = case when addr_changed
                              then nullif(concat_ws(', ', nullif(btrim(new.address), ''), nullif(btrim(new.city), '')), '')
                              else t.address end
   where t.customer_id = new.id
     and public.ticket_is_open(t.id, t.status);
  return null;
end $$;

alter function public.customers_propagate_to_tickets() owner to postgres;

drop trigger if exists customers_propagate_to_tickets on public.customers;
create trigger customers_propagate_to_tickets
  after update of name, phone, phone2, email, address, city on public.customers
  for each row execute function public.customers_propagate_to_tickets();

-- ---------------------------------------------------------------------------
-- 3. a new ticket takes the customer's second phone.
--    create_ticket does not know the column; rather than redefine it, the copy
--    is made here, after it has resolved the customer. A phone2 the insert
--    names itself is kept.

create or replace function public.tickets_take_customer_phone2() returns trigger
    language plpgsql security definer
    set search_path to ''
    as $$
begin
  if new.phone2 is null and new.customer_id is not null then
    select nullif(btrim(c.phone2), '') into new.phone2
      from public.customers c
     where c.id = new.customer_id and c.garage_id = new.garage_id;
  end if;
  return new;
end $$;

alter function public.tickets_take_customer_phone2() owner to postgres;

comment on function public.tickets_take_customer_phone2() is
  'Copies the customer''s second phone onto a new ticket that does not name one. See 20261203090000_customer_phone2.sql.';

drop trigger if exists tickets_take_customer_phone2 on public.tickets;
create trigger tickets_take_customer_phone2
  before insert on public.tickets
  for each row execute function public.tickets_take_customer_phone2();
