/* Modules on the business, and a kind on each ticket.

   Garagiox serves mechanics garages and body shops. One business can have the
   mechanics module, the body-shop module, or both. The modules decide which
   kinds of ticket the business can open. The kind of a ticket decides how that
   ticket behaves.

   All current garages are mechanics only, and all current tickets are
   mechanics tickets. Nothing changes for them.

   1. garages.has_mechanics and garages.has_body_shop
   2. my_garages() returns the two flags
   3. tickets.kind, and a lock that keeps it as it was created
   4. new_ticket_kind(): the kind of a new ticket, checked against the modules
   5. create_ticket() writes the kind

   Depends on 20261111120000 (create_ticket is recreated from it). */

/* ---------------------------------------------------------------- 1. modules

   Only the admin tool changes these columns. A signed-in user has SELECT on
   garages and no UPDATE, thus the app cannot change them. */

alter table public.garages
  add column if not exists has_mechanics boolean not null default true,
  add column if not exists has_body_shop boolean not null default false;

alter table public.garages
  drop constraint if exists garages_has_a_module;
alter table public.garages
  add constraint garages_has_a_module check (has_mechanics or has_body_shop);

comment on column public.garages.has_mechanics is
  'The business has the mechanics module. It can open mechanics tickets.';
comment on column public.garages.has_body_shop is
  'The business has the body-shop module. It can open body-shop tickets.';

/* -------------------------------------------------------------- 2. my_garages

   The function gets two more OUT columns. CREATE OR REPLACE cannot change the
   return type of a function, thus the function is dropped and created again.
   The rest is the same as in 20260818140000. */

drop function if exists public.my_garages();

create function public.my_garages()
returns table (
  garage_id     uuid,
  garage_name   text,
  role          text,
  print_name    text,
  motto         text,
  services      text,
  address       text,
  phone         text,
  fax           text,
  license_no    text,
  tax_id        text,
  has_mechanics boolean,
  has_body_shop boolean
)
language sql
stable
security definer
set search_path to ''
as $$
  select g.id, g.name, m.role,
         g.print_name, g.motto, g.services, g.address, g.phone, g.fax,
         g.license_no, g.tax_id,
         g.has_mechanics, g.has_body_shop
  from public.garages g
  join public.garage_members m on m.garage_id = g.id
  left join public.garage_workers w
    on w.user_id = m.user_id and w.garage_id = m.garage_id
  where m.user_id = (select auth.uid())
    and coalesce(w.active, true)
  order by g.name
$$;

alter function public.my_garages() owner to postgres;

comment on function public.my_garages() is
  'Garages the current user belongs to, with their role, their printed letterhead and their modules. Empty for anon and for a user with no membership — the login gate must treat both as "cannot proceed". See docs/PRODUCTION.md §5 Phase 2b.';

revoke all on function public.my_garages() from public;
grant execute on function public.my_garages() to authenticated;

/* ------------------------------------------------------------ 3. tickets.kind

   The value is equal to the TicketKind enum in packages/shared. */

alter table public.tickets
  add column if not exists kind text not null default 'mechanics';

alter table public.tickets
  drop constraint if exists tickets_kind_check;
alter table public.tickets
  add constraint tickets_kind_check check (kind in ('mechanics', 'body_shop'));

comment on column public.tickets.kind is
  'mechanics or body_shop. Set when the ticket is created, and never changed after that. Not the same as tickets.type (job, diag, part, quote, test).';

/* The kind decides the form, the photo limit and the appraiser link of a
   ticket. A ticket that changes its kind would keep data of the other kind.
   Thus nobody can change it, also not the service role. */
create or replace function public.tickets_lock_kind() returns trigger
    language plpgsql
    set search_path to ''
    as $$
begin
  if new.kind is distinct from old.kind then
    raise exception 'the kind of ticket % cannot change', old.key
      using errcode = '42501';
  end if;
  return new;
end $$;

alter function public.tickets_lock_kind() owner to postgres;

comment on function public.tickets_lock_kind() is
  'The kind of a ticket is set at create time and stays. See 20261213090000_garage_modules_ticket_kind.sql.';

drop trigger if exists tickets_lock_kind on public.tickets;
create trigger tickets_lock_kind
  before update of kind on public.tickets
  for each row execute function public.tickets_lock_kind();

/* ---------------------------------------------------------- 4. new_ticket_kind

   The kind of a new ticket. The app sends the kind that the person selected.
   An app build from before this migration sends no kind. For such a ticket:
   a business with one module gets the kind of that module, and a business
   with both modules gets mechanics, because the old form is the mechanics
   form. */
create or replace function public.new_ticket_kind(p_garage uuid, p_kind text) returns text
    language plpgsql
    stable
    security definer
    set search_path to ''
    as $$
declare
  modules record;
  wanted  text := nullif(btrim(coalesce(p_kind, '')), '');
