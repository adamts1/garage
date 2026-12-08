/**
 * כולל מע״מ for each line of a counter sale, as on a work card.
 *
 * A marked line shows the price that the customer pays, with VAT. An unmarked
 * line shows the price before VAT. The document needs prices before VAT on
 * all its lines.
 *
 * The marked lines are converted together (inclVatLines). Thus the agora
 * rounding does not grow with each line. The unmarked lines stay as typed.
 */

import { VAT, type StandaloneLine } from '@garage/shared';
import { inclVatLines } from './inclVat';

/** One priced line of the dialog, with its row and its VAT mode. */
export interface SaleRow extends StandaloneLine {
  uid: string;
  isInclVat: boolean;
}

export interface BilledSale {
  /** The lines of the document, before VAT, in the order of the rows. */
  lines: StandaloneLine[];
  subtotal: number;
  vat: number;
  total: number;
  /** What the rows come to as typed: VAT is added only to unmarked rows. */
  typedTotal: number;
}

/** The most agorot that the total can go down to stay below the typed total. */
const MAX_AGORA_STEPS = 3;

const roundToAgora = (amount: number): number => Math.round(amount * 100) / 100;

const sumOf = (lines: readonly StandaloneLine[]): number =>
  lines.reduce((sum: number, line: StandaloneLine) => sum + line.qty * line.unit_price, 0);

const totalWithVat = (subtotal: number, vatRate: number): number =>
  roundToAgora(subtotal + roundToAgora(subtotal * vatRate));

/** Removes the row fields, so the document gets only its own fields. */
const toDocumentLine = ({ desc, qty, unit_price }: StandaloneLine): StandaloneLine => ({ desc, qty, unit_price });

/** The lines of a counter sale before VAT, and its totals. */
export function billSaleRows(rows: readonly SaleRow[], vatRate: number = VAT): BilledSale {
  const markedRows: SaleRow[] = rows.filter((row: SaleRow) => row.isInclVat);
  const plainRows: SaleRow[] = rows.filter((row: SaleRow) => !row.isInclVat);
  const convertedLines: SaleRow[] = markedRows.length > 0 ? inclVatLines(markedRows, vatRate).lines : [];

  /**
   * The converted lines keep the uid of their row.
   * Thus each row gets its own lines back, also a row that was split in two.
   */
  const ordered: SaleRow[] = rows.flatMap((row: SaleRow) => {
    if (!row.isInclVat) {
      return [row];
    }
    return convertedLines.filter((line: SaleRow) => line.uid === row.uid);
  });

  const plainSubtotal: number = roundToAgora(sumOf(plainRows));
  const typedTotal: number = roundToAgora(totalWithVat(plainSubtotal, vatRate) + sumOf(markedRows));

  lowerToTypedTotal(ordered, typedTotal, vatRate);

  const subtotal: number = roundToAgora(sumOf(ordered));
  const total: number = totalWithVat(subtotal, vatRate);
  return {
    lines: ordered.map(toDocumentLine),
    subtotal,
    vat: roundToAgora(total - subtotal),
    total,
    typedTotal,
  };
}

/**
 * The VAT of the sum can differ by one agora from the sum of the VAT amounts.
 * Thus a sale with marked and unmarked rows can come to one agora above the
 * typed total. The customer must never pay more than the typed prices.
 * Thus we lower one converted line of quantity 1 by one agora at a time.
 * The conversion always makes such a line: it carries the rounding.
 */
function lowerToTypedTotal(lines: SaleRow[], typedTotal: number, vatRate: number): void {
  const carrierIndex: number = lines.findIndex((line: SaleRow) => line.isInclVat && line.qty === 1);
  if (carrierIndex < 0) {
    return;
  }

  for (let step = 0; step < MAX_AGORA_STEPS; step++) {
    if (totalWithVat(roundToAgora(sumOf(lines)), vatRate) <= typedTotal) {
      return;
    }
    const carrier: SaleRow = lines[carrierIndex];
    lines[carrierIndex] = { ...carrier, unit_price: roundToAgora(carrier.unit_price - 0.01) };
  }
}
