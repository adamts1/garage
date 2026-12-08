/**
 * A counter sale with a phone number saves its customer in the garage.
 * The next sale or ticket for this person then finds them by name or phone.
 *
 * The document is already issued when this runs. Thus a failure here does not
 * change the document: the dialog only tells the person about it.
 *
 * The rules of the customers screen apply:
 *   * The same name and the same phone are one customer (nameAndPhoneHolder).
 *   * A ת״ז belongs to one customer (customerHoldingIdNumber).
 * When one of these finds a customer, we do not make a second one.
 */

import {
  createCustomer, customerHoldingIdNumber, customersWithPhone, nameAndPhoneHolder, phoneDigits,
  PRIVATE_CUSTOMER,
  type Customer,
} from '@garage/shared';

/** What the save did. Only Created shows a message to the person. */
export enum SaleCustomerResult {
  Created = 'created',
  Known = 'known',
  Skipped = 'skipped',
}

/** The customer fields of a counter sale, trimmed. */
export interface SaleCustomer {
  name: string;
  phone: string;
  idNumber: string;
  address: string;
}

/** Saves the customer of a counter sale, if a phone was typed and the customer is new. */
export async function saveSaleCustomer(customer: SaleCustomer): Promise<SaleCustomerResult> {
  if (!customer.name || !phoneDigits(customer.phone)) {
    return SaleCustomerResult.Skipped;
  }

  const phoneHolders: Customer[] = await customersWithPhone(customer.phone);
  if (nameAndPhoneHolder(phoneHolders, { phone: customer.phone, name: customer.name })) {
    return SaleCustomerResult.Known;
  }

  if (customer.idNumber && (await customerHoldingIdNumber(customer.idNumber))) {
    return SaleCustomerResult.Known;
  }

  await createCustomer({
    name: customer.name,
    phone: customer.phone,
    email: null,
    /**
     * The dialog has one address field. The city is part of it, so the
     * customer keeps the full address in one field.
     */
    address: customer.address || null,
    city: null,
    kind: PRIVATE_CUSTOMER,
    id_number: customer.idNumber || null,
  });
  return SaleCustomerResult.Created;
}
