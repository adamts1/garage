import {
  PAY_METHODS,
  RefundProblem,
  cardLimitOf,
  money,
  payMethod,
  type PayMethod,
  type RefundContext,
  type RefundPart,
} from '@garage/shared';
import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { IconTrash } from '../../icons';
import styles from './RefundPartsField.module.css';

/** One row of the refund: a method, and the amount as the user types it. */
export interface RefundRow {
  method: PayMethod;
  amount: string;
}

export function rowsFromParts(parts: readonly RefundPart[]): RefundRow[] {
  return parts.flatMap((part) => {
    const method: PayMethod | null = payMethod(part.method);

    return method === null ? [] : [{ method, amount: String(part.amount) }];
  });
}

export function partsFromRows(rows: readonly RefundRow[]): RefundPart[] {
  return rows.map((row) => ({
    method: row.method,
    amount: Math.round(Number(row.amount.replace(',', '.')) * 100) / 100,
  }));
}

/** Gives the first method that no row uses yet, for a new row. */
function nextMethod(rows: readonly RefundRow[]): PayMethod {
  const used: Set<PayMethod> = new Set(rows.map((row) => row.method));

  return PAY_METHODS.find((method) => !used.has(method)) ?? PAY_METHODS[0];
}

interface RefundPartsFieldProps {
  context: RefundContext;
  /** The money that goes back, without the debt part. */
  moneyBack: number;
  rows: readonly RefundRow[];
  problem: RefundProblem | null;
  onChange: (rows: RefundRow[]) => void;
}

/**
 * The rows that tell how the money goes back.
 * Each row is a method and an amount. The rows must add up to the money that goes back,
 * and the card rows must not be more than the card paid.
 */
export function RefundPartsField({ context, moneyBack, rows, problem, onChange }: RefundPartsFieldProps): ReactElement {
  const { t } = useTranslation();
  const cardLimit: number = cardLimitOf(context);

  const changeRow = (index: number, patch: Partial<RefundRow>): void => {
    onChange(rows.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
  };

  const removeRow = (index: number): void => {
    onChange(rows.filter((_row, rowIndex) => rowIndex !== index));
  };

  const addRow = (): void => {
    onChange([...rows, { method: nextMethod(rows), amount: '' }]);
  };

  return (
    <fieldset className={styles.box}>
      <legend className={styles.legend}>{t('credit.refund.title', { amount: money(moneyBack) })}</legend>

      {rows.map((row, index) => (
        <div className={styles.row} key={index}>
          <select
            aria-label={t('credit.refund.method')}
            value={row.method}
            onChange={(event) => {
              const method: PayMethod | null = payMethod(event.target.value);

              if (method !== null) {
                changeRow(index, { method });
              }
            }}
          >
            {PAY_METHODS.map((method) => (
              <option key={method} value={method}>{t(`payMethods.${method}`)}</option>
            ))}
          </select>

          <input
            aria-label={t('credit.refund.amount')}
            inputMode="decimal"
            value={row.amount}
            onChange={(event) => changeRow(index, { amount: event.target.value })}
          />

          {rows.length > 1 && (
            <Button variant="ghostDanger" aria-label={t('credit.refund.remove')} onClick={() => removeRow(index)}>
              <IconTrash />
            </Button>
          )}
        </div>
      ))}

      <Button onClick={addRow}>{t('credit.refund.add')}</Button>

      {cardLimit > 0 && <p className={styles.hint}>{t('credit.refund.cardLimit', { limit: money(cardLimit) })}</p>}
      {problem !== null && <p className={styles.error}>{t(`credit.refund.problem.${problem}`, { amount: money(moneyBack), limit: money(cardLimit) })}</p>}
    </fieldset>
  );
}
