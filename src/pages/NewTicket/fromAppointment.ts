import type { TicketPrefill } from '@garage/shared';
import type { TicketForm } from './useNewTicket';

/** What the new-ticket page needs to know when it opens from the diary. */
export interface NewTicketOrigin {
  initial: Partial<TicketForm>;
  appointmentId: string;
}

/** The navigation state that the diary sends with the move to the new-ticket page. */
export interface NewTicketState {
  prefill: TicketPrefill;
}

function isText(value: unknown): value is string {
  return typeof value === 'string';
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || isText(value);
}

/**
 * The state of a browser history entry is not typed, and a person can reach the
 * page with any state. Thus each field is checked before it is used.
 */
function isTicketPrefill(value: unknown): value is TicketPrefill {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  const candidate: Partial<Record<keyof TicketPrefill, unknown>> = value;
  return isText(candidate.appointmentId)
    && isTextOrNull(candidate.customerId)
    && isText(candidate.customerName)
    && isText(candidate.customerPhone)
    && isText(candidate.plate)
    && isText(candidate.details)
    && isTextOrNull(candidate.workerCode);
}

/** The values of the form for a ticket that is opened from an appointment. */
export function prefillToForm(prefill: TicketPrefill): Partial<TicketForm> {
  return {
    customerId: prefill.customerId,
    customerName: prefill.customerName,
    customerPhone: prefill.customerPhone,
    licensePlate: prefill.plate,
    details: prefill.details,
    technician: prefill.workerCode,
  };
}

/** The origin of the page from the navigation state, or null for a page that opens empty. */
export function originFromState(state: unknown): NewTicketOrigin | null {
  if (typeof state !== 'object' || state === null) {
    return null;
  }

  const prefill: unknown = (state as Partial<NewTicketState>).prefill;
  if (!isTicketPrefill(prefill)) {
    return null;
  }

  return { initial: prefillToForm(prefill), appointmentId: prefill.appointmentId };
}