begin
  select has_mechanics, has_body_shop into modules
    from public.garages where id = p_garage;

  if wanted is null then
    if modules.has_body_shop and not modules.has_mechanics then
      return 'body_shop';
    end if;
    return 'mechanics';
  end if;

  if wanted not in ('mechanics', 'body_shop') then
    raise exception 'unknown ticket kind: %', wanted using errcode = '22023';
  end if;

  if (wanted = 'mechanics' and not modules.has_mechanics)
     or (wanted = 'body_shop' and not modules.has_body_shop) then
    raise exception 'the business does not have the % module', wanted
      using errcode = '42501', hint = 'ticket_kind_module_off';
  end if;

  return wanted;
end $$;

alter function public.new_ticket_kind(uuid, text) owner to postgres;

comment on function public.new_ticket_kind(uuid, text) is
  'The kind of a new ticket, checked against the modules of the business. Called by create_ticket only.';

revoke all on function public.new_ticket_kind(uuid, text) from public, anon, authenticated;

/* ------------------------------------------------------------ 5. create_ticket

   Recreated from 20261111120000. Three places change: the kind is read and
   checked before a number is taken, and the insert writes it. */

CREATE OR REPLACE FUNCTION "public"."create_ticket"("t" "jsonb", "works" "jsonb" DEFAULT '[]'::"jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  g           uuid := public.current_garage_id();
  next_key    integer;
  next_job    integer;
  new_key     text;
  new_job     text;
  cust_id     uuid;
  picked_id   uuid;
  cust_name   text := nullif(btrim(t->>'customer_name'), '');
  v_id_number text := nullif(t->>'id_number', '');
  v_phone     text := nullif(t->>'phone', '');
  v_plate     text := nullif(t->>'plate', '');
  v_kind      text;
  new_ticket  public.tickets;
  w           jsonb;
  wid         uuid;
  p           jsonb;
begin
  if g is null then
    raise exception 'no garage for the current session' using errcode = '42501';
  end if;

  /* The kind is checked before a number is taken.
     Thus a refused ticket does not use a number. */
  v_kind := public.new_ticket_kind(g, t->>'kind');

  -- A picked customer beats any derivation: the advisor looked at the record
  -- and said "this one". Only ours, and only if it still exists.
  begin
    picked_id := nullif(t->>'customer_id', '')::uuid;
  exception when invalid_text_representation then
    picked_id := null;   -- garbage in the field is ignored, not fatal
  end;

  if picked_id is not null then
    select id into cust_id from public.customers
      where id = picked_id and garage_id = g;
  end if;

  -- Checked before a number is taken, so a refused ticket does not burn one.
  if cust_id is null and cust_name is null then
    raise exception 'a ticket must belong to a customer — the customer name is required'
      using errcode = '23502';
  end if;

  insert into public.garage_counters (garage_id, last_ticket, last_job)
  values (g, 1, 1)
  on conflict (garage_id) do update
    set last_ticket = public.garage_counters.last_ticket + 1,
        last_job    = public.garage_counters.last_job + 1
  returning last_ticket, last_job into next_key, next_job;

  new_key := 'GAR-' || next_key;
  new_job := 'W-' || next_job;

  -- ת״ז next, and it is the only derivation left. It identifies because the
  -- database will not let two customers hold one: a match is that person, and
  -- not somebody who happens to answer the same telephone.
  --
  -- The phone is not consulted: one number legitimately belongs to several
  -- customers — a household shares a line, a company answers for eleven vans.
  -- The intake forms name the holder and offer to attach the ticket to them;
  -- taking the offer sends customer_id, which is handled above.
  if cust_id is null and v_id_number is not null then
    select id into cust_id from public.customers
      where garage_id = g and id_number = v_id_number
      limit 1;
  end if;

  -- Then the name and the phone together. Either alone is shared by several
  -- customers; both together are one customer (20261105090000), and the
  -- trigger there refuses a second record for them. So a ticket typed with a
  -- name and a number already on file belongs to that record — opening a new
  -- one would only be refused and take the ticket down with it.
  if cust_id is null and cust_name is not null and v_phone is not null then
    select id into cust_id from public.customers
      where garage_id = g
        and public.customer_name_key(name) = public.customer_name_key(cust_name)
        and public.phone_key(phone) = public.phone_key(v_phone)
      order by created_at
      limit 1;
  end if;

  if cust_id is null then
    insert into public.customers (name, phone, email, address, id_number, kind)
    values (
      cust_name, v_phone,
      nullif(t->>'email', ''), nullif(t->>'address', ''), v_id_number,
      case when (t->'flags') ? 'business' then 'business' else 'private' end
    )
    returning id into cust_id;
  elsif v_id_number is not null then
    -- Fill a ת״ז we lacked; never overwrite one already on file, and never one
    -- another customer here already holds — the partial unique index would
    -- raise and take the whole ticket down with it.
    update public.customers set id_number = v_id_number
      where id = cust_id
        and public.customers.id_number is null
        and not exists (
          select 1 from public.customers other
           where other.garage_id = g and other.id_number = v_id_number
        );
  end if;

  -- Same for the phone: a picked (or ת״ז-matched) customer with no number on
  -- file gets this ticket's.
  if v_phone is not null then
    update public.customers set phone = v_phone
      where id = cust_id and public.customers.phone is null;
  end if;

  insert into public.tickets (
    key, job, status, type, epic, priority, points, assignee, title, plate, car,
    customer_id, customer_name, phone, email, address, km, year, amount, done,
    subtasks, flags, due, blocked, notes, paid, pay_method, doc, reference,
    id_number, vehicle_code, kind
  )
  values (
    new_key, new_job,
    coalesce(t->>'status','todo'), coalesce(t->>'type','job'),
    coalesce(t->>'epic','service'), coalesce(t->>'priority','med'),
    coalesce((t->>'points')::int, 3), nullif(t->>'assignee',''),
    coalesce(t->>'title',''), v_plate, nullif(t->>'car',''),
    cust_id, coalesce(cust_name, (select name from public.customers where id = cust_id)),
    v_phone, nullif(t->>'email',''),
    nullif(t->>'address',''), nullif(t->>'km',''), nullif(t->>'year',''),
    coalesce((t->>'amount')::numeric, 0), coalesce((t->>'done')::int, 0),
    coalesce((select array_agg(value::text) from jsonb_array_elements_text(t->'subtasks')), '{}'),
    coalesce((select array_agg(value::text) from jsonb_array_elements_text(t->'flags')), '{}'),
    nullif(t->>'due',''), nullif(t->>'blocked',''), nullif(t->>'notes',''),
    coalesce((t->>'paid')::boolean, false), nullif(t->>'pay_method',''),
    nullif(t->>'doc',''), nullif(t->>'reference',''),
    v_id_number, nullif(t->>'vehicle_code',''), v_kind
  )
  returning * into new_ticket;

  -- Promote the vehicle onto the customer so the next ticket auto-fills it.
  -- Only with a real plate: a walk-in with no car sends plate '-' (App.tsx) and
  -- must not create a phantom vehicle. On a return visit the same (customer,
  -- plate) updates in place. coalesce keeps what we already knew when a later
  -- ticket leaves a field blank, so a sparse ticket never erases a fuller
  -- record; a supplied value (a fresh km reading) wins.
  --
  -- The key is (customer_id, plate), not the plate alone: one car legitimately
  -- belongs to two customers — a couple sharing it, a car sold on — and each
  -- owner gets their own row.
  if v_plate is not null and v_plate <> '-' then
    insert into public.vehicles (
      customer_id, plate, manufacturer, model, year, km, vehicle_code
    )
    values (
      cust_id, v_plate,
      nullif(t->>'manufacturer',''), nullif(t->>'model',''),
      nullif(t->>'year',''), nullif(t->>'km',''), nullif(t->>'vehicle_code','')
    )
    on conflict (customer_id, plate) do update set
      manufacturer = coalesce(excluded.manufacturer, public.vehicles.manufacturer),
      model        = coalesce(excluded.model,        public.vehicles.model),
      year         = coalesce(excluded.year,         public.vehicles.year),
      km           = coalesce(excluded.km,           public.vehicles.km),
      vehicle_code = coalesce(excluded.vehicle_code, public.vehicles.vehicle_code);
  end if;

  for w in select * from jsonb_array_elements(works)
  loop
    insert into public.works (ticket_id, uid, code, name, labor, labor_discount, labor_vat_discount, custom, position, notes)
    values (
      new_ticket.id,
      coalesce(w->>'uid', gen_random_uuid()::text),
      nullif(w->>'code',''), coalesce(w->>'name',''),
      coalesce((w->>'labor')::numeric, 0),
      coalesce((w->>'labor_discount')::numeric, 0),
      coalesce((w->>'labor_vat_discount')::boolean, false),
      coalesce((w->>'custom')::boolean, false),
      coalesce((w->>'position')::int, 0),
      nullif(w->>'notes','')
    )
    returning id into wid;

    for p in select * from jsonb_array_elements(coalesce(w->'items', '[]'::jsonb))
    loop
      insert into public.work_items (work_id, sku, name, qty, price, discount, vat_discount, position)
      values (
        wid, nullif(p->>'sku',''), coalesce(p->>'name',''),
        coalesce((p->>'qty')::numeric, 1), coalesce((p->>'price')::numeric, 0),
        coalesce((p->>'discount')::numeric, 0),
        coalesce((p->>'vat_discount')::boolean, false),
        coalesce((p->>'position')::int, 0)
      );
    end loop;
  end loop;

  return jsonb_build_object('id', new_ticket.id, 'key', new_key, 'job', new_job);
end $$;
