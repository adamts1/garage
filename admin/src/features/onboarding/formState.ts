/**
 * This file holds the onboarding form and its conversion to the server input.
 * The form keeps each number as text, because the person types it.
 * The conversion is pure and has tests. For example, it changes "18" to 0.18.
 */

import type {
  BookkeepingSoftware,
  EnvId,
  InvoiceDocType,
  Letterhead,
  OnboardingInput,
} from '../../api/types';

/**
 * The card payment setup that the person selects for the new garage.
 */
export enum PaymentsMode {
  /** The garage has no card settings. */
  None = 'none',
  /** The garage takes the card on its own terminal and records the payment by hand. */
  Installments = 'installments',
  /** The garage uses connected Pelecard clearing. */
  Pelecard = 'pelecard',
}

export type LetterheadForm = Record<keyof Letterhead, string>;

export interface OnboardingForm {
  env: EnvId;
  confirmEnv: string;

  name: string;
  /** The modules of the new business. At least one is on. */
  hasMechanics: boolean;
  hasBodyShop: boolean;
  letterhead: LetterheadForm;
  seedCatalog: boolean;

  email: string;
  password: string;

  invoicingOn: boolean;
  cid: string;
  token: string;
  vatPercent: string;
  docType: InvoiceDocType;
  invoicingActive: boolean;

  software: BookkeepingSoftware | '';
  accountantEmail: string;

  paymentsMode: PaymentsMode;
  terminal: string;
  terminalUser: string;
  terminalPassword: string;
  shopNo: string;
  maxInstallments: string;
  installmentsMin: string;
  paymentsActive: boolean;
  allowTestTerminal: boolean;
  realTerminal: boolean;
}

export function emptyLetterhead(): LetterheadForm {
  return {
    printName: '',
    motto: '',
    services: '',
    address: '',
    phone: '',
    fax: '',
    licenseNo: '',
    taxId: '',
  };
}

export function emptyForm(env: EnvId = 'staging'): OnboardingForm {
  return {
    env,
    confirmEnv: '',
    name: '',
    hasMechanics: true,
    hasBodyShop: false,
    letterhead: emptyLetterhead(),
    seedCatalog: false,
    email: '',
    password: '',
    invoicingOn: false,
    cid: '',
    token: '',
    vatPercent: '18',
    docType: 'invoice_receipt',
    invoicingActive: true,
    software: '',
    accountantEmail: '',
    paymentsMode: PaymentsMode.None,
    terminal: '',
    terminalUser: '',
    terminalPassword: '',
    shopNo: '',
    maxInstallments: '12',
    installmentsMin: '0',
    paymentsActive: false,
    allowTestTerminal: false,
    realTerminal: false,
  };
}

/**
 * Reads a number that the person typed.
 * Empty text gives NaN, and the validation refuses NaN.
 */
function parseTypedNumber(typedText: string): number {
  if (typedText.trim() === '') {
    return Number.NaN;
  }
  return Number(typedText);
}

/**
 * Changes a VAT percent to a fraction. For example, "17.5" becomes 0.175.
 * The rounding removes floating-point noise.
 */
function vatPercentToRate(vatPercent: string): number {
  return Math.round(parseTypedNumber(vatPercent) * 100) / 10000;
}

/**
 * A new garage has no letterhead to keep.
 * Thus the result does not include an empty field. An empty field is not a "clear it" command.
 */
function filledLetterhead(letterheadForm: LetterheadForm): Partial<Letterhead> {
  const letterhead: Partial<Letterhead> = {};
  const fields = Object.entries(letterheadForm) as [keyof Letterhead, string][];

  for (const [fieldName, fieldValue] of fields) {
    const trimmedValue: string = fieldValue.trim();
    if (trimmedValue) {
      letterhead[fieldName] = trimmedValue;
    }
  }
  return letterhead;
}

function invoicingInput(form: OnboardingForm): OnboardingInput['invoicing'] {
  if (!form.invoicingOn) {
    return null;
  }
  return {
    provider: 'icount',
    cid: form.cid.trim(),
    token: form.token.trim(),
    vatRate: vatPercentToRate(form.vatPercent),
    docType: form.docType,
    active: form.invoicingActive,
  };
}

/**
 * Bookkeeping is a part of the invoicing section.
 * If invoicing is off, the result has no bookkeeping, although the fields can have text.
 */
function bookkeepingInput(form: OnboardingForm): OnboardingInput['bookkeeping'] {
  const accountantEmail: string = form.accountantEmail.trim();
  const isBookkeepingGiven: boolean = form.invoicingOn && Boolean(form.software || accountantEmail);

  if (!isBookkeepingGiven) {
    return null;
  }
  return {
    software: form.software || null,
    accountantEmail,
  };
}

/**
 * Only the Pelecard mode sends the terminal credentials, the shop number and the "active" flag.
 * The installments mode sends only the installment limits.
 */
function paymentsInput(form: OnboardingForm): OnboardingInput['payments'] {
  if (form.paymentsMode === PaymentsMode.None) {
    return null;
  }

  const isPelecard: boolean = form.paymentsMode === PaymentsMode.Pelecard;

  return {
    credentials: isPelecard
      ? {
          terminal: form.terminal.trim(),
          user: form.terminalUser.trim(),
          password: form.terminalPassword,
        }
      : null,
    shopNo: isPelecard ? form.shopNo.trim() : '',
    maxInstallments: parseTypedNumber(form.maxInstallments),
    installmentsMin: parseTypedNumber(form.installmentsMin),
    active: isPelecard && form.paymentsActive,
    allowTestTerminal: form.allowTestTerminal,
    realTerminal: form.realTerminal,
  };
}

export function toInput(form: OnboardingForm): OnboardingInput {
  return {
    env: form.env,
    confirmEnv: form.confirmEnv,
    garage: {
      name: form.name.trim(),
      modules: {
        hasMechanics: form.hasMechanics,
        hasBodyShop: form.hasBodyShop,
      },
      letterhead: filledLetterhead(form.letterhead),
      seedCatalog: form.seedCatalog,
    },
    admin: {
      email: form.email.trim(),
      password: form.password,
    },
    invoicing: invoicingInput(form),
    bookkeeping: bookkeepingInput(form),
    payments: paymentsInput(form),
  };
}
