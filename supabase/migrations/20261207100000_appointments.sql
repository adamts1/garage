-- The appointment diary of a garage.
--
-- WHY
--   A garage had no place to write who comes and when. The staff kept a paper
--   diary next to the system. This table is that diary.
--
-- HOW
--   1. One row is one appointment: a start time, a duration, a customer, a car.
--   2. The customer and the car can be records that the garage has already.
--      They can also be only a name, a phone and a plate. Thus the row keeps
--      its own copy of these three values, and the two links can be null.
--   3. An appointment is never deleted. It is cancelled, as a ticket is.
--   4. When the customer arrives, the staff open a ticket from the appointment.
--      ticket_id keeps the link between the two.
--
-- NOT HERE
--   The opening hours of a garage, its bays, a booking page for the customer
--   and automatic reminders are not part of this migration. Each of them adds
--   its own column when it comes.

-- ------------------------------------------------------------------ the table

create table if not exists public.appointments (
    id               uuid default gen_random_uuid() primary key,
    garage_id        uuid not null default public.current_garage_id() references public.garages(id),
    /* The instant at which the appointment starts. The apps show it in the
       time of Israel. */
    starts_at        timestamptz not null,
    duration_minutes integer not null default 60,
    customer_id      uuid references public.customers(id) on delete set null,
    car_id           uuid references public.cars(id) on delete set null,
    /* The copy of the name, the phone and the plate. A customer who is not on
       file yet has only these. */
    customer_name    text not null,
    customer_phone   text,
    plate            text,
    description      text,
    notes            text,
    worker_id        uuid references public.garage_workers(id) on delete set null,
    status           text not null default 'scheduled',
    /* The colour of the appointment in the diary, as #rrggbb. Null shows the
       default colour of the apps. */
    color            text,
    ticket_id        uuid references public.tickets(id),
    created_by       uuid default auth.uid() references auth.users(id) on delete set null,
    created_at       timestamptz not null default now(),
    cancelled_at     timestamptz,
    cancelled_by     uuid,
    cancel_reason    text,
    constraint appointments_status_check
      check (status in ('scheduled', 'arrived', 'no_show', 'cancelled')),
    constraint appointments_duration_check
      check (duration_minutes between 5 and 1440),
    constraint appointments_name_present
      check (btrim(customer_name) <> ''),
    constraint appointments_color_format
      check (color is null or color ~ '^#[0-9a-f]{6}$'),
    /* A cancellation always has its time. The reason is optional. */
    constraint appointments_cancellation_complete
      check ((status = 'cancelled') = (cancelled_at is not null))
);

/* The diary reads one garage in the order of time. The index has the same
   columns as that ORDER BY, and it ends on the unique column. */
create index if not exists appointments_garage_starts_idx
  on public.appointments using btree (garage_id, starts_at, id);

comment on table public.appointments is
  'The appointment diary of a garage. A row is never deleted, it is cancelled. See 20261207100000_appointments.sql.';
comment on column public.appointments.status is
  'scheduled (נקבע), arrived (הגיע), no_show (לא הגיע), cancelled (בוטל). The values are AppointmentStatus in packages/shared/src/appointments.ts.';
comment on column public.appointments.color is
  'The colour of the appointment in the diary, as #rrggbb. The apps offer APPOINTMENT_COLORS from packages/shared/src/appointments.ts. Null is the default colour.';
comment on column public.appointments.customer_name is
  'A copy. The appointment can be for a person who is not a customer record yet.';
comment on column public.appointments.ticket_id is
  'The ticket that the staff opened from this appointment. Null until then.';
comment on column public.appointments.cancelled_at is
  'When the appointment was cancelled. Stamped by appointments_guard_lifecycle, never by a client.';
comment on column public.appointments.cancelled_by is
  'auth.users id of the person who cancelled it. Stamped by appointments_guard_lifecycle. Null for a service-role write.';
comment on column public.appointments.cancel_reason is
  'Why it was cancelled. Optional.';

-- -------------------------------------------------------------- the lifecycle

