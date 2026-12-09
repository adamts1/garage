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
import type { ModalProps } from '../../store/modalSlice';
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
 * The capacities go as a map of method to amount, because the modal store
 * accepts only one level of plain values.
 */
export function refundDialogProps(context: RefundContext): ModalProps {
  const capacities: Record<string, number> = {};

  for (const capacity of context.capacities) {
    capacities[capacity.method] = capacity.amount;
  }

  return {
    refundOwed: context.owed,
    refundCapacities: capacities,
  };
}

/** Reads the refund context from the dialog properties. The largest capacity comes first. */
function readRefundContext(owed: unknown, capacities: unknown): RefundContext {
  const entries: [string, unknown][] = typeof capacities === 'object' && capacities !== null
    ? Object.entries(capacities)
    : [];

  const list: MethodCapacity[] = entries.flatMap(([raw, amount]) => {
    const method: PayMethod | null = payMethod(raw);

    return method === null || typeof amount !== 'number' ? [] : [{ method, amount }];
  });

  return {
    owed: Number(owed ?? 0),
    capacities: list.sort((first, second) => second.amount - first.amount),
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
  const isToCard: boolean = toCard && cardLeft > 0;

  /**
   * The automatic refund goes to one card, through the clearing provider.
   * Thus the card rows also cannot be more than that card can still take back.
   */
  const effectiveContext: RefundContext = isToCard ? withCardLimit(refundContext, cardLeft) : refundContext;
  const refundRows: RefundRow[] = editedRows ?? rowsFromParts(defaultMoneyParts(effectiveContext, refundAmount));
  const moneyParts: RefundPart[] = partsFromRows(refundRows);
  const refundProblem: RefundProblem | null = moneyPartsProblem(effectiveContext, refundAmount, moneyParts);

  /**
   * The server gives back to the card exactly the card rows, and nothing more.
   * Without a card row there is no automatic refund.
   */
  const cardInRows: number = round2(moneyParts
    .filter((part) => part.method === 'card')
    .reduce((sum, part) => sum + part.amount, 0));
  const isRefundingCard: boolean = isToCard && cardInRows > 0;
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
        refundToCard: isRefundingCard,
        refundParts: allRefundParts(effectiveContext, credited, moneyParts),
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
            <IconDoc /> {t(isRefundingCard ? 'credit.confirmRefund' : 'credit.confirm')}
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
          {isRefundingCard && valid && refundProblem === null && (
            <p>{t('credit.willRefund', { amount: money(cardInRows) })}</p>
          )}
        </>
      )}


      <RefundSection
        context={effectiveContext}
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

/** Gives the context with the card capacity lowered to `limit`. */
function withCardLimit(context: RefundContext, limit: number): RefundContext {
  return {
    ...context,
    capacities: context.capacities.map((capacity) => (
      capacity.method === 'card' ? { ...capacity, amount: Math.min(capacity.amount, limit) } : capacity
    )),
  };
}
