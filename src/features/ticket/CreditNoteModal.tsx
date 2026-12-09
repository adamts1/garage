import {
  RefundProblem,
  allRefundParts,
  debtPartOf,
  defaultMoneyParts,
  isCardOnly,
  money,
  moneyPartsProblem,
  payMethod,
  type MethodCapacity,
  type PayMethod,
  type RefundContext,
  type RefundPart,
} from '@garage/shared';
import { useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { CheckboxField, TextField } from '../../components/Field';
import Modal from '../../components/Modal/Modal';
import type { ModalComponentProps } from '../../components/Modal/types';
import { IconDoc } from '../../icons';
import { settleModal } from '../../store/useModalResult';
import { RefundPartsField, partsFromRows, rowsFromParts, type RefundRow } from './RefundPartsField';

/**
 * Giving a customer money back.
 *
 * Two fields rather than the generic prompt's one, and the second is not
 * decoration: a credit note carries its reason onto the document the customer
 * receives, and "why is there ₪300 less here" is the question it exists to
 * answer.
 *
 * The amount is what the CUSTOMER gets — VAT included, the figure printed on
 * the invoice in their hand. Anything else invites an advisor to type the
 * pre-VAT number off a screen and hand back 18% too little.
 *
 * It opens with the whole remaining amount filled in, because crediting all of
 * it is the common case (a job cancelled, a car returned) and typing the total
 * by hand is how a digit gets dropped. Editing it down is a partial credit, and
 * the dialog says which of the two is about to happen — a full credit voids the
 * invoice, a partial one leaves it standing.
 *
 * When the bill was paid by a card the clearing provider charged, it also
 * offers to return the money to that card — ticked, since a customer credited
 * for a card payment is usually refunded to the card. Up to what the card can
 * still take back; anything above that is returned some other way, and the
 * dialog says how much.
 *
 * It also tells how the money goes back, in parts, for the income report.
 * The rules are in packages/shared/src/refund.ts.
 *
 * Resolves { amount, reason, refundToCard, refundParts } or null when dismissed.
 */
export interface CreditNoteAnswer {
  amount: number;
  reason: string;
  refundToCard: boolean;
  refundParts: RefundPart[];
}

/**
 * Gives the dialog properties that carry the refund context.
 * The callers use it, thus the property names are written in one place only.
 */
export function refundDialogProps(context: RefundContext): Record<string, unknown> {
  return {
    refundOwed: context.owed,
    refundCapacities: context.capacities,
  };
}

/** Tells if a property value is one method capacity of the bill. */
function isMethodCapacity(value: unknown): value is MethodCapacity {
  if (typeof value !== 'object' || value === null) {
    return false;
  }

  return 'amount' in value && typeof value.amount === 'number' && 'method' in value && typeof value.method === 'string';
}

/** Reads the refund context from the dialog properties. */
function readRefundContext(owed: unknown, capacities: unknown): RefundContext {
  const list: unknown[] = Array.isArray(capacities) ? capacities : [];

  return {
    owed: Number(owed ?? 0),
    capacities: list.filter(isMethodCapacity).flatMap((capacity) => {
      const method: PayMethod | null = payMethod(capacity.method);

      return method === null ? [] : [{ method, amount: capacity.amount }];
    }),
  };
}

/**
 * Tells how the money goes back.
 * When the bill was paid only by card, the dialog tells it and asks nothing.
 * In all other cases the user can change the rows.
 */
function RefundSection({ context, amount, rows, isEdited, problem, onChange }: {
  context: RefundContext;
  amount: number;
  rows: readonly RefundRow[];
  isEdited: boolean;
  problem: RefundProblem | null;
  onChange: (rows: RefundRow[]) => void;
}): ReactElement {
  const { t } = useTranslation();
  const debt: number = debtPartOf(context, amount);
  const moneyBack: number = round2(amount - debt);
  const isFixedCard: boolean = !isEdited && isCardOnly(context) && problem === null
    && rows.every((row) => row.method === 'card');

  return (
    <>
      {debt > 0 && <p>{t('credit.refund.debtLine', { amount: money(debt) })}</p>}
      {moneyBack > 0 && isFixedCard && <p>{t('credit.refund.cardOnly', { amount: money(moneyBack) })}</p>}
      {moneyBack > 0 && !isFixedCard && (
        <RefundPartsField context={context} moneyBack={moneyBack} rows={rows} problem={problem} onChange={onChange} />
      )}
    </>
  );
}

export default function CreditNoteModal({ props, isTop, stacked, onClose }: ModalComponentProps) {
  const { t } = useTranslation();

  const resultId = String(props.resultId ?? '');
  const remaining = Number(props.remaining ?? 0);
  const invoiceTotal = Number(props.invoiceTotal ?? remaining);
  const docnum = String(props.docnum ?? '');
  const customer = String(props.customer ?? '');
  /** Set when earlier credits have already come off this invoice. */
  const alreadyCredited = round2(invoiceTotal - remaining);

  const vatRate = Number(props.vatRate ?? 0);

  /** What the card that paid this bill can still take back — 0 when it was
   *  not paid by a card the provider charged. */
  const cardLeft = Number(props.cardRefundable ?? 0);
  const cardLast4 = props.cardLast4 ? String(props.cardLast4) : '';
  /** A refund on that card has no clear answer yet: none can start. */
  const cardUnresolved = props.cardUnresolved === true;
  const [toCard, setToCard] = useState(cardLeft > 0 && !cardUnresolved);

  const [amount, setAmount] = useState(String(remaining));
  const [reason, setReason] = useState('');
  /** Null while the user did not change the rows: then they follow the amount. */
  const [editedRows, setEditedRows] = useState<RefundRow[] | null>(null);
  const refundContext: RefundContext = readRefundContext(props.refundOwed, props.refundCapacities);

  const typed = Number(String(amount).replace(',', '.'));
  const valid = Number.isFinite(typed) && typed > 0 && round2(typed) <= remaining;
  const full = valid && round2(typed) >= remaining;

  /* What is handed back is exactly what was typed: the credit line is sent
     VAT-inclusive and the provider takes the VAT out of it, so every sum to
     the agora can be issued (it used to snap — ₪10 became ₪9.99). */
  const credited = round2(typed);
  void vatRate; // the document's rate: the server prices the line with it

  /**
   * The parts depend on the amount: on a tax invoice, a credit first lowers the debt,
   * and each method gets back up to what it paid.
   */
  const refundAmount: number = valid ? credited : remaining;
  const refundRows: RefundRow[] = editedRows ?? rowsFromParts(defaultMoneyParts(refundContext, refundAmount));
  const moneyParts: RefundPart[] = partsFromRows(refundRows);
  const refundProblem: RefundProblem | null = moneyPartsProblem(refundContext, refundAmount, moneyParts);
  const isToCard: boolean = toCard && cardLeft > 0;
  const canSubmit: boolean = valid && refundProblem === null;

  const answer = (value: CreditNoteAnswer | null) => {
    settleModal(resultId, value);
    onClose();
  };

  const submit = () => {
    if (canSubmit) {
      answer({
        amount: credited,
        reason: reason.trim(),
        refundToCard: isToCard,
        refundParts: allRefundParts(refundContext, credited, moneyParts),
      });
    }
  };

  return (
    <Modal
      title="credit.title"
      size="sm"
      isTop={isTop}
      stacked={stacked}
      onClose={() => answer(null)}
      actions={
        <>
          {/* Focus starts on Cancel, as it does for issuing: Enter must not
              hand a customer money by itself. */}
          <Button data-autofocus onClick={() => answer(null)}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!canSubmit} onClick={submit}>
            <IconDoc /> {t(toCard && cardLeft > 0 ? 'credit.confirmRefund' : 'credit.confirm')}
          </Button>
        </>
      }
    >
      <p>{t('credit.body', { docnum, customer, total: money(invoiceTotal) })}</p>

      {alreadyCredited > 0 && (
        <p>{t('credit.alreadyCredited', { credited: money(alreadyCredited), remaining: money(remaining) })}</p>
      )}

      <TextField
        label="credit.amount"
        hint="credit.amountHint"
        inputMode="decimal"
        autoFocus
        value={amount}
        error={amount.trim() !== '' && !valid ? t('credit.tooMuch', { remaining: money(remaining) }) : undefined}
        onChange={(e) => {
          /**
           * A new amount makes new default rows. Rows for the old amount do not add up any more.
           */
          setAmount(e.target.value);
          setEditedRows(null);
        }}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
      />

      <TextField
        label="credit.reason"
        hint="credit.reasonHint"
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } }}
      />

      {/* Money back to the card, before the document. */}
      {cardLeft > 0 && (
        <>
          <CheckboxField
            label="credit.toCard"
            labelValues={{ last4: cardLast4 ? `****${cardLast4}` : '' }}
            checked={toCard}
            disabled={cardUnresolved}
            onChange={(e) => setToCard(e.target.checked)}
          />
          {cardUnresolved && <p>{t('credit.cardUnresolved')}</p>}
          {toCard && valid && (
            <p>
              {t('credit.willRefund', { amount: money(Math.min(credited, cardLeft)) })}
              {credited > cardLeft && ` ${t('credit.restOtherwise', { rest: money(round2(credited - cardLeft)) })}`}
            </p>
          )}
        </>
      )}


      <RefundSection
        context={refundContext}
        amount={refundAmount}
        rows={refundRows}
        isEdited={editedRows !== null}
        problem={refundProblem}
        onChange={setEditedRows}
      />

      {/* What the button is about to do, in the words of what changes: one of
          these leaves a live invoice behind and the other does not. */}
      {valid && <p>{full ? t('credit.willVoid') : t('credit.willReduce', { left: money(round2(remaining - credited)) })}</p>}
    </Modal>
  );
}

const round2 = (n: number) => Math.round(n * 100) / 100;
