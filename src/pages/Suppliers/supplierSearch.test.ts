import type { Supplier } from '@garage/shared';
import { describe, expect, it } from 'vitest';
import { filterSuppliers } from './supplierSearch';

const supplier = (over: Partial<Supplier>): Supplier => ({
  id: 'x',
  name: 'x',
  taxId: null,
  phone: null,
  email: null,
  address: null,
  notes: null,
  providerSupplierId: null,
  createdAt: '',
  ...over,
});

const parts: Supplier = supplier({ id: 'a', name: 'חלפים בע״מ', taxId: '514-123456', phone: '04-8123456', address: 'חיפה' });
const tyres: Supplier = supplier({ id: 'b', name: 'Tyre King', email: 'Office@Tyres.co.il', phone: '050 765 4321' });
const all: Supplier[] = [parts, tyres];

const idsFor = (query: string): string[] => filterSuppliers(all, query).map((found) => found.id);

describe('filterSuppliers', () => {
  it('returns all suppliers for an empty text', () => {
    expect(idsFor('  ')).toEqual(['a', 'b']);
  });

  it('finds by name, address and email, in any letter case', () => {
    expect(idsFor('חלפים')).toEqual(['a']);
    expect(idsFor('חיפה')).toEqual(['a']);
    expect(idsFor('office@tyres')).toEqual(['b']);
    expect(idsFor('tyre king')).toEqual(['b']);
  });

  it('finds a phone and a tax number in any written form', () => {
    expect(idsFor('0507654321')).toEqual(['b']);
    expect(idsFor('050-765')).toEqual(['b']);
    expect(idsFor('514123456')).toEqual(['a']);
  });

  it('returns nothing when no field matches', () => {
    expect(idsFor('אין כזה')).toEqual([]);
  });
});
