import { describe, expect, it } from 'vitest';
import {
  defaultWorkCategory,
  hasKindChoice,
  hasPhotosFirst,
  matchesKind,
  MECHANICS_ONLY,
  onlyOpenableKind,
  openableKinds,
  showsTicketKind,
  ticketKindOf,
  TicketKind,
  type GarageModules,
} from './ticketKind';

const BODY_SHOP_ONLY: GarageModules = { hasMechanics: false, hasBodyShop: true };
const BOTH: GarageModules = { hasMechanics: true, hasBodyShop: true };

describe('the kind of a stored ticket', () => {
  it('keeps the values of the database', () => {
    expect(TicketKind.Mechanics).toBe('mechanics');
    expect(TicketKind.BodyShop).toBe('body_shop');
  });

  it('reads a row from before the column existed as a mechanics ticket', () => {
    expect(ticketKindOf(undefined)).toBe(TicketKind.Mechanics);
    expect(ticketKindOf(null)).toBe(TicketKind.Mechanics);
    expect(ticketKindOf('paint')).toBe(TicketKind.Mechanics);
    expect(ticketKindOf('body_shop')).toBe(TicketKind.BodyShop);
  });
});

describe('the modules of a business', () => {
  it('opens the kinds of its modules, mechanics first', () => {
    expect(openableKinds(MECHANICS_ONLY)).toEqual([TicketKind.Mechanics]);
    expect(openableKinds(BODY_SHOP_ONLY)).toEqual([TicketKind.BodyShop]);
    expect(openableKinds(BOTH)).toEqual([TicketKind.Mechanics, TicketKind.BodyShop]);
  });

  it('asks for the kind only in a business with both modules', () => {
    expect(hasKindChoice(MECHANICS_ONLY)).toBe(false);
    expect(hasKindChoice(BODY_SHOP_ONLY)).toBe(false);
    expect(hasKindChoice(BOTH)).toBe(true);
  });

  it('sets the kind with no question in a business with one module', () => {
    expect(onlyOpenableKind(MECHANICS_ONLY)).toBe(TicketKind.Mechanics);
    expect(onlyOpenableKind(BODY_SHOP_ONLY)).toBe(TicketKind.BodyShop);
    expect(onlyOpenableKind(BOTH)).toBeNull();
  });
});

describe('the filter by kind', () => {
  it('lets every ticket pass when there is no filter', () => {
    expect(matchesKind(TicketKind.BodyShop, null)).toBe(true);
    expect(matchesKind(undefined, null)).toBe(true);
  });

  it('keeps the tickets of the selected kind', () => {
    expect(matchesKind(TicketKind.BodyShop, TicketKind.BodyShop)).toBe(true);
    expect(matchesKind(TicketKind.Mechanics, TicketKind.BodyShop)).toBe(false);
  });

  it('counts a ticket with no kind as a mechanics ticket', () => {
    expect(matchesKind(undefined, TicketKind.Mechanics)).toBe(true);
    expect(matchesKind(undefined, TicketKind.BodyShop)).toBe(false);
  });
});

describe('the kind on the lists', () => {
  const mechanicsTicket = { kind: TicketKind.Mechanics };
  const bodyTicket = { kind: TicketKind.BodyShop };

  it('does not show in a business with one kind of ticket', () => {
    expect(showsTicketKind(MECHANICS_ONLY, [mechanicsTicket, {}])).toBe(false);
    expect(showsTicketKind(BODY_SHOP_ONLY, [bodyTicket])).toBe(false);
    expect(showsTicketKind(MECHANICS_ONLY, [])).toBe(false);
  });

  it('shows in a business with both modules, also with no tickets', () => {
    expect(showsTicketKind(BOTH, [])).toBe(true);
  });

  it('shows after a module is turned off, while its old tickets are in the list', () => {
    expect(showsTicketKind(MECHANICS_ONLY, [mechanicsTicket, bodyTicket])).toBe(true);
  });
});

describe('the work category of a new ticket', () => {
  it('starts a body-shop ticket in the body category', () => {
    expect(defaultWorkCategory(TicketKind.BodyShop)).toBe('body');
  });

  it('starts a mechanics ticket in the service category, as before the kinds existed', () => {
    expect(defaultWorkCategory(TicketKind.Mechanics)).toBe('service');
  });
});

describe('the photos of a ticket', () => {
  it('come first on a body-shop ticket', () => {
    expect(hasPhotosFirst(TicketKind.BodyShop)).toBe(true);
  });

  it('stay in their place on a mechanics ticket and on a ticket with no kind', () => {
    expect(hasPhotosFirst(TicketKind.Mechanics)).toBe(false);
    expect(hasPhotosFirst(undefined)).toBe(false);
  });
});
