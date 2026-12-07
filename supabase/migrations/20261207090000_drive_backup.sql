-- The nightly backup of one garage to the Google Drive of its owner.
--
-- WHY
--
-- The garage owner wants a copy of the garage data outside this cloud.
-- The copy protects the garage when the cloud has a problem or when
-- somebody deletes data by mistake.
--
-- HOW
--
--   1. A garage admin connects a Google account (Edge Function drive-backup).
--      The function keeps the refresh token in garage_drive_backup_secrets.
--   2. pg_cron calls run_drive_backups() each night. The function sends one
--      HTTP request for each connected garage to the Edge Function.
--   3. The Edge Function reads each table of the garage through
--      garage_backup_table(), compresses the result and uploads one new file
--      to the Drive folder. The function never replaces an older file.
--   4. The Edge Function writes the result to garage_drive_backup. The page
--      shows this row.
--
-- The backup holds the rows of the garage only. It does not hold the photo
-- files and it does not hold the tables whose name ends with "_secrets".

-- ---------------------------------------------------------------- the status

create table if not exists public.garage_drive_backup (
  garage_id       uuid primary key references public.garages(id) on delete cascade,
  /* The Google account that holds the files. Null when Google did not tell. */
  google_email    text,
  /* The Drive folder that the function made for this garage. */
  folder_id       text not null,
  connected_by    uuid references auth.users(id) on delete set null,
  connected_at    timestamptz not null default now(),

  /* The last run, successful or not. */
  last_run_at     timestamptz,
  last_status     text check (last_status in ('ok', 'error')),
  last_error      text,

  /* The last successful run. An error in a later run does not clear these. */
  last_ok_at      timestamptz,
  last_file_name  text,
  last_file_bytes bigint
);

alter table public.garage_drive_backup owner to postgres;
alter table public.garage_drive_backup enable row level security;

drop policy if exists garage_drive_backup_read on public.garage_drive_backup;
create policy garage_drive_backup_read on public.garage_drive_backup
  for select to authenticated
  using (garage_id = (select public.current_garage_id()));

revoke all on table public.garage_drive_backup from anon, authenticated;
grant select on table public.garage_drive_backup to authenticated;
grant all on table public.garage_drive_backup to service_role;

comment on table public.garage_drive_backup is
  'The Google Drive connection of a garage and the result of its last backup. Written by the drive-backup Edge Function only. See 20261207090000_drive_backup.sql.';

-- ---------------------------------------------------------------- the token

create table if not exists public.garage_drive_backup_secrets (
  garage_id     uuid primary key references public.garage_drive_backup(garage_id) on delete cascade,
  refresh_token text not null,
  updated_at    timestamptz not null default now()
);

alter table public.garage_drive_backup_secrets owner to postgres;
alter table public.garage_drive_backup_secrets enable row level security;
-- No policy and no grant: no client role can see this table.
revoke all on table public.garage_drive_backup_secrets from anon, authenticated;
grant all on table public.garage_drive_backup_secrets to service_role;

-- ---------------------------------------------------------------- what a backup holds

/* The tables of one garage: each public table that has a garage_id column,
   and the garages table itself.

   The list comes from the catalog, not from a fixed list. Thus a table that a
   later migration adds is in the backup from its first night.

   A table whose name ends with "_secrets" stays out. The file goes to a Drive
   that we do not control, and a provider token must not go there. */
create or replace function public.garage_backup_tables()
returns setof text
language sql
stable
security definer
set search_path = ''
as $$
  select 'garages'
  union all
  select t.table_name::text
    from information_schema.tables t
    join information_schema.columns c
      on c.table_schema = t.table_schema
     and c.table_name = t.table_name
     and c.column_name = 'garage_id'
   where t.table_schema = 'public'
     and t.table_type = 'BASE TABLE'
     and t.table_name not like '%\_secrets'
   order by 1
$$;

alter function public.garage_backup_tables() owner to postgres;
revoke all on function public.garage_backup_tables() from public, anon, authenticated;
grant execute on function public.garage_backup_tables() to service_role;

