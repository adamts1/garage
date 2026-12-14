import { describe, expect, it } from 'vitest';
import { TicketKind } from './ticketKind';
import {
  isRequiredField, missingRequiredFields, RequiredField, requiredFields, type RequiredFieldsForm,
} from './ticketRequired';

const blank: RequiredFieldsForm = {
  customerName: '',
  customerPhone: '',
  licensePlate: '',
  manufacturer: '',
  km: '',
  keyReceived: false,
};

const complete: RequiredFieldsForm = {
  customerName: 'ישראל ישראלי',
  customerPhone: '050-1234567',
  licensePlate: '12-345-67',
  manufacturer: 'טויוטה',
  km: '88900',
  keyReceived: true,
};

const form = (over: Partial<RequiredFieldsForm>): RequiredFieldsForm => ({ ...complete, ...over });

/**
 * A ticket is the only way that a customer record is made, and the server finds
 * an existing customer by the identity number and then by the phone. A ticket
 * with a name only made a new customer on each visit. These rules stop it at the form.
 */
describe('the required fields of a mechanics ticket', () => {
  const missing = (over: Partial<RequiredFieldsForm>): RequiredField[] =>
    missingRequiredFields(form(over), TicketKind.Mechanics);

  it('accepts a form with all the fields', () => {
    expect(missing({})).toEqual([]);
  });

  it('lists each empty required field of a blank form, in the order of the form', () => {
    expect(missingRequiredFields(blank, TicketKind.Mechanics)).toEqual([
      'customerName', 'customerPhone', 'licensePlate', 'manufacturer', 'km', 'keyReceived',
    ]);
  });

  it('refuses a name with no phone', () => {
    expect(missing({ customerPhone: '' })).toEqual([RequiredField.CustomerPhone]);
  });

  it('refuses a phone that is too short to call back', () => {
    expect(missing({ customerPhone: '050' })).toEqual([RequiredField.CustomerPhone]);
  });

  it('counts the digits of a phone, so a number with punctuation passes', () => {
    for (const phone of ['050-123-4567', '050 1234567', '0501234567', '02-1234567']) {
      expect(missing({ customerPhone: phone })).toEqual([]);
    }
  });

  it('refuses a ticket with no plate', () => {
    expect(missing({ licensePlate: '  ' })).toEqual([RequiredField.LicensePlate]);
  });

  it('refuses a car with no manufacturer', () => {
    expect(missing({ manufacturer: ' ' })).toEqual([RequiredField.Manufacturer]);
  });

  it('refuses a car with no reading', () => {
    expect(missing({ km: '' })).toEqual([RequiredField.Km]);
  });

  it('accepts a reading of zero, because a new car has one', () => {
    expect(missing({ km: '0' })).toEqual([]);
  });

  it('refuses a ticket with no tick on the key', () => {
    expect(missing({ keyReceived: false })).toEqual([RequiredField.KeyReceived]);
  });
});

describe('the required fields of a body-shop ticket', () => {
  const missing = (over: Partial<RequiredFieldsForm>): RequiredField[] =>
    missingRequiredFields(form(over), TicketKind.BodyShop);

  it('needs the customer, the phone, the plate and the manufacturer', () => {
    expect(missingRequiredFields(blank, TicketKind.BodyShop)).toEqual([
      'customerName', 'customerPhone', 'licensePlate', 'manufacturer',
    ]);
  });

  it('accepts a ticket with no reading and no key', () => {
    expect(missing({ km: '', keyReceived: false })).toEqual([]);
  });

  it('refuses a ticket with no customer, the same as a mechanics ticket', () => {
    expect(missing({ customerName: '', customerPhone: '' })).toEqual([
      RequiredField.CustomerName, RequiredField.CustomerPhone,
    ]);
  });

  it('refuses a phone that is too short to call back', () => {
    expect(missing({ customerPhone: '050' })).toEqual([RequiredField.CustomerPhone]);
  });
});

describe('which fields a kind of ticket marks as required', () => {
  it('marks the reading and the key on a mechanics ticket only', () => {
    expect(isRequiredField(TicketKind.Mechanics, RequiredField.Km)).toBe(true);
    expect(isRequiredField(TicketKind.Mechanics, RequiredField.KeyReceived)).toBe(true);
    expect(isRequiredField(TicketKind.BodyShop, RequiredField.Km)).toBe(false);
    expect(isRequiredField(TicketKind.BodyShop, RequiredField.KeyReceived)).toBe(false);
  });

  it('marks the customer and the car on the two kinds', () => {
    for (const kind of [TicketKind.Mechanics, TicketKind.BodyShop]) {
      expect(isRequiredField(kind, RequiredField.CustomerName)).toBe(true);
      expect(isRequiredField(kind, RequiredField.CustomerPhone)).toBe(true);
      expect(isRequiredField(kind, RequiredField.LicensePlate)).toBe(true);
      expect(isRequiredField(kind, RequiredField.Manufacturer)).toBe(true);
    }
  });

  it('gives the mechanics list unchanged from before the kinds existed', () => {
    expect(requiredFields(TicketKind.Mechanics)).toEqual([
      'customerName', 'customerPhone', 'licensePlate', 'manufacturer', 'km', 'keyReceived',
    ]);
  });
});
