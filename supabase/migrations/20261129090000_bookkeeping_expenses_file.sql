-- Bookkeeping exports may now include expenses.xlsx: the garage's expenses for
-- the period, as a spreadsheet for the accountant.
--
-- Built by export-bookkeeping itself, from supplier_expenses, and not by the
-- accounting provider. Expenses are kept in this app (the sync to iCount was
-- turned off on 2026-11-12), and the provider's files are now ordered with
-- export_expenses=false, so this spreadsheet is the one place the accountant
-- gets them from.
--
-- The readiness rule in bookkeeping_part_ready() is unchanged and covers this
-- file too: every ticked file must have a size recorded. The function records
-- the spreadsheet's size before it orders anything from the provider.
--
-- Idempotent: safe on a database that already has it.

alter table public.bookkeeping_exports
  drop constraint if exists bookkeeping_exports_files_check;
alter table public.bookkeeping_exports
  add constraint bookkeeping_exports_files_check check (
    cardinality(files) > 0
    and files <@ array['movein.dat', 'heshin.dat', 'heshin.prm', 'expenses.xlsx']::text[]
  );
