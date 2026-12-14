/* Appraisers, and the link that a body shop sends to an appraiser.

   A body shop works with a few appraisers (שמאים). The worker photographs the
   damage, and the appraiser gets one message with a link. The link opens a
   page that shows the car and the damage photos, and nothing else.

   1. appraisers: the list of appraisers of a business
   2. tickets.appraiser_id: the appraiser of a body-shop ticket
   3. appraiser_shares: one row for each link that was sent
   4. ticket_car_details(): the car of a ticket, as the appraiser sees it
   5. create_appraiser_share(): the one way to make a link
   6. revoke_appraiser_share(): a member of the business ends a link
   7. appraiser_share_view(): what the public page shows for a code

   Depends on 20261213090000 (tickets.kind) and 20261213100000 (ticket_photos.stage). */

/* -------------------------------------------------------------- 1. appraisers

   A row is never deleted by the app. An appraiser that the business stops
   using is switched off, so the old tickets still show the name. */

create table if not exists public.appraisers (
    id                uuid default gen_random_uuid() primary key,
    garage_id         uuid not null default public.current_garage_id() references public.garages(id),
    name              text not null,
    phone             text not null,
    email             text,
    insurance_company text,
    notes             text,
    is_active         boolean not null default true,
    created_at        timestamptz not null default now(),
    constraint appraisers_name_present
      check (btrim(name) <> ''),
    /* The link goes to this phone by WhatsApp, thus the phone must have digits. */
    constraint appraisers_phone_present
      check (public.phone_key(phone) is not null),
    constraint appraisers_email_format
      check (email is null or email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$')
);

/* One phone is one appraiser in a business. The key is the digits of the
   phone, as the customer rule compares them. */
create unique index if not exists appraisers_garage_phone_key
  on public.appraisers (garage_id, public.phone_key(phone));

comment on table public.appraisers is
  'The appraisers (שמאים) that a body shop works with. A row is switched off, never deleted. See 20261213110000_appraisers.sql.';
comment on column public.appraisers.is_active is
  'False hides the appraiser from the picker on a ticket. Old tickets and old links still show the name.';

alter table public.appraisers owner to postgres;
alter table public.appraisers enable row level security;

drop policy if exists tenant_isolation on public.appraisers;
create policy tenant_isolation on public.appraisers to authenticated
  using (garage_id = (select public.current_garage_id()))
  with check (garage_id = (select public.current_garage_id()));

/* There is no grant of DELETE. A ticket or a link can point at the row. */
revoke all on table public.appraisers from anon, authenticated;
grant select, insert, update on table public.appraisers to authenticated;
grant all on table public.appraisers to service_role;

/* ---------------------------------------------------- 2. tickets.appraiser_id

   The appraiser that the worker selected on a body-shop ticket. An app build
   from before this migration does not name the column, thus it stays as it is
   when such a build saves the ticket. */

alter table public.tickets
  add column if not exists appraiser_id uuid references public.appraisers(id) on delete set null;

create index if not exists tickets_appraiser_id_idx
  on public.tickets using btree (appraiser_id) where appraiser_id is not null;

comment on column public.tickets.appraiser_id is
  'The appraiser of a body-shop ticket. Null on a mechanics ticket, always. Checked by tickets_guard_appraiser.';

/* The function is a definer, because it must find the appraiser also when the
   caller cannot read the row of another business. */
create or replace function public.tickets_guard_appraiser() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
begin
  if new.appraiser_id is null then
    return new;
  end if;

  if tg_op = 'UPDATE' and new.appraiser_id is not distinct from old.appraiser_id then
    return new;
  end if;

  if new.kind <> 'body_shop' then
    raise exception 'only a body-shop ticket has an appraiser' using errcode = '23514';
  end if;

  if not exists (
    select 1 from public.appraisers where id = new.appraiser_id and garage_id = new.garage_id
  ) then
    raise exception 'the appraiser is not in this garage' using errcode = '23503';
  end if;

  return new;
end $$;

alter function public.tickets_guard_appraiser() owner to postgres;
revoke all on function public.tickets_guard_appraiser() from public, anon, authenticated;

comment on function public.tickets_guard_appraiser() is
  'An appraiser goes only on a body-shop ticket, and only an appraiser of the same business. See 20261213110000_appraisers.sql.';

drop trigger if exists tickets_guard_appraiser on public.tickets;
create trigger tickets_guard_appraiser
  before insert or update of appraiser_id on public.tickets
  for each row execute function public.tickets_guard_appraiser();

/* -------------------------------------------------------- 3. appraiser_shares

   One row is one link that the business sent to an appraiser. The code in the
   link is the whole permission: the appraiser has no account. */

/* The same alphabet and length as new_photo_share_code(): ten characters,
   50 bits, no look-alike letters. */
create or replace function public.new_appraiser_share_code() returns text
    language sql
    set search_path to ''
    as $$
  select string_agg(
           substr('abcdefghijkmnpqrstuvwxyz23456789', (get_byte(bytes, i) % 32) + 1, 1),
           ''
         )
  from (select extensions.gen_random_bytes(10) as bytes) g,
       generate_series(0, 9) as i
$$;

alter function public.new_appraiser_share_code() owner to postgres;

comment on function public.new_appraiser_share_code() is
  'The code of an appraiser link: ten characters, 50 bits, no look-alike letters. appraiser_shares_code_key keeps it unique.';

create table if not exists public.appraiser_shares (
    id           uuid default gen_random_uuid() primary key,
    garage_id    uuid not null references public.garages(id),
    ticket_id    uuid not null references public.tickets(id) on delete cascade,
    appraiser_id uuid not null references public.appraisers(id),
    code         text not null default public.new_appraiser_share_code(),
    channel      text not null,
    /* The phone or the email address that the link went to, as it was at the
       time of the send. The appraiser row can change after that. */
    sent_to      text not null,
    created_by   uuid references auth.users(id) on delete set null,
    created_at   timestamptz not null default now(),
    expires_at   timestamptz not null,
    revoked_at   timestamptz,
    constraint appraiser_shares_code_key unique (code),
    constraint appraiser_shares_channel_check
      check (channel in ('whatsapp', 'email'))
);

/* The ticket page reads the sends of one ticket, newest first. */
create index if not exists appraiser_shares_ticket_idx
  on public.appraiser_shares using btree (ticket_id, created_at desc);

/* The picker reads the newest sends of the business, to show the appraisers
   that were used most recently. The daily email limit counts on it also. */
create index if not exists appraiser_shares_garage_created_idx
  on public.appraiser_shares using btree (garage_id, created_at desc);

create index if not exists appraiser_shares_appraiser_idx
  on public.appraiser_shares using btree (appraiser_id);

comment on table public.appraiser_shares is
  'One row for each link that a body shop sent to an appraiser. Made only by create_appraiser_share(). See 20261213110000_appraisers.sql.';
comment on column public.appraiser_shares.channel is
  'whatsapp or email. The values are ShareChannel in packages/shared/src/appraisers.ts.';
comment on column public.appraiser_shares.expires_at is
  'The link shows the car until this time. Set by create_appraiser_share().';
comment on column public.appraiser_shares.revoked_at is
  'When a member of the business ended the link. Set by revoke_appraiser_share().';

alter table public.appraiser_shares owner to postgres;
alter table public.appraiser_shares enable row level security;

/* Members of the business read their rows. There is no policy for a write:
   the two functions below are the only way in. */
drop policy if exists tenant_read on public.appraiser_shares;
create policy tenant_read on public.appraiser_shares for select to authenticated
  using (garage_id = (select public.current_garage_id()));

revoke all on table public.appraiser_shares from anon, authenticated;
grant select on table public.appraiser_shares to authenticated;
grant all on table public.appraiser_shares to service_role;

/* ------------------------------------------------------ 4. ticket_car_details

   The car of a ticket, as the appraiser sees it. The message, the email and
   the public page all read it here, so the three cannot disagree.

   The car record holds the manufacturer and the model as two values. A ticket
   with no car record holds them as one text, and this text is then the
   manufacturer. */
create or replace function public.ticket_car_details(p_ticket uuid) returns jsonb
    language sql
    stable
    security definer
    set search_path to ''
    as $$
  select jsonb_build_object(
           'plate', nullif(btrim(coalesce(t.plate, '')), ''),
           'manufacturer', coalesce(nullif(btrim(coalesce(c.manufacturer, '')), ''), nullif(btrim(coalesce(t.car, '')), '')),
           'model', case
                      when nullif(btrim(coalesce(c.manufacturer, '')), '') is null then null
                      else nullif(btrim(coalesce(c.model, '')), '')
                    end,
           'year', coalesce(nullif(btrim(coalesce(t.year, '')), ''), nullif(btrim(coalesce(c.year, '')), '')),
           'vehicle_code', coalesce(nullif(btrim(coalesce(t.vehicle_code, '')), ''), nullif(btrim(coalesce(c.vehicle_code, '')), ''))
         )
    from public.tickets t
    left join public.cars c on c.id = t.car_id
   where t.id = p_ticket
$$;

alter function public.ticket_car_details(uuid) owner to postgres;
revoke all on function public.ticket_car_details(uuid) from public, anon, authenticated;
grant execute on function public.ticket_car_details(uuid) to service_role;

comment on function public.ticket_car_details(uuid) is
  'Plate, manufacturer, model, year and vehicle code of a ticket, for the appraiser. No customer details. See 20261213110000_appraisers.sql.';

/* ------------------------------------------------- 5. create_appraiser_share

   The one way to make a link, for WhatsApp and for email. Thus the checks are
   the same for the two channels.

   The life of a link is the constant c_life. It is the only place that holds
   this number: the apps read expires_at from the row. */
create or replace function public.create_appraiser_share(p_ticket_key text, p_appraiser uuid, p_channel text)
returns jsonb
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  c_life constant interval := interval '14 days';
  v_garage uuid := public.current_garage_id();
  v_ticket public.tickets;
  v_appraiser public.appraisers;
  v_photos integer;
  v_sent_to text;
  v_share public.appraiser_shares;
begin
  if v_garage is null then
    raise exception 'the caller is not a member of a garage' using errcode = '42501';
  end if;

  if p_channel is null or p_channel not in ('whatsapp', 'email') then
    raise exception 'unknown channel %', p_channel using errcode = '22023';
  end if;

  select * into v_ticket from public.tickets where garage_id = v_garage and key = p_ticket_key;
  if not found then
    raise exception 'ticket % is not in this garage', p_ticket_key using errcode = '42501';
  end if;

  if v_ticket.kind <> 'body_shop' then
    raise exception 'only a body-shop ticket goes to an appraiser' using errcode = '23514';
  end if;

  if v_ticket.status = 'cancelled' then
    raise exception 'ticket % is cancelled', p_ticket_key using errcode = '42501';
  end if;

  select * into v_appraiser from public.appraisers where garage_id = v_garage and id = p_appraiser;
  if not found then
    raise exception 'the appraiser is not in this garage' using errcode = '42501';
  end if;

  if not v_appraiser.is_active then
    raise exception 'the appraiser is not active' using errcode = '23514';
  end if;

  select count(*) into v_photos
    from public.ticket_photos
   where ticket_id = v_ticket.id and stage = 'damage';
  if v_photos = 0 then
    raise exception 'the ticket has no damage photos' using errcode = '23514';
  end if;

  if p_channel = 'email' then
    v_sent_to := nullif(btrim(coalesce(v_appraiser.email, '')), '');
    if v_sent_to is null then
      raise exception 'the appraiser has no email' using errcode = '23514';
    end if;
  else
    v_sent_to := v_appraiser.phone;
  end if;

  insert into public.appraiser_shares (garage_id, ticket_id, appraiser_id, channel, sent_to, created_by, expires_at)
  values (v_garage, v_ticket.id, v_appraiser.id, p_channel, v_sent_to, auth.uid(), now() + c_life)
  returning * into v_share;

  return jsonb_build_object(
    'id', v_share.id,
    'code', v_share.code,
    'channel', v_share.channel,
    'sent_to', v_share.sent_to,
    'created_at', v_share.created_at,
    'expires_at', v_share.expires_at,
    'ticket_key', v_ticket.key,
    'garage_name', (select g.name from public.garages g where g.id = v_garage),
    'appraiser_name', v_appraiser.name,
    'damage_photos', v_photos,
    'car', public.ticket_car_details(v_ticket.id)
  );
end $$;

alter function public.create_appraiser_share(text, uuid, text) owner to postgres;
revoke all on function public.create_appraiser_share(text, uuid, text) from public, anon;
grant execute on function public.create_appraiser_share(text, uuid, text) to authenticated, service_role;

comment on function public.create_appraiser_share(text, uuid, text) is
  'Makes the link that goes to an appraiser. Refuses a mechanics ticket, a cancelled ticket, an appraiser of another business, an appraiser that is not active, and a ticket with no damage photos. The link lives 14 days. See 20261213110000_appraisers.sql.';

/* ------------------------------------------------- 6. revoke_appraiser_share

   A link that is revoked stays revoked. The first time is the time that the
   row keeps. */
create or replace function public.revoke_appraiser_share(p_share uuid) returns timestamptz
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  v_garage uuid := public.current_garage_id();
  v_revoked_at timestamptz;
begin
  if v_garage is null then
    raise exception 'the caller is not a member of a garage' using errcode = '42501';
  end if;

  update public.appraiser_shares
     set revoked_at = coalesce(revoked_at, now())
   where id = p_share and garage_id = v_garage
  returning revoked_at into v_revoked_at;

  if not found then
    raise exception 'the link is not in this garage' using errcode = '42501';
  end if;

  return v_revoked_at;
end $$;

alter function public.revoke_appraiser_share(uuid) owner to postgres;
revoke all on function public.revoke_appraiser_share(uuid) from public, anon;
grant execute on function public.revoke_appraiser_share(uuid) to authenticated, service_role;

comment on function public.revoke_appraiser_share(uuid) is
  'A member of the business ends an appraiser link. The public page then shows that the link is not valid. See 20261213110000_appraisers.sql.';

/* --------------------------------------------------- 7. appraiser_share_view

   What the public page shows for a code. Only the `appraiser` edge function
   calls it, with the service role, for a visitor who has no account.

   - An unknown code gives null.
   - A link that is expired or revoked gives its state, and the name and the
     phone of the business. It gives no car and no photos.
   - A valid link gives the car and the paths of the damage photos also.

   The answer never holds the customer, the works, the prices, the notes or
   the photos of the repair. The function builds each field by name, so a new
   column on tickets cannot reach the page by accident. */
create or replace function public.appraiser_share_view(p_code text) returns jsonb
    language plpgsql
    stable
    security definer
    set search_path to ''
    as $$
declare
  v_share public.appraiser_shares;
  v_state text;
  v_answer jsonb;
begin
  select * into v_share from public.appraiser_shares where code = p_code;
  if not found then
    return null;
  end if;

  if v_share.revoked_at is not null then
    v_state := 'revoked';
  elsif v_share.expires_at <= now() then
    v_state := 'expired';
  else
    v_state := 'valid';
  end if;

  select jsonb_build_object(
           'state', v_state,
           'garage', jsonb_build_object('name', g.name, 'phone', nullif(btrim(coalesce(g.phone, '')), ''))
         )
    into v_answer
    from public.garages g
   where g.id = v_share.garage_id;

  if v_state <> 'valid' then
    return v_answer;
  end if;

  return v_answer || jsonb_build_object(
    'ticket_key', (select t.key from public.tickets t where t.id = v_share.ticket_id),
    'car', public.ticket_car_details(v_share.ticket_id),
    'expires_at', v_share.expires_at,
    'photos', coalesce((
      select jsonb_agg(jsonb_build_object('path', p.path, 'created_at', p.created_at) order by p.created_at, p.id)
        from public.ticket_photos p
       where p.ticket_id = v_share.ticket_id and p.stage = 'damage'
    ), '[]'::jsonb)
  );
end $$;

alter function public.appraiser_share_view(text) owner to postgres;
revoke all on function public.appraiser_share_view(text) from public, anon, authenticated;
grant execute on function public.appraiser_share_view(text) to service_role;

comment on function public.appraiser_share_view(text) is
  'The data of the public appraiser page for one code: the business, the car and the damage photos. No customer details. Service role only. See 20261213110000_appraisers.sql.';
