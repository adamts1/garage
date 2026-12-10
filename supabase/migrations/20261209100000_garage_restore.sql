-- Restore of a garage backup file into a NEW garage.
--
-- WHY
--
-- The nightly Drive backup (20261207090000_drive_backup.sql) makes one file
-- for each garage. A backup that nobody can restore is not a backup. This
-- migration is the database side of scripts/restore-garage-backup.mjs.
--
-- HOW
--
--   1. The script reads the file and gives each row a new id and the id of a
--      new garage. Thus the copy can live next to the original garage.
--   2. The script puts the rows into garage_restore_parts, in pieces. A large
--      garage does not fit into one request.
--   3. The script calls apply_garage_restore(). The function copies all the
--      pieces into the real tables in one transaction. If one row fails, no
--      row stays.
--
-- THE SAFETY RULE
--
-- apply_garage_restore() only makes a garage that is not in the database. It
-- refuses a garage id that exists, and it refuses a row of a different
-- garage. Thus a restore cannot change or replace the data of a live garage.

-- ---------------------------------------------------------------- the pieces

create table if not exists public.garage_restore_parts (
  restore_id uuid not null,
  part       integer not null,
  table_name text not null,
  /* A JSON array of rows of table_name, as garage_backup_table() gives them. */
  rows       jsonb not null,
  created_at timestamptz not null default now(),
  primary key (restore_id, part)
);

alter table public.garage_restore_parts owner to postgres;
alter table public.garage_restore_parts enable row level security;
-- No policy and no grant: no client role can see this table.
revoke all on table public.garage_restore_parts from anon, authenticated;
grant all on table public.garage_restore_parts to service_role;

comment on table public.garage_restore_parts is
  'The rows of a garage backup file on their way into the real tables. Empty except during a restore. See 20261209100000_garage_restore.sql.';

-- ---------------------------------------------------------------- the restore

/* Copies the pieces of one restore into the real tables and makes p_admin the
   admin of the new garage. Returns the number of rows for each table and a
   list of warnings.

   WHY THE TRIGGERS ARE OFF

   A restore puts back rows that were correct when the backup read them. The
   triggers are for new work: they give ticket numbers, make car rows, and
   refuse a change to an issued document. With the triggers on, a restore
   makes rows that the backup does not hold and fails on rows that it holds.
   "replica" also stops the check of each foreign key, thus the order of the
   tables is not important. The function does its own check after the copy.

   WHY A COLUMN GETS ITS DEFAULT

   The database can be newer than the file. A column that a later migration
   added is not in the file. When this column must have a value and has a
   default, the function uses the default. */
