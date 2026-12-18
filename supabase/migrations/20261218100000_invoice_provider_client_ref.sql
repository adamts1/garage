-- The customer of each document, as the invoicing provider knows it.
--
-- WHY
--   The provider found the client of a document by the tax id and then by the
--   name. Thus two customers with the same name and no tax id became one
--   client at the provider, and their documents were on one client card.
--
--   The provider accepts an external id for a client (iCount: custom_client_id).
--   It was tested on the iCount test account on 2026-12-18:
--     * A document with an external id that iCount does not know makes a new
--       client. iCount does not look for the name or for the tax id then.
--     * A document with an external id that iCount knows goes to that client,
--       also when the name on the document is different.
--
-- HOW
--   1. issue-invoice sends the id of the customer (customers.id) as the
--      external id, with each bill of a ticket that has a customer.
--   2. invoices.provider_client_ref keeps the external id that was sent.
--      Null means: no external id was sent, and the provider found the client
--      by the tax id or by the name.
--   3. A receipt and a credit note send the external id of their bill, and not
--      the customer of the ticket. Thus they go to the client that has the
--      bill, also for a bill that is older than this column.
--   4. The column is set when the row is inserted. The invoices_immutable
--      trigger refuses an update, and this migration does not need one.

alter table public.invoices
  add column if not exists provider_client_ref text;

comment on column public.invoices.provider_client_ref is
  'The external client id that was sent to the invoicing provider with this document (customers.id). Null when none was sent: the provider found the client by tax id or by name.';
