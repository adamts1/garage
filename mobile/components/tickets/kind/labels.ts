import { TicketKind } from '@garage/shared';

/**
 * The text key of each ticket kind.
 * The keys are written in full, so the translation key test finds them.
 */
export const KIND_LABEL_KEYS: Record<TicketKind, string> = {
  [TicketKind.Mechanics]: 'ticketKind.mechanics',
  [TicketKind.BodyShop]: 'ticketKind.body_shop',
};
