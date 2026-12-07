/* The visits of one car, as the history screen and its printout show them. */

import type { Ticket } from '@garage/shared';

const ticketNumberOf = (ticket: Ticket): number => Number(ticket.k.split('-')[1]) || 0;

/**
 * The garage numbers and the numbers of the previous system are two sequences.
 * Thus the order is by the date of the visit, and the number only breaks a tie.
 */
const byVisitNewestFirst = (first: Ticket, second: Ticket): number =>
  (second.createdAtISO ?? '').localeCompare(first.createdAtISO ?? '')
  || ticketNumberOf(second) - ticketNumberOf(first);

/**
 * Returns every visit of the car, newest first.
 *
 * The history belongs to the car, not to the customer.
 * Thus the tickets match on the car id, whoever brought the car in.
 * Cancelled tickets stay in the list, because the screen is the full record.
 * The printout leaves them out by itself.
 */
export function carVisits(tickets: readonly Ticket[], legacyTickets: readonly Ticket[], carId: string): Ticket[] {
  const ownTickets: Ticket[] = tickets.filter((ticket) => ticket.carId === carId);

  return [...ownTickets, ...legacyTickets].sort(byVisitNewestFirst);
}