/* All rows of one table of one garage, as one JSON value.

   One call reads one table in one statement. Thus the rows of a table agree
   with each other, also when somebody saves a ticket during the backup.

   The result is one JSON value and not a set of rows, because the API limits
   a set to 1000 rows. */
create or replace function public.garage_backup_table(p_garage uuid, p_table text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set statement_timeout = '120s'
as $$
declare
  v_key_column text := 'garage_id';
  v_result jsonb;
begin
  if p_table not in (select public.garage_backup_tables()) then
    raise exception 'table % is not part of a garage backup', p_table using errcode = '22023';
  end if;

  if p_table = 'garages' then
    v_key_column := 'id';
  end if;

  execute format(
    'select jsonb_build_object(
       ''table'', %L,
       ''count'', count(*),
       ''rows'', coalesce(jsonb_agg(to_jsonb(t)), ''[]''::jsonb))
     from public.%I t
     where t.%I = $1',
    p_table, p_table, v_key_column
  ) into v_result using p_garage;

  return v_result;
end;
$$;

alter function public.garage_backup_table(uuid, text) owner to postgres;
revoke all on function public.garage_backup_table(uuid, text) from public, anon, authenticated;
grant execute on function public.garage_backup_table(uuid, text) to service_role;

-- ---------------------------------------------------------------- the schedule

create extension if not exists pg_cron with schema pg_catalog;

/* Stores where the schedule finds the Edge Function, and the secret that
   opens it.

   The two values are different in each environment. Thus they are in the
   vault and not in this file. scripts/set-drive-backup-keys.sh calls this
   function with the address of the environment and with the same secret that
   it gives to the Edge Function (DRIVE_BACKUP_SECRET). */
create or replace function public.set_drive_backup_schedule(p_url text, p_secret text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if p_url !~ '^https?://' or length(p_secret) < 32 then
    raise exception 'the address or the secret is not valid' using errcode = '22023';
  end if;

  select id into v_id from vault.secrets where name = 'drive_backup_url';
  if v_id is null then
    perform vault.create_secret(p_url, 'drive_backup_url');
  else
    perform vault.update_secret(v_id, p_url);
  end if;

  select id into v_id from vault.secrets where name = 'drive_backup_secret';
  if v_id is null then
    perform vault.create_secret(p_secret, 'drive_backup_secret');
  else
    perform vault.update_secret(v_id, p_secret);
  end if;
end;
$$;

alter function public.set_drive_backup_schedule(text, text) owner to postgres;
revoke all on function public.set_drive_backup_schedule(text, text) from public, anon, authenticated;
grant execute on function public.set_drive_backup_schedule(text, text) to service_role;

/* Starts the backup of each connected garage.

   When a vault value is missing, the function does nothing. This is the state
   of a local database and of the test database.

   The schedule is in UTC and Israel changes its clock two times a year. Thus
   the job runs at 20:00 and at 21:00 UTC, and this function continues only
   when the hour in Israel is 23. */
create or replace function public.run_drive_backups(p_force boolean default false)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_url text;
  v_secret text;
  v_started integer;
begin
  if not p_force and extract(hour from (now() at time zone 'Asia/Jerusalem')) <> 23 then
    return 0;
  end if;

  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'drive_backup_url';
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'drive_backup_secret';
  if v_url is null or v_secret is null then
    return 0;
  end if;

  /* One request for each garage. Thus a large garage or a failure in one
     garage does not stop the backup of the other garages. */
  select count(*) into v_started
    from (
      select net.http_post(
        url := v_url,
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-drive-backup-secret', v_secret
        ),
        body := jsonb_build_object('action', 'run', 'garage_id', b.garage_id),
        timeout_milliseconds := 300000
      )
      from public.garage_drive_backup b
    ) requests;

  return v_started;
end;
$$;

alter function public.run_drive_backups(boolean) owner to postgres;
revoke all on function public.run_drive_backups(boolean) from public, anon, authenticated;
grant execute on function public.run_drive_backups(boolean) to service_role;

select cron.schedule(
  'drive-backup-nightly',
  '0 20,21 * * *',
  $$select public.run_drive_backups()$$
);
