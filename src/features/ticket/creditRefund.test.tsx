// @vitest-environment jsdom

/* The credit dialog, for a bill paid by a card the clearing provider charged.
 *
 * Pinned: the refund to the card is offered and ticked; it is never more than
 * the card can still take back, and the dialog says how much has to go back
 * some other way; and while an earlier refund has no clear answer, no new one
 * can be asked for from here. */

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ModalProps } from '../../store/modalSlice';

const settleModal = vi.fn();
vi.mock('../../store/useModalResult', () => ({
  settleModal: (...args: unknown[]) => settleModal(...args),
}));

await import('../../i18n');
const { default: CreditNoteModal } = await import('./CreditNoteModal');

/**
 * The bill was paid by card for its full total, as the callers tell the dialog.
 */
const CARD_PAID = { refundOwed: 0, refundCapacities: { card: 1180 } };

const open = (extra: ModalProps = {}) =>
  render(
    <CreditNoteModal
      id="m1"
      isTop
      stacked={false}
      onClose={() => {}}
      props={{ resultId: 'r1', remaining: 1180, invoiceTotal: 1180, docnum: '20451', customer: 'דנה', vatRate: 0.18, ...CARD_PAID, ...extra }}
    />,
  );

const box = () => screen.getByRole('checkbox') as HTMLInputElement;

afterEach(() => {
  cleanup();
  settleModal.mockClear();
});

describe('crediting a bill paid by card', () => {
  it('offers the refund to the card, ticked', () => {
    open({ cardRefundable: 1180, cardLast4: '0772' });
    expect(box().checked).toBe(true);
    expect(screen.getByText(/החזר לכרטיס האשראי \*\*\*\*0772/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /החזר לכרטיס והפק חשבונית זיכוי/ })).toBeTruthy();
  });

  it('returns no more than the card can take, and puts the rest on another row', () => {
    open({ cardRefundable: 500, cardLast4: '0772' });
    expect(screen.getByText(/יוחזרו ₪500.00 לכרטיס/)).toBeTruthy();

    const amounts: HTMLInputElement[] = screen.getAllByLabelText('סכום להחזר') as HTMLInputElement[];
    expect(amounts.map((input) => input.value)).toEqual(['500', '680']);
  });

  /**
   * The card gets back exactly its row. The server refunds that amount and nothing more.
   */
  it('refunds to the card exactly the card row', () => {
    open({
      cardRefundable: 590,
      cardLast4: '0772',
      refundCapacities: {
        card: 590,
        cash: 590,
      },
    });
    const amounts: HTMLElement[] = screen.getAllByLabelText('סכום להחזר');

    fireEvent.change(amounts[0], { target: { value: '300' } });
    fireEvent.change(amounts[1], { target: { value: '880' } });
    expect(screen.getByText(/יוחזרו ₪300.00 לכרטיס/)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /החזר לכרטיס והפק חשבונית זיכוי/ }));

    expect(settleModal).toHaveBeenCalledWith('r1', {
      amount: 1180,
      reason: '',
      refundToCard: true,
      refundParts: [
        { method: 'card', amount: 300 },
        { method: 'cash', amount: 880 },
      ],
    });
  });

  it('refuses more to the card than the card can still take back', () => {
    open({
      cardRefundable: 590,
      cardLast4: '0772',
      refundCapacities: {
        card: 590,
        cash: 590,
      },
    });
    const amounts: HTMLElement[] = screen.getAllByLabelText('סכום להחזר');

    fireEvent.change(amounts[0], { target: { value: '1180' } });
    fireEvent.click(screen.getAllByLabelText('הסר שורה')[1]);

    expect(screen.getByText(/אי אפשר להחזיר לכרטיס האשראי יותר מ-₪590.00/)).toBeTruthy();
    expect((screen.getByRole('button', { name: /החזר לכרטיס והפק חשבונית זיכוי/ }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('can be unticked — the customer took the money back in cash', () => {
    open({ cardRefundable: 1180, cardLast4: '0772' });
    fireEvent.click(box());
    expect(box().checked).toBe(false);
    expect(screen.getByRole('button', { name: /^הפק חשבונית זיכוי$/ })).toBeTruthy();
  });

  it('offers nothing while an earlier refund has no clear answer', () => {
    open({ cardRefundable: 1180, cardLast4: '0772', cardUnresolved: true });
    expect(box().checked).toBe(false);
    expect(box().disabled).toBe(true);
    expect(screen.getByText(/החזר קודם לכרטיס הזה עדיין לא אושר/)).toBeTruthy();
  });

  it('offers no refund for a bill not paid by such a card', () => {
    open();
    expect(screen.queryByRole('checkbox')).toBeNull();
  });
});
