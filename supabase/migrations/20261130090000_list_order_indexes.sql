-- Indexes for the orders the app actually reads in.
--
-- The board and the work-cards page read a garage's tickets newest first
-- (listTickets: order by created_at desc, id), and the documents page and the
-- income report read its invoices the same way (listInvoices: issued_at desc,
-- id). RLS adds garage_id = current_garage_id() to both, so the index leads
-- with garage_id and then matches the ORDER BY column for column, id included,
-- and the rows come off it already sorted instead of being sorted per load.
--
-- invoices (garage_id, ticket_key) is for one ticket's documents: the ticket
-- screen's list (listTicketInvoices) and the live-bill check before issuing
-- (ticketHasLiveBill, ticketsWithLiveBill). The existing index is on
-- ticket_id, which those queries do not filter on.
--
-- Plain CREATE INDEX, not CONCURRENTLY: migrations run in a transaction, and
-- these tables are small enough that the brief lock is not felt.

create index if not exists tickets_garage_created_idx
  on public.tickets (garage_id, created_at desc, id);

create index if not exists invoices_garage_issued_idx
  on public.invoices (garage_id, issued_at desc, id);

create index if not exists invoices_garage_ticket_key_idx
  on public.invoices (garage_id, ticket_key)
  where ticket_key is not null;
