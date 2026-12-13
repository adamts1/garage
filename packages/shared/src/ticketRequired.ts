/**
 * This file holds the fields that a new ticket must have, by the kind of the ticket.
 * The web form and the mobile form ask this one rule, so the two apps agree.
 * The server accepts a ticket with fewer fields, for the tests and for older callers.
 */

import { isUsablePhone } from './identity';
import { TicketKind } from './ticketKind';

/**
 * A field that a new ticket cannot be saved without.
 * Each value is the name of the field on the form, and the end of its text key.
 */
export enum RequiredField {
  CustomerName = 'customerName',
  CustomerPhone = 'customerPhone',
  LicensePlate = 'licensePlate',
  Manufacturer = 'manufacturer',
  Km = 'km',
  KeyReceived = 'keyReceived',
}

/** The part of a new-ticket form that the rule reads. The forms of the two apps have these fields. */
export interface RequiredFieldsForm {
  customerName: string;
  customerPhone: string;
  licensePlate: string;
  manufacturer: string;
  km: string;
  keyReceived: boolean;
}

/**
 * The fields that each kind of ticket needs, in the order of the form.
 * The phone identifies the customer on the next visit, and the plate identifies the car.
 * Without them, each visit makes a new customer record and a new car record.
 * The manufacturer tells which car a line of the history is about.
 */
const IDENTITY_FIELDS: readonly RequiredField[] = [
  RequiredField.CustomerName,
  RequiredField.CustomerPhone,
  RequiredField.LicensePlate,
  RequiredField.Manufacturer,
];

/**
 * A mechanics ticket needs the reading of this visit and the key also.
 * A service history needs the reading, and the key is the one object that the garage keeps for the customer.
 * A body-shop ticket shows the two fields, and a person can leave them empty.
 */
const REQUIRED_BY_KIND: Record<TicketKind, readonly RequiredField[]> = {
  [TicketKind.Mechanics]: [...IDENTITY_FIELDS, RequiredField.Km, RequiredField.KeyReceived],
  [TicketKind.BodyShop]: IDENTITY_FIELDS,
};

export function requiredFields(kind: TicketKind): readonly RequiredField[] {
  return REQUIRED_BY_KIND[kind];
}

export function isRequiredField(kind: TicketKind, field: RequiredField): boolean {
  return REQUIRED_BY_KIND[kind].includes(field);
}

function isFilled(form: RequiredFieldsForm, field: RequiredField): boolean {
  switch (field) {
    case RequiredField.CustomerName:
      return form.customerName.trim() !== '';
    case RequiredField.CustomerPhone:
      /** A phone that is too short to call back does not identify the customer. */
      return isUsablePhone(form.customerPhone);
    case RequiredField.LicensePlate:
      return form.licensePlate.trim() !== '';
    case RequiredField.Manufacturer:
      return form.manufacturer.trim() !== '';
    case RequiredField.Km:
      /** The field keeps digits only, so "0" is a reading and an empty text is not. */
      return form.km.trim() !== '';
    case RequiredField.KeyReceived:
      /** The box must have a tick. An answer of "no" does not count. */
      return form.keyReceived;
  }
}

/** The required fields that are still empty, in the order of the form. */
export function missingRequiredFields(form: RequiredFieldsForm, kind: TicketKind): RequiredField[] {
  return requiredFields(kind).filter((field: RequiredField): boolean => !isFilled(form, field));
}
