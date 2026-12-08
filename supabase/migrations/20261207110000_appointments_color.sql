-- The colour of an appointment in the diary.
--
-- WHY
--   The diary showed each appointment as a white card. A full day was hard to
--   read. The staff now pick a colour for an appointment, and the card has
--   that colour.
--
-- HOW
--   1. One new column keeps the colour as #rrggbb.
--   2. Null is the default colour of the apps. Thus the appointments that are
--      on file already need no change.
--   3. The apps offer a fixed list of colours. The database checks only the
--      form of the value, so a new colour in the list needs no migration.
--
-- This is a migration of its own, because 20261207100000_appointments.sql ran
-- on staging before the colour was added.

alter table public.appointments
  add column if not exists color text;

alter table public.appointments
  drop constraint if exists appointments_color_format;

alter table public.appointments
  add constraint appointments_color_format
  check (color is null or color ~ '^#[0-9a-f]{6}$');

comment on column public.appointments.color is
  'The colour of the appointment in the diary, as #rrggbb. The apps offer APPOINTMENT_COLORS from packages/shared/src/appointments.ts. Null is the default colour.';
