-- A counter sale that did not become a document is kept, not lost.
--
-- A ticket outlives a failed bill: it is still on the board, says it is not
-- billed, and the button bills it again with the same target. A counter sale
-- had nothing of the kind. Its customer and lines lived only in the dialog, so
-- when iCount refused or did not answer and the dialog was closed, the sale
-- was gone — and the next dialog minted a new idempotency key, which the lock
-- in billing_attempts (20261109090000) cannot tie to the first. On 2026-11-30
-- two counter sales ended 'unknown' this way, two minutes apart, and the only
-- way out was "contact support". Had iCount created the first, the second
-- would have been a second legal document for one sale.
--
-- So the attempt now carries the request it was made with, and the app lists
-- every counter sale whose last attempt did not end in a document. From that
-- list an admin issues it again (same key, so the lock holds), or settles an
-- 'unknown' one after checking iCount: not created (the sale may be issued
-- again), or created (the document is recorded from the stored request).

alter table public.billing_attempts
  -- issue_standalone only: the body the sale was issued with, normalised by
  -- issue-invoice (customer, car, lines, doc type, payment). Null on older
  -- rows and on every other action, whose target holds what they bill.
  add column if not exists request      jsonb,
  -- Who settled an 'unknown' or 'orphaned' attempt by hand, and when.
  add column if not exists resolved_by  uuid,
  add column if not exists resolved_at  timestamptz,
  -- A sale that was not issued and will not be: off the list, kept on record.
  add column if not exists dismissed_at timestamptz;

/* One row per counter sale (per idempotency key) whose latest attempt did not
   end in a document, and that nobody has taken off the list. A key that ever
   reached 'done' is excluded whatever came after it: a later attempt on it can
   only be the overlapping call that found the document already there.

   security_invoker: read under the caller's RLS on billing_attempts, so a
   garage sees its own sales and nothing else. */
create or replace view public.counter_sales_not_issued
  with (security_invoker = true) as
select latest.*
from (
  select distinct on (a.target_id) a.*
  from public.billing_attempts a
  where a.action = 'issue_standalone'
  order by a.target_id, a.created_at desc
) latest
where latest.state in ('failed', 'unknown', 'orphaned')
  and latest.dismissed_at is null
  and not exists (
    select 1 from public.billing_attempts d
    where d.target_id = latest.target_id and d.state = 'done'
  );

comment on view public.counter_sales_not_issued is
  'Counter sales whose latest billing attempt did not end in a document: failed (not issued), unknown (check the provider), orphaned (created, not stored). See 20261202090000_counter_sale_attempts.sql.';

grant select on public.counter_sales_not_issued to authenticated;

create index if not exists billing_attempts_standalone_idx
  on public.billing_attempts (garage_id, target_id, created_at desc)
  where action = 'issue_standalone';
