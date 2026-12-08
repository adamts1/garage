import type { Supplier } from '@garage/shared';

const digitsOf = (text: string | null): string => (text ?? '').replace(/\D/g, '');

/**
 * A phone and a tax number have many written forms: with hyphens, with spaces.
 * Thus these two fields also compare by their digits only.
 */
function matchesSupplier(supplier: Supplier, query: string): boolean {
  const wanted: string = query.trim().toLowerCase();
  const texts: (string | null)[] = [supplier.name, supplier.taxId, supplier.phone, supplier.email, supplier.address];

  if (texts.some((text) => (text ?? '').toLowerCase().includes(wanted))) {
    return true;
  }

  const wantedDigits: string = digitsOf(wanted);

  if (!wantedDigits) {
    return false;
  }

  return digitsOf(supplier.phone).includes(wantedDigits) || digitsOf(supplier.taxId).includes(wantedDigits);
}

/** Returns the suppliers that match the search text. An empty text matches all. */
export function filterSuppliers(suppliers: readonly Supplier[], query: string): Supplier[] {
  if (!query.trim()) {
    return [...suppliers];
  }

  return suppliers.filter((supplier) => matchesSupplier(supplier, query));
}
