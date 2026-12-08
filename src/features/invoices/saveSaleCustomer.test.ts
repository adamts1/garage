import type { Customer } from '@garage/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SaleCustomerResult, saveSaleCustomer, type SaleCustomer } from './saveSaleCustomer';

const database = vi.hoisted(() => ({
  createCustomer: vi.fn(),
  customerHoldingIdNumber: vi.fn(),
  customersWithPhone: vi.fn(),
}));

vi.mock('@garage/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@garage/shared')>()),
  ...database,
}));

const customerOnFile = (over: Partial<Customer> = {}): Customer => ({
  id: 'c1',
  name: 'דנה כהן',
  phone: '050-1234567',
  email: null,
  address: null,
  city: null,
  kind: 'private',
  id_number: null,
  ...over,
});

const sale = (over: Partial<SaleCustomer> = {}): SaleCustomer => ({
  name: 'דנה כהן',
  phone: '0501234567',
  idNumber: '',
  address: 'הרצל 1, חיפה',
  ...over,
});

describe('saving the customer of a counter sale', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.customersWithPhone.mockResolvedValue([]);
    database.customerHoldingIdNumber.mockResolvedValue(null);
    database.createCustomer.mockResolvedValue(customerOnFile());
  });

  it('does nothing without a phone', async () => {
    expect(await saveSaleCustomer(sale({ phone: '' }))).toBe(SaleCustomerResult.Skipped);
    expect(database.createCustomer).not.toHaveBeenCalled();
  });

  it('creates a new customer with the fields of the sale', async () => {
    expect(await saveSaleCustomer(sale({ idNumber: '123456782' }))).toBe(SaleCustomerResult.Created);
    expect(database.createCustomer).toHaveBeenCalledWith({
      name: 'דנה כהן',
      phone: '0501234567',
      email: null,
      address: 'הרצל 1, חיפה',
      city: null,
      kind: 'private',
      id_number: '123456782',
    });
  });

  it('does not make a second customer with the same name and phone', async () => {
    database.customersWithPhone.mockResolvedValue([customerOnFile()]);

    expect(await saveSaleCustomer(sale())).toBe(SaleCustomerResult.Known);
    expect(database.createCustomer).not.toHaveBeenCalled();
  });

  it('creates a customer who shares a phone with another name', async () => {
    database.customersWithPhone.mockResolvedValue([customerOnFile({ name: 'יוסי כהן' })]);

    expect(await saveSaleCustomer(sale())).toBe(SaleCustomerResult.Created);
  });

  it('does not make a second customer with the same ת״ז', async () => {
    database.customerHoldingIdNumber.mockResolvedValue(customerOnFile({ id_number: '123456782' }));

    expect(await saveSaleCustomer(sale({ idNumber: '123456782' }))).toBe(SaleCustomerResult.Known);
    expect(database.createCustomer).not.toHaveBeenCalled();
  });
});
