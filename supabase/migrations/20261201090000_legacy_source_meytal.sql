-- A second previous system: Meytal (מיטל).
--
-- Imported history is marked with the system it came from
-- (20261110100000_legacy_history_tickets.sql). The check named only Ricbi;
-- a garage moving from Meytal (2026-12-01, the garage אי-תן) brings its visits
-- the same way, with keys MT-<old number>. Nothing else about imported history
-- changes: it is read-only, unnumbered, off the board and never invoiced.

alter table public.tickets drop constraint if exists tickets_legacy_source_check;
alter table public.tickets add constraint tickets_legacy_source_check
  check (legacy_source in ('ricbi', 'meytal'));

comment on column public.tickets.legacy_source is
  'Set on a work order imported from the garage''s previous system, as history: a code naming that system (ricbi, meytal). NULL on every ticket made here. An imported ticket is read-only, takes no number from garage_counters, cannot be invoiced, and is left out of listTickets — the apps show it only in a car''s history. See 20261110100000_legacy_history_tickets.sql.';
