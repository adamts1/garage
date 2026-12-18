-- The provider account that issued each document.
--
-- WHY
--   A document number is unique only in one account of the invoicing provider,
--   and only for one document type. The database had a wider rule: one number
--   for each garage. Thus a garage that changed its account could not store a
--   new document. The new account starts its numbers again, and a new number
--   was equal to an old one.
--
--   This occurred on staging on 2026-12-18. The provider created tax invoice
--   2001 in the new account. The garage had a tax invoice 2001 from the old
--   account. The insert failed, the document had no row, and the ticket stayed
--   locked. Each garage that goes from the test account to its real account
--   has the same risk.
--
-- HOW
--   1. garage_billing.provider_account: the account that the garage uses now,
--      by the name that the provider gives it (iCount: the company id).
--      Null means "not known". The issue-invoice function asks the provider
--      and writes the answer.
--   2. A trigger sets garage_billing.provider_account to null when the
--      credentials change. The next document asks the provider again. Thus no
--      tool that writes credentials must know about this column.
--   3. invoices.provider_account: the account that issued the document. It is
--      set when the row is inserted. Null means "issued before this column".
--   4. The unique rule becomes: garage, provider, account, document type, number.
--   5. The invoices_immutable trigger permits one more change: an empty account
--      can get its value one time. This is for the documents on file, when a
--      person knows their account. No other column can change with it.

alter table public.garage_billing
  add column if not exists provider_account text;

comment on column public.garage_billing.provider_account is
  'The account at the invoicing provider that the stored credentials open, as the provider names it (iCount: cid from auth/info). Null when not known: issue-invoice asks the provider and fills it.';

alter table public.invoices
  add column if not exists provider_account text;

comment on column public.invoices.provider_account is
  'The account at the invoicing provider that issued this document. Null on a document that is older than this column.';


-- ============================================================
-- The unique rule
-- ============================================================

drop index if exists public.invoices_garage_docnum_key;

create unique index if not exists invoices_account_docnum_key
  on public.invoices (garage_id, provider, coalesce(provider_account, ''), doc_type, provider_docnum);


-- ============================================================
-- New credentials: the account is not known
-- ============================================================

create or replace function public.forget_billing_account() returns trigger
    language plpgsql
    set search_path to ''
    as $$
begin
  if tg_op = 'UPDATE' and new.credentials is not distinct from old.credentials then
    return new;
  end if;

  update public.garage_billing
     set provider_account = null
   where garage_id = new.garage_id
     and provider_account is not null;

  return new;
end $$;

drop trigger if exists garage_billing_secrets_forget_account on public.garage_billing_secrets;

create trigger garage_billing_secrets_forget_account
  after insert or update on public.garage_billing_secrets
  for each row execute function public.forget_billing_account();


-- ============================================================
-- An issued invoice stays as it is
-- ============================================================
--
-- The function is the one of 20260811010000, with one more permitted change.

create or replace function public.invoices_are_immutable() returns trigger
    language plpgsql
    set search_path to ''
    as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'invoices cannot be deleted — cancel with a credit note';
  end if;

  if row(new.*) is distinct from row(old.*) then
    -- A cancellation: only the cancellation link changes.
    if new.status = 'cancelled' and old.status = 'issued'
       and new.provider_docnum = old.provider_docnum
       and new.total = old.total and new.lines = old.lines then
      return new;
    end if;

    -- An empty account gets its value. All other columns stay equal.
    if old.provider_account is null and new.provider_account is not null
       and (to_jsonb(new) - 'provider_account') = (to_jsonb(old) - 'provider_account') then
      return new;
    end if;

    raise exception 'an issued invoice is immutable';
  end if;

  return new;
end $$;