/* The rules of one row.

   1. A row is never deleted.
   2. A new row is never cancelled.
   3. A cancelled row does not change. The three links are the exception,
      because the delete of a customer, a car or a worker sets its link to null.
   4. The trigger stamps the cancellation. A client cannot set its time.
   5. Each link points into the same garage as the row.

   The function is a definer, because rule 5 must read the linked rows also
   when the caller cannot read them. */
create or replace function public.appointments_guard_lifecycle() returns trigger
    language plpgsql
    security definer
    set search_path to ''
    as $$
declare
  v_links text[] := array['customer_id', 'car_id', 'worker_id'];
begin
  if tg_op = 'DELETE' then
    raise exception 'appointments cannot be deleted - cancel the appointment instead'
      using errcode = '42501';
  end if;

  if tg_op = 'INSERT' then
    if new.status = 'cancelled' then
      raise exception 'an appointment cannot be created cancelled' using errcode = '23514';
    end if;
    new.cancelled_at := null;
    new.cancelled_by := null;
    new.cancel_reason := null;
  elsif old.status = 'cancelled' then
    if (to_jsonb(new) - v_links) is distinct from (to_jsonb(old) - v_links) then
      raise exception 'appointment % is cancelled and cannot be changed', old.id
        using errcode = '42501';
    end if;
    return new;
  elsif new.status = 'cancelled' then
    new.cancel_reason := nullif(btrim(new.cancel_reason), '');
    new.cancelled_at := now();
    new.cancelled_by := auth.uid();
  else
    new.cancelled_at := null;
    new.cancelled_by := null;
    new.cancel_reason := null;
  end if;

  if new.customer_id is not null and not exists (
    select 1 from public.customers where id = new.customer_id and garage_id = new.garage_id
  ) then
    raise exception 'the customer is not in this garage' using errcode = '23503';
  end if;

  if new.car_id is not null and not exists (
    select 1 from public.cars where id = new.car_id and garage_id = new.garage_id
  ) then
    raise exception 'the car is not in this garage' using errcode = '23503';
  end if;

  if new.worker_id is not null and not exists (
    select 1 from public.garage_workers where id = new.worker_id and garage_id = new.garage_id
  ) then
    raise exception 'the worker is not in this garage' using errcode = '23503';
  end if;

  if new.ticket_id is not null and not exists (
    select 1 from public.tickets where id = new.ticket_id and garage_id = new.garage_id
  ) then
    raise exception 'the ticket is not in this garage' using errcode = '23503';
  end if;

  return new;
end $$;

alter function public.appointments_guard_lifecycle() owner to postgres;
revoke all on function public.appointments_guard_lifecycle() from public, anon, authenticated;

comment on function public.appointments_guard_lifecycle() is
  'Appointments are never deleted. A cancelled one does not change. The cancellation is stamped here, and each link stays in the garage of the row. See 20261207100000_appointments.sql.';

drop trigger if exists appointments_guard_lifecycle on public.appointments;
create trigger appointments_guard_lifecycle
  before insert or update or delete on public.appointments
  for each row execute function public.appointments_guard_lifecycle();

-- ----------------------------------------------------------- who can do what

alter table public.appointments replica identity full;
alter table public.appointments owner to postgres;
alter table public.appointments enable row level security;

drop policy if exists tenant_isolation on public.appointments;
create policy tenant_isolation on public.appointments to authenticated
  using (garage_id = (select public.current_garage_id()))
  with check (garage_id = (select public.current_garage_id()));

/* A grant and a policy are two different locks, and the table needs both.
   There is no grant of DELETE: a client cannot ask for one at all, and the
   trigger refuses the roles that can. */
revoke all on table public.appointments from anon, authenticated;
grant select, insert, update on table public.appointments to authenticated;
grant all on table public.appointments to service_role;

-- ------------------------------------------------------------------ realtime

/* The diary of one device changes when another device saves. */
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'appointments'
  ) then
    alter publication supabase_realtime add table only public.appointments;
  end if;
end $$;
