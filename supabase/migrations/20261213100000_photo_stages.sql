/*
 * Photos by stage, and a photo limit that depends on the kind of the ticket.
 *
 * A body-shop ticket keeps two groups of photos. The damage photos show the
 * car when it arrives. The repair photos show the car after the work. The
 * appraiser sees the damage photos only, so the stage is on each photo row.
 *
 * A mechanics ticket stays as it is: no groups, and at most 2 photos.
 *
 * This migration:
 *   1. adds ticket_photos.stage ('damage' or 'repair', 'damage' by default);
 *   2. changes the limit trigger to read the kind of the ticket and the stage.
 *
 * The migration is safe to run before the apps change. Each photo that
 * exists gets 'damage', and an app build that sends no stage gets 'damage'.
 */

-- ---------------------------------------------------------------------------
-- 1. The stage of a photo
-- ---------------------------------------------------------------------------

alter table public.ticket_photos
  add column stage text not null default 'damage';

alter table public.ticket_photos
  add constraint ticket_photos_stage_check
  check (stage in ('damage', 'repair'));

comment on column public.ticket_photos.stage is
  'The group of the photo: damage (the car when it arrives) or repair (the car after the work). Only a body-shop ticket uses the two groups. The appraiser sees the damage photos only.';

-- ---------------------------------------------------------------------------
-- 2. The photo limit
-- ---------------------------------------------------------------------------

/*
 * The limits:
 *   - a mechanics ticket holds at most 2 photos, of any stage;
 *   - a body-shop ticket holds at most 10 photos in each stage.
 *
 * The same numbers are in packages/shared/src/photoRules.ts. The apps read
 * them there to refuse a photo before the upload. This trigger is the guard:
 * a second device or an old build can send a photo that the app did not count.
 *
 * The text for a mechanics ticket stays exactly as it was. The store builds
 * that are in use find the refusal by the words "at most 2 photos". Each
 * refusal starts with "a ticket may hold at most", and the new builds find
 * the refusal by that start.
 *
 * The lock on the ticket row makes two inserts at the same moment wait for
 * each other. Without it, both can count 9 photos and both can pass.
 *
 * The trigger runs on an insert, and on a change of the stage. A photo that
 * moves to the other group must not pass the limit of that group. The count
 * leaves out the row itself, so a row that keeps its stage is not refused.
 * A ticket that already holds more photos than the limit keeps them.
 */
create or replace function public.enforce_ticket_photo_limit()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_kind text;
  v_existing integer;
begin
  select kind into v_kind
    from public.tickets
   where id = new.ticket_id
     for update;

  if v_kind = 'body_shop' then
    select count(*) into v_existing
      from public.ticket_photos
     where ticket_id = new.ticket_id
       and stage = new.stage
       and id <> new.id;

    if v_existing >= 10 then
      raise exception 'a ticket may hold at most 10 % photos', new.stage
        using errcode = 'check_violation', hint = 'delete one before adding another';
    end if;

    return new;
  end if;

  select count(*) into v_existing
    from public.ticket_photos
   where ticket_id = new.ticket_id
     and id <> new.id;

  if v_existing >= 2 then
    raise exception 'a ticket may hold at most 2 photos'
      using errcode = 'check_violation', hint = 'delete one before adding another';
  end if;

  return new;
end
$$;

comment on function public.enforce_ticket_photo_limit() is
  'At most 2 photos on a mechanics ticket, and at most 10 photos in each stage on a body-shop ticket. Runs on an insert and on a change of the stage. A ticket that already holds more keeps them.';

drop trigger if exists ticket_photos_limit on public.ticket_photos;

create trigger ticket_photos_limit
  before insert or update of stage on public.ticket_photos
  for each row execute function public.enforce_ticket_photo_limit();
