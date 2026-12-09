-- How the money of a credit note went back to the customer.
--
-- WHY
--   The income report shows each credit note under the bill that it corrects,
--   and it tells how the money went back. A credit note did not keep this.
--   Thus the report could not take a refund off the right payment method.
--
--   A bill can have more than one payment method: half by card and half in cash.
--   The card part can go back only to the card. Thus one credit note can have
--   more than one refund part.
--
-- HOW
--   1. One new column on invoices: a list of parts, each with a method and an amount.
--      Only a credit note has a value.
--   2. A method is a payment method code of packages/shared/src/payment.ts,
--      or 'debt_reduction' for a part that gives no money back: it only
--      lowers what the customer still owes on a tax invoice.
--   3. The issue-invoice function checks each part, and that the parts add up
--      to the total of the note. The database checks only the form.
--   4. Null is "not recorded". The credit notes that are on file stay null,
--      and the report finds their method from the bill when it can.
--   5. The column is set when the row is inserted. The invoices_immutable
--      trigger refuses an update, and this migration does not need one.

alter table public.invoices
  add column if not exists refund_parts jsonb;

alter table public.invoices
  drop constraint if exists invoices_refund_parts_form;

alter table public.invoices
  add constraint invoices_refund_parts_form
  check (
    refund_parts is null
    or (
      doc_type = 'credit_note'
      and jsonb_typeof(refund_parts) = 'array'
      and jsonb_array_length(refund_parts) > 0
    )
  );

comment on column public.invoices.refund_parts is
  'On a credit note: how the money went back, as [{method, amount}]. A method is a payment method code, or debt_reduction when no money went back. Null when not recorded.';