create or replace function public.apply_garage_restore(p_restore uuid, p_garage uuid, p_admin uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
set statement_timeout = '600s'
as $$
declare
  v_table text;
  v_tables text[] := '{}';
  v_key_column text;
  v_columns text;
  v_values text;
  v_count bigint;
  v_counts jsonb := '{}'::jsonb;
  v_warnings jsonb := '[]'::jsonb;
  v_reference record;
  v_action text;
begin
  if not exists (select 1 from public.garage_restore_parts where restore_id = p_restore) then
    raise exception 'restore % has no rows', p_restore using errcode = '22023';
  end if;
  if exists (select 1 from public.garages where id = p_garage) then
    raise exception 'garage % is already in this database; a restore only makes a new garage', p_garage
      using errcode = '23505';
  end if;
  if not exists (select 1 from auth.users where id = p_admin) then
    raise exception 'user % is not in this database', p_admin using errcode = '22023';
  end if;

  set local session_replication_role = replica;

  for v_table in
    select distinct table_name from public.garage_restore_parts where restore_id = p_restore order by 1
  loop
    if v_table not in (select public.garage_backup_tables()) then
      raise exception 'table % is not part of a garage backup', v_table using errcode = '22023';
    end if;

    v_key_column := 'garage_id';
    if v_table = 'garages' then
      v_key_column := 'id';
    end if;

    if exists (
      select 1
        from public.garage_restore_parts p
       cross join lateral jsonb_array_elements(p.rows) as backup_row(value)
       where p.restore_id = p_restore
         and p.table_name = v_table
         and (backup_row.value ->> v_key_column) is distinct from p_garage::text
    ) then
      raise exception 'table % holds a row of a different garage', v_table using errcode = '22023';
    end if;

    /* A generated column takes no value. Each other column takes the value
       from the file, or its default when it must have a value. */
    select string_agg(format('%I', c.column_name), ', ' order by c.ordinal_position),
           string_agg(
             case
               when c.column_default is not null and c.is_nullable = 'NO'
                 then format('coalesce(backup_row.%I, %s)', c.column_name, c.column_default)
               else format('backup_row.%I', c.column_name)
             end,
             ', ' order by c.ordinal_position
           )
      into v_columns, v_values
      from information_schema.columns c
     where c.table_schema = 'public'
       and c.table_name = v_table
       and c.is_generated = 'NEVER';

    execute format(
      'insert into public.%1$I (%2$s)
       select %3$s
         from public.garage_restore_parts p
        cross join lateral jsonb_populate_recordset(null::public.%1$I, p.rows) as backup_row
        where p.restore_id = $1 and p.table_name = $2',
      v_table, v_columns, v_values
    ) using p_restore, v_table;
    get diagnostics v_count = row_count;

    v_counts := v_counts || jsonb_build_object(v_table, v_count);
    v_tables := v_tables || v_table;
  end loop;

  if not exists (select 1 from public.garages where id = p_garage) then
    raise exception 'the restore has no row for the garage itself' using errcode = '22023';
  end if;

  /* The check that "replica" skipped: each value that points at another row.

     A value that points outside the backup is usually a user. The users of
     the old garage are not in the file. Such a value is cleared when the
     column permits it.

     A value that points at a missing row inside the backup means that
     somebody saved during the backup. The row stays, and the result tells
     about it. */
  for v_reference in
    select source_table.relname as table_name,
           source_column.attname as column_name,
           source_column.attnotnull as is_required,
           constraint_row.confrelid::regclass::text as target,
           target_column.attname as target_column,
           (target_schema.nspname = 'public' and target_table.relname = any (v_tables)) as is_inside
      from pg_catalog.pg_constraint constraint_row
      join pg_catalog.pg_class source_table on source_table.oid = constraint_row.conrelid
      join pg_catalog.pg_namespace source_schema on source_schema.oid = source_table.relnamespace
      join pg_catalog.pg_attribute source_column
        on source_column.attrelid = constraint_row.conrelid and source_column.attnum = constraint_row.conkey[1]
      join pg_catalog.pg_class target_table on target_table.oid = constraint_row.confrelid
      join pg_catalog.pg_namespace target_schema on target_schema.oid = target_table.relnamespace
      join pg_catalog.pg_attribute target_column
        on target_column.attrelid = constraint_row.confrelid and target_column.attnum = constraint_row.confkey[1]
     where constraint_row.contype = 'f'
       and array_length(constraint_row.conkey, 1) = 1
       and source_schema.nspname = 'public'
       and source_table.relname = any (v_tables)
       and source_table.relname <> 'garages'
       and source_column.attname <> 'garage_id'
     order by 1, 2
  loop
    execute format(
      'select count(*) from public.%I t
        where t.garage_id = $1 and t.%I is not null
          and not exists (select 1 from %s r where r.%I = t.%I)',
      v_reference.table_name, v_reference.column_name,
      v_reference.target, v_reference.target_column, v_reference.column_name
    ) into v_count using p_garage;

    if v_count = 0 then
      continue;
    end if;

    v_action := 'left';
    if not v_reference.is_inside and not v_reference.is_required then
      execute format(
        'update public.%I t set %I = null
          where t.garage_id = $1 and t.%I is not null
            and not exists (select 1 from %s r where r.%I = t.%I)',
        v_reference.table_name, v_reference.column_name, v_reference.column_name,
        v_reference.target, v_reference.target_column, v_reference.column_name
      ) using p_garage;
      v_action := 'cleared';
    end if;

    v_warnings := v_warnings || jsonb_build_object(
      'table', v_reference.table_name,
      'column', v_reference.column_name,
      'target', v_reference.target,
      'rows', v_count,
      'action', v_action
    );
  end loop;

  insert into public.garage_members (garage_id, user_id, role)
  values (p_garage, p_admin, 'admin')
  on conflict (garage_id, user_id) do nothing;

  delete from public.garage_restore_parts where restore_id = p_restore;

  return jsonb_build_object('tables', v_counts, 'warnings', v_warnings);
end;
$$;

alter function public.apply_garage_restore(uuid, uuid, uuid) owner to postgres;
revoke all on function public.apply_garage_restore(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.apply_garage_restore(uuid, uuid, uuid) to service_role;
