-- A photo for each worker.
--
-- WHY
--
-- The board, the sidebar and the lists show each worker as two letters on a
-- colour. A garage with eight people wants faces. The photo is one small
-- square in a private bucket, and a path on the worker row.
--
-- THE RULES
--
--   * Read: every member of the garage. The board of a member shows the
--     faces of the colleagues.
--   * Write and delete: an admin, for each worker of the garage. A member,
--     only for the worker row that is their own account.
--   * The path is fixed: {garage_id}/{worker_id}.webp. One object for each
--     worker. A new photo replaces the old one in place. The row keeps the
--     time of the change, so the apps can ask for a fresh copy.
--
-- garage_workers_write lets only an admin write the table. A member sets the
-- photo through set_worker_avatar(), which writes the two photo columns and
-- nothing else. A policy for the member's own row would let them change the
-- name, the colour and the code, and a changed code breaks the link from the
-- tickets.
--
-- The content type is image/webp when the client can make one, and
-- image/jpeg when it cannot (Safari before 16, and iOS, do not encode WebP).
-- The path says .webp in each case. The storage serves the stored content
-- type, so the image shows either way.

-- ---------------------------------------------------------------- the columns

alter table public.garage_workers
  add column if not exists avatar_path text,
  add column if not exists avatar_updated_at timestamptz;

/* One object for each worker, at a path the policies can check from the row. */
alter table public.garage_workers
  drop constraint if exists garage_workers_avatar_path_check;
alter table public.garage_workers
  add constraint garage_workers_avatar_path_check
  check (avatar_path is null or avatar_path = garage_id::text || '/' || id::text || '.webp');

comment on column public.garage_workers.avatar_path is
  'The object of the photo in the worker-avatars bucket: {garage_id}/{worker_id}.webp. NULL shows the initials. See 20261217100000_worker_avatars.sql.';
comment on column public.garage_workers.avatar_updated_at is
  'When the photo last changed. The apps add it to the image URL, so a replaced photo is not served from a cache.';

-- ---------------------------------------------------------------- who may write

/* Whether the caller may change the photo of this worker: an admin of the
   garage, or the person behind the row. The worker must be in the caller's
   garage in each case. */
create or replace function public.can_write_worker_avatar(p_worker_id uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
    from public.garage_workers w
    where w.id = p_worker_id
      and w.garage_id = public.current_garage_id()
      and (public.is_garage_admin() or w.user_id = (select auth.uid()))
  )
$$;

alter function public.can_write_worker_avatar(uuid) owner to postgres;
revoke all on function public.can_write_worker_avatar(uuid) from public, anon;
grant execute on function public.can_write_worker_avatar(uuid) to authenticated;

comment on function public.can_write_worker_avatar(uuid) is
  'Whether the caller may change the photo of a worker: an admin of the garage, or the person behind the row. The storage policies and set_worker_avatar() use it.';

/* The worker id inside an object name of the form {garage_id}/{worker_id}.webp.
   NULL for any other name. */
create or replace function public.worker_id_of_avatar_object(p_name text)
returns uuid
language sql
immutable
set search_path to ''
as $$
  select case
    when p_name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.webp$'
      then substring(p_name from 38 for 36)::uuid
    else null
  end
$$;

alter function public.worker_id_of_avatar_object(text) owner to postgres;
grant execute on function public.worker_id_of_avatar_object(text) to authenticated, service_role;

-- ---------------------------------------------------------------- the write

/* Sets or clears the photo of one worker. The only write to the photo columns
   that a member can make, and the one the apps use for an admin too, so there
   is one rule in one place. A path is accepted only in the fixed form. */
create or replace function public.set_worker_avatar(p_worker_id uuid, p_path text)
returns void
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_expected text;
begin
  if not public.can_write_worker_avatar(p_worker_id) then
    raise exception 'you may not change the photo of this worker' using errcode = '42501';
  end if;

  select w.garage_id::text || '/' || w.id::text || '.webp' into v_expected
  from public.garage_workers w
  where w.id = p_worker_id;

  if p_path is not null and p_path <> v_expected then
    raise exception 'the photo of a worker lives at %', v_expected using errcode = '22023';
  end if;

  update public.garage_workers
  set avatar_path = p_path,
      avatar_updated_at = case when p_path is null then null else now() end
  where id = p_worker_id;
end;
$$;

alter function public.set_worker_avatar(uuid, text) owner to postgres;
revoke all on function public.set_worker_avatar(uuid, text) from public, anon;
grant execute on function public.set_worker_avatar(uuid, text) to authenticated, service_role;

comment on function public.set_worker_avatar(uuid, text) is
  'Sets or clears the photo path of a worker. Admin for each worker of the garage, member for their own row only. See 20261217100000_worker_avatars.sql.';

-- ---------------------------------------------------------------- the bucket

/* Private and small. The client makes a 256 px square before the upload,
   which is 10 to 40 KB. 512 KB is room for that, not for a camera photo. */
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('worker-avatars', 'worker-avatars', false, 524288, array['image/webp', 'image/jpeg'])
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "worker_avatars_read" on storage.objects;
create policy "worker_avatars_read" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'worker-avatars'
    and name like ((select public.current_garage_id())::text || '/%')
  );

drop policy if exists "worker_avatars_insert" on storage.objects;
create policy "worker_avatars_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'worker-avatars'
    and public.can_write_worker_avatar(public.worker_id_of_avatar_object(name))
  );

/* An upload with upsert replaces the object in place: that is an update. */
drop policy if exists "worker_avatars_update" on storage.objects;
create policy "worker_avatars_update" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'worker-avatars'
    and public.can_write_worker_avatar(public.worker_id_of_avatar_object(name))
  )
  with check (
    bucket_id = 'worker-avatars'
    and public.can_write_worker_avatar(public.worker_id_of_avatar_object(name))
  );

drop policy if exists "worker_avatars_delete" on storage.objects;
create policy "worker_avatars_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'worker-avatars'
    and public.can_write_worker_avatar(public.worker_id_of_avatar_object(name))
  );

-- ---------------------------------------------------------------- the staff view

/* garage_staff() gains the two photo columns, so the staff screen shows the
   photo it lets the admin change. A function cannot change its OUT columns in
   place, thus drop and create. */
drop function if exists public.garage_staff();
create function public.garage_staff()
returns table (
  id uuid,
  code text,
  name text,
  initials text,
  color text,
  "position" integer,
  active boolean,
  user_id uuid,
  email text,
  role text,
  avatar_path text,
  avatar_updated_at timestamptz
)
language sql
stable
security definer
set search_path to ''
as $$
  select w.id, w.code, w.name, w.initials, w.color, w.position, w.active, w.user_id,
         u.email::text, m.role, w.avatar_path, w.avatar_updated_at
  from public.garage_workers w
  left join public.garage_members m
    on m.user_id = w.user_id and m.garage_id = w.garage_id
  left join auth.users u on u.id = w.user_id
  where w.garage_id = public.current_garage_id()
    and public.is_garage_admin()
  order by w.position
$$;

alter function public.garage_staff() owner to postgres;
revoke all on function public.garage_staff() from public, anon;
grant execute on function public.garage_staff() to authenticated;

comment on function public.garage_staff() is
  'The workers of the caller''s garage with the login behind each: email and role. Empty for a member. SECURITY DEFINER because auth.users is not readable by a client.';
