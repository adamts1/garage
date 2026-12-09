-- How the money of a credit note went back to the customer.
--
-- WHY
--   The income report shows each credit note under the bill that it corrects,
--   and it tells how the money went back. A credit note did not keep this.
--   Thus the report could not take a refund off the right payment method.
--
-- HOW
--   1. One new column on invoices. Only a credit note has a value.
--   2. The values are the payment method codes of packages/shared/src/payment.ts,
--      and 'debt_reduction' for a credit that gives no money back: it only
--      lowers what the customer still owes on a tax invoice.
--   3. Null is "not recorded". The credit notes that are on file stay null,
--      and the report finds their method from the bill when it can.
--   4. The column is set when the row is inserted. The invoices_immutable
--      trigger refuses an update, and this migration does not need one.

alter table public.invoices
  add column if not exists refund_method text;

alter table public.invoices
  drop constraint if exists invoices_refund_method_value;

alter table public.invoices
  add constraint invoices_refund_method_value
  check (
    refund_method is null
    or (
      doc_type = 'credit_note'
      and refund_method in ('cash', 'card', 'bit', 'bank_transfer', 'cheque', 'other', 'debt_reduction')
    )
  );

comment on column public.invoices.refund_method is
  'On a credit note: how the money went back (a payment method code), or debt_reduction when no money went back. Null when not recorded.';
