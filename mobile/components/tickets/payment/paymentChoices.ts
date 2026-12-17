/**
 * The ways a customer pays at the counter, as the phone offers them.
 * The codes are the codes that the database stores (packages/shared/src/payment.ts).
 * The open charge is not a payment: the ticket closes with a balance to collect.
 *
 * A card is not on the list. At a garage with a clearing provider the card is
 * charged for real, on the web. At a garage without one the card is recorded
 * on the web too, so that one screen owns every card payment.
 */

import type { PayMethod } from '@garage/shared';
import { PaymentMode } from './paymentPlan';

export enum PaymentChoice {
  Cash = 'cash',
  Bit = 'bit',
  BankTransfer = 'bank_transfer',
  Cheque = 'cheque',
  OpenCharge = 'open',
}

export interface PaymentChoiceInfo {
  choice: PaymentChoice;
  /** The stored code. Null for the open charge. */
  method: PayMethod | null;
  /** The key of the label. The same key as every other screen that names a method. */
  labelKey: string;
  /** The key of the one-line explanation. */
  hintKey: string;
  /** The key of the label of the reference field. Absent when the method asks for none. */
  referenceKey?: string;
  icon: string;
}

export const PAYMENT_CHOICES: readonly PaymentChoiceInfo[] = [
  {
    choice: PaymentChoice.Cash,
    method: 'cash',
    labelKey: 'payMethods.cash',
    hintKey: 'payment.methods.cashHint',
    icon: '💵',
  },
  {
    choice: PaymentChoice.Bit,
    method: 'bit',
    labelKey: 'payMethods.bit',
    hintKey: 'payment.methods.bitHint',
    referenceKey: 'payment.methods.reference',
    icon: '📱',
  },
  {
    choice: PaymentChoice.BankTransfer,
    method: 'bank_transfer',
    labelKey: 'payMethods.bank_transfer',
    hintKey: 'payment.methods.transferHint',
    referenceKey: 'payment.methods.reference',
    icon: '🏦',
  },
  {
    choice: PaymentChoice.Cheque,
    method: 'cheque',
    labelKey: 'payMethods.cheque',
    hintKey: 'payment.methods.chequeHint',
    referenceKey: 'payment.methods.chequeRef',
    icon: '🧾',
  },
  {
    choice: PaymentChoice.OpenCharge,
    method: null,
    labelKey: 'payment.methods.open',
    hintKey: 'payment.methods.openHint',
    icon: '🕓',
  },
];

/** Collecting on a bill never offers the open charge: the bill exists, and the balance is already open. */
export function choicesFor(mode: PaymentMode): readonly PaymentChoiceInfo[] {
  if (mode === PaymentMode.Collect) {
    return PAYMENT_CHOICES.filter((info: PaymentChoiceInfo): boolean => info.method !== null);
  }

  return PAYMENT_CHOICES;
}

/** The choice by its id, or null. */
export function choiceInfo(choice: PaymentChoice | null): PaymentChoiceInfo | null {
  return PAYMENT_CHOICES.find((info: PaymentChoiceInfo): boolean => info.choice === choice) ?? null;
}
