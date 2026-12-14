/**
 * This file holds the modules of a business and the kind of a ticket.
 * A business has the mechanics module, the body-shop module, or both.
 * The modules decide which kinds of ticket the business can open.
 * The kind of a ticket decides how that ticket behaves.
 * Each rule in the apps reads the kind of the ticket, and not the business.
 * Thus a business with both modules needs no special code.
 */

/**
 * The kind of a ticket. The value is equal to tickets.kind in the database.
 * This is not the ticket type (job, diag, part, quote, test).
 */
export enum TicketKind {
  Mechanics = 'mechanics',
  BodyShop = 'body_shop',
}

/** The modules of a business, as public.my_garages() returns them. */
export interface GarageModules {
  hasMechanics: boolean;
  hasBodyShop: boolean;
}

/** A business from before the modules existed is a mechanics garage. */
export const MECHANICS_ONLY: GarageModules = {
  hasMechanics: true,
  hasBodyShop: false,
};

/** The kind of a stored ticket. A row from before the column existed is a mechanics ticket. */
export function ticketKindOf(value: unknown): TicketKind {
  if (value === TicketKind.BodyShop) {
    return TicketKind.BodyShop;
  }
  return TicketKind.Mechanics;
}

/** The kinds of ticket that the business can open now, mechanics first. */
export function openableKinds(modules: GarageModules): TicketKind[] {
  const kinds: TicketKind[] = [];

  if (modules.hasMechanics) {
    kinds.push(TicketKind.Mechanics);
  }
  if (modules.hasBodyShop) {
    kinds.push(TicketKind.BodyShop);
  }
  return kinds;
}

/**
 * True when the business has both modules.
 * Only then a new ticket asks for its kind, and the lists show the kind and filter by it.
 */
export function hasKindChoice(modules: GarageModules): boolean {
  return modules.hasMechanics && modules.hasBodyShop;
}

/** The two kinds, in the order that the screens show them. */
export const TICKET_KINDS: readonly TicketKind[] = [TicketKind.Mechanics, TicketKind.BodyShop];

/**
 * True when the lists show the kind of each ticket and filter by it.
 * A business with both modules shows it. A business that turned a module off
 * shows it also, while it still has tickets of that module in the list.
 * A business with one kind of ticket does not show it: its lists stay as they were.
 */
export function showsTicketKind(
  modules: GarageModules,
  tickets: readonly { kind?: TicketKind }[],
): boolean {
  if (hasKindChoice(modules)) {
    return true;
  }

  const onlyKind: TicketKind = onlyOpenableKind(modules) ?? TicketKind.Mechanics;
  return tickets.some((ticket: { kind?: TicketKind }): boolean => ticketKindOf(ticket.kind) !== onlyKind);
}

/**
 * The kind of a new ticket when the person does not select one.
 * Returns null for a business with both modules, because there the person must select.
 */
export function onlyOpenableKind(modules: GarageModules): TicketKind | null {
  const kinds: TicketKind[] = openableKinds(modules);

  if (kinds.length !== 1) {
    return null;
  }
  return kinds[0];
}

/** True when the ticket passes the filter. A filter of null lets every kind pass. */
export function matchesKind(ticketKind: TicketKind | undefined, filter: TicketKind | null): boolean {
  return filter === null || ticketKindOf(ticketKind) === filter;
}
