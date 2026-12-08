import { describe, expect, it } from 'vitest';
import { inclVatLines } from './inclVat';
import { billSaleRows, type SaleRow } from './lineVat';

const VAT_RATE = 0.18;

const roundToAgora = (amount: number): number => Math.round(amount * 100) / 100;

const row = (uid: string, qty: number, unitPrice: number, isInclVat: boolean): SaleRow => ({
  uid,
  desc: `line ${uid}`,
  qty,
  unit_price: unitPrice,
  isInclVat,
});

describe('כולל מע״מ for each line of a counter sale', () => {
  it('keeps unmarked rows as typed', () => {
    const billed = billSaleRows([row('a', 2, 50, false), row('b', 1, 30, false)], VAT_RATE);

    expect(billed.lines).toEqual([
      { desc: 'line a', qty: 2, unit_price: 50 },
      { desc: 'line b', qty: 1, unit_price: 30 },
    ]);
    expect(billed).toMatchObject({ subtotal: 130, vat: 23.4, total: 153.4, typedTotal: 153.4 });
  });

  it('bills marked rows as the old all-lines option did', () => {
    const rows: SaleRow[] = [row('a', 1, 500, true), row('b', 3, 40, true)];
    const billed = billSaleRows(rows, VAT_RATE);
    const old = inclVatLines(rows, VAT_RATE);

    expect(billed.total).toBe(old.total);
    expect(billed.subtotal).toBe(old.subtotal);
    expect(billed.typedTotal).toBe(620);
  });

  it('keeps the order of the rows, also when a marked row is split', () => {
    const billed = billSaleRows(
      [row('a', 1, 20, false), row('b', 3, 33.33, true), row('c', 2, 10, false)],
      VAT_RATE,
    );
    const descriptions: string[] = billed.lines.map((line) => line.desc);

    expect(descriptions[0]).toBe('line a');
    expect(descriptions[descriptions.length - 1]).toBe('line c');
    expect(descriptions.filter((desc) => desc === 'line b').length).toBeGreaterThanOrEqual(1);
  });

  it('never bills more than the typed prices, and at most a few agorot less', () => {
    for (let price = 1; price <= 400; price += 3.37) {
      for (const qty of [1, 2, 3]) {
        const billed = billSaleRows(
          [
            row('a', qty, roundToAgora(price), true),
            row('b', 1, roundToAgora(price / 3), false),
            row('c', 2, 12.5, true),
          ],
          VAT_RATE,
        );
        const shortBy: number = roundToAgora(billed.typedTotal - billed.total);

        expect(shortBy).toBeGreaterThanOrEqual(0);
        expect(shortBy).toBeLessThanOrEqual(0.03);
        expect(roundToAgora(billed.lines.reduce((sum, line) => sum + line.qty * line.unit_price, 0)))
          .toBe(billed.subtotal);
      }
    }
  });
});
