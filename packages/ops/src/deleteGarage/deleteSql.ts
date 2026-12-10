/**
 * This file builds the SQL that removes one garage and all of its rows.
 * The function is pure, thus it has tests.
 */

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/**
 * Returns one SQL statement that removes the garage.
 *
 * The statement is one DO block, thus the database does all of it or none of it.
 *
 * WHY THE TRIGGERS ARE OFF
 *
 * A trigger refuses the delete of a work card, and another refuses a change
 * to an issued document. These rules protect a live garage. Here the whole
 * garage goes, thus the rules do not apply. "replica" also stops the foreign
 * key actions. Thus the block names each table itself: each public table
 * that has a garage_id column.
 *
 * The garage id is the only value that goes into the text, and only after
 * the check that it is a UUID.
 */
export function buildDeleteGarageSql(garageId: string, shouldAllowIssuedDocuments: boolean): string {
  if (!isUuid(garageId)) {
    throw new Error(`Not a garage id: ${garageId}`);
  }

  return `do $delete_garage$
declare
  v_garage constant uuid := '${garageId.toLowerCase()}';
  v_table text;
begin
  if not exists (select 1 from public.garages where id = v_garage) then
    raise exception 'garage % is not in this database', v_garage;
  end if;

  if not ${shouldAllowIssuedDocuments ? 'true' : 'false'}
     and exists (select 1 from public.invoices where garage_id = v_garage and status = 'issued') then
    raise exception 'garage % has issued documents', v_garage;
  end if;

  set local session_replication_role = replica;

  for v_table in
    select c.table_name
      from information_schema.columns c
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name
     where c.table_schema = 'public'
       and c.column_name = 'garage_id'
       and t.table_type = 'BASE TABLE'
     order by 1
  loop
    execute format('delete from public.%I where garage_id = $1', v_table) using v_garage;
  end loop;

  delete from public.garages where id = v_garage;
end
$delete_garage$;`;
}
