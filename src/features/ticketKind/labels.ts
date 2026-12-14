/**
 * The text keys of the two ticket kinds.
 * The keys are written in full, so the key test finds a missing text.
 */

import { TicketKind } from '@garage/shared';

export const KIND_LABEL_KEYS: Record<TicketKind, string> = {
  [TicketKind.Mechanics]: 'ticketKind.mechanics',
  [TicketKind.BodyShop]: 'ticketKind.body_shop',
};
