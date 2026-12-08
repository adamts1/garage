import type { TicketPrefill } from '@garage/shared';
import { describe, expect, it } from 'vitest';
import { originFromState, prefillToForm } from './fromAppointment';

const prefill: TicketPrefill = {
  appointmentId: 'a1',
  customerId: 'c1',
  customerName: 'דנה כהן',
  customerPhone: '050-1234567',
  plate: '12-345-67',
  details: 'טיפול 30,000',
  workerCode: 'dk',
};

describe('a new ticket from an appointment', () => {
  it('puts the customer, the plate, the description and the worker in the form', () => {
    expect(prefillToForm(prefill)).toEqual({
      customerId: 'c1',
      customerName: 'דנה כהן',
      customerPhone: '050-1234567',
      licensePlate: '12-345-67',
      details: 'טיפול 30,000',
      technician: 'dk',
    });
  });

  it('reads the origin from the navigation state', () => {
    expect(originFromState({ prefill })).toEqual({ initial: prefillToForm(prefill), appointmentId: 'a1' });
  });

  it('accepts an appointment with no customer record and no worker', () => {
    const bare: TicketPrefill = { ...prefill, customerId: null, workerCode: null };
    expect(originFromState({ prefill: bare })?.initial).toMatchObject({ customerId: null, technician: null });
  });

  it('opens empty for no state or for a state of another shape', () => {
    expect(originFromState(null)).toBeNull();
    expect(originFromState(undefined)).toBeNull();
    expect(originFromState({})).toBeNull();
    expect(originFromState({ prefill: { appointmentId: 'a1' } })).toBeNull();
    expect(originFromState({ prefill: { ...prefill, plate: 7 } })).toBeNull();
  });
});
