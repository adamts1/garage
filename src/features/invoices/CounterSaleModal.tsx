/* Issuing a document with no work order behind it — a counter sale.
 *
 * Every other bill in this system is derived: a ticket has works, a work has a
 * price only an admin could set, and the invoice is what those add up to. Here
 * the amounts are typed, which makes this the one screen where somebody decides
 * what a customer is charged in the moment. Two things follow from that, and
 * both are deliberate:
 *
 *   * It is admin-only, enforced in the Edge Function rather than here — a
 *     hidden button is a preference, not a rule.
 *
 *   * The idempotency key is minted when the dialog OPENS. Every press of this
 *     dialog's button carries the same one, so a slow request and a second
 *     click produce one tax document instead of two legal numbers that then
 *     need crediting back.
 *
 *   * A sale that was not issued is not lost with the dialog: issue-invoice
 *     keeps it on its attempt, and the documents page lists it. Issuing it
 *     again opens this dialog with `resume` — the stored sale and ITS key — so
 *     the lock still knows it is the same sale (20261202090000).
 *
 * Lines come from the garage's own parts catalogue where possible: a counter
 * sale is usually a part off the shelf, and picking it brings its real price
 * rather than one typed from memory. A free line is there for everything else.
 */

import {
  addressLabel, cardPaymentsActive, DEFAULT_CARD_SETTINGS, errorMessage, installmentsAllowed, issueStandaloneInvoice,
  money, PAY_METHODS, VAT,
  type CardSettings, type Invoice, type PartDef, type StandaloneCard, type StandaloneInvoiceInput, type StandaloneLine,
} from '@garage/shared';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { Field } from '../../components/Field';
import { decimalDefaults } from '../../components/Table/RowControls';
import Modal from '../../components/Modal/Modal';
import type { ModalComponentProps } from '../../components/Modal/types';
import { IconBox, IconDoc, IconInfo, IconSearch, IconTrash } from '../../icons';
import { payMethodLabel } from '../../lib/payMethodLabel';
import { printInvoice, warnIfBlocked } from '../../lib/print';
import { showError, showErrorKey, showSuccess, useAppDispatch } from '../../store';
import { settleModal } from '../../store/useModalResult';
import { usePickPart } from '../works/usePickers';
import styles from './CounterSaleModal.module.css';
import { useCounterSaleLookup, type LookupField, type LookupOption } from './counterSaleLookup';
import { billSaleRows, type BilledSale, type SaleRow } from './lineVat';
import { SaleCustomerResult, saveSaleCustomer } from './saveSaleCustomer';

/** What the dialog hands back. Null when it was dismissed. */
export interface CounterSale {
  idempotencyKey: string;
  customerName: string;
  customerIdNumber: string;
  customerPhone: string;
  customerAddress: string;
  /** The car the sale was for. Required here (2026-11-11): the garage's
   *  documents name a car, and a counter sale is still a sale for one. */
  plate: string;
  /** "טויוטה קורולה 2019" — optional, filled from the car on file. */
  car: string;
  docType: 'invoice_receipt' | 'tax_invoice';
  payMethod: string | null;
  /** Only with payMethod 'card', and only what was typed. */
  card: StandaloneCard | null;
  lines: StandaloneLine[];
}

interface Row extends Omit<StandaloneLine, 'qty'> {
  /** Local only — React needs a stable key and a sku is not always there. */
  uid: string;
  sku: string | null;
  /** As typed. Starts blank (2026-11-15, as on the expense form): nothing is
   *  pre-filled that nobody chose. A described line with no quantity holds
   *  the issue button rather than being dropped from the document. */
  qty: string;
  /**
   * כולל מע״מ for this line only, as on a work card.
   * The price on the line is then the price that the customer pays, with VAT.
   */
  isInclVat: boolean;
}

const blank = (uid: string, isInclVat: boolean = false): Row => ({
  uid,
  sku: null,
  desc: '',
  qty: '',
  unit_price: 0,
  isInclVat,
});

/**
 * The catalogue holds prices before VAT. When the VAT mode of a catalogue line
 * changes, its price changes with it. Else a price before VAT is read as a
 * price with VAT. A line typed by hand keeps its price: the person chose it.
 */
function withVatMode(row: Row, isInclVat: boolean): Row {
  if (row.isInclVat === isInclVat) {
    return row;
  }
  if (!row.sku) {
    return { ...row, isInclVat };
  }
  const unitPrice: number = isInclVat ? round2(row.unit_price * (1 + VAT)) : round2(row.unit_price / (1 + VAT));
  return { ...row, isInclVat, unit_price: unitPrice };
}

const qtyOf = (r: Row) => Number(r.qty) || 0;

const round2 = (n: number) => Math.round(n * 100) / 100;

/** The car's name as a ticket stores it, or '' when nothing is on file. */
const carName = (v: { manufacturer: string | null; model: string | null; year: string | null }) =>
  [v.manufacturer, v.model, v.year].filter(Boolean).join(' ');

/* PAY_METHODS is imported from the shared vocabulary rather than retyped: a
   code this dialog offers that payment.ts has never heard of would be written
   straight onto a real document. */

export default function CounterSaleModal({ props, isTop, stacked, onClose }: ModalComponentProps) {
  const { t } = useTranslation();
  const pickPart = usePickPart();
  const resultId = String(props.resultId ?? '');
  /* A stored sale being issued again (see the note at the top), as JSON —
     modal props are flat. Read once: the form is the user's from then on. */
  const [resume] = useState<StandaloneInvoiceInput | null>(() => {
    try { return typeof props.resume === 'string' ? JSON.parse(props.resume) : null; } catch { return null; }
  });

  /* Minted once, on mount — or the stored sale's own. See the note at the
     top: this is the whole guard against a second legal number. */
  const [idempotencyKey] = useState(() => resume?.idempotencyKey ?? crypto.randomUUID());
  const [seq, setSeq] = useState(() => (resume?.lines.length ?? 0) + 1);

  const [customerName, setCustomerName] = useState(resume?.customerName ?? '');
  const [customerIdNumber, setCustomerIdNumber] = useState(resume?.customerIdNumber ?? '');
  const [customerPhone, setCustomerPhone] = useState(resume?.customerPhone ?? '');
  const [customerAddress, setCustomerAddress] = useState(resume?.customerAddress ?? '');
  const [plate, setPlate] = useState(resume?.vehiclePlate ?? '');
  const [car, setCar] = useState(resume?.vehicleCar ?? '');
  const [docType, setDocType] = useState<CounterSale['docType']>(resume?.docType ?? 'invoice_receipt');
  const [payMethod, setPayMethod] = useState<string>(resume?.payMethod ?? 'cash');
  /* A card taken on the garage's own terminal (2026-12-03), as the close
     dialog takes one: installments, its last four digits and the approval
     number off the slip, all optional, all printed on the receipt. */
  const [installments, setInstallments] = useState(resume?.card?.installments ?? 1);
  const [cardLast4, setCardLast4] = useState(resume?.card?.cardLast4 ?? '');
  const [approval, setApproval] = useState(resume?.card?.approvalNumber ?? '');
  /* The garage's installment limits. A failed read leaves the defaults: here
     they only bound a number printed on the receipt, nothing is charged. */
  const [cardSettings, setCardSettings] = useState<CardSettings>(DEFAULT_CARD_SETTINGS);
  useEffect(() => {
    let live = true;
    cardPaymentsActive().then((s) => { if (live) setCardSettings(s); }, () => {});
    return () => { live = false; };
  }, []);
  /* A stored sale's lines are pre-VAT, as they were sent: כולל מע״מ starts
     off for them, which is what reproduces the same document. */
  const [rows, setRows] = useState<Row[]>(() => (resume?.lines.length
    ? resume.lines.map((l, i) => ({
      uid: `r${i}`,
      sku: null,
      desc: l.desc,
      qty: String(l.qty),
      unit_price: l.unit_price,
      isInclVat: false,
    }))
    : [blank('r0')]));

  /**
   * The option under the table marks all lines at once.
   * A new line takes the mode of the lines when all of them have the same mode.
   */
  const isAllInclVat: boolean = rows.every((row: Row) => row.isInclVat);
  const isSomeInclVat: boolean = rows.some((row: Row) => row.isInclVat);

  /* The field being typed in, whose suggestions are showing. Set by typing,
     not by focus, so tabbing through a filled form opens nothing. */
  const [looking, setLooking] = useState<LookupField | null>(null);
  const [search, setSearch] = useState('');
  const nameRef = useRef<HTMLInputElement>(null);
  const lookupQuery = looking === 'any' ? search
    : looking === 'name' ? customerName : looking === 'phone' ? customerPhone : plate;
  const options = useCounterSaleLookup(looking, lookupQuery);

  /* Fills what is on file and leaves what is not: a customer with no ת״ז on
     record must not wipe one typed a moment ago. The plate comes only with a
     car — a customer without one keeps whatever plate is in the box. */
  const fillFrom = ({ customer: c, vehicle: v }: LookupOption) => {
    setCustomerName(c.name);
    if (c.phone) setCustomerPhone(c.phone);
    if (c.id_number) setCustomerIdNumber(c.id_number);
    const address = addressLabel({ address: c.address ?? undefined, city: c.city ?? undefined });
    if (address) setCustomerAddress(address);
    if (v) { setPlate(v.plate); setCar(carName(v)); }
    setSearch('');
    setLooking(null);
  };

  /* A customer not on file: the fields start empty, and the search with them. */
  const newCustomer = () => {
    setCustomerName(''); setCustomerPhone(''); setCustomerIdNumber('');
    setCustomerAddress(''); setPlate(''); setCar(''); setSearch(''); setLooking(null);
    nameRef.current?.focus();
  };

  const lookup = (field: LookupField, value: string, set: (v: string) => void, extra: object = {}) => ({
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => { set(e.target.value); setLooking(field); },
    /* Delayed, or the blur lands before the click on a suggestion. */
    onBlur: () => setTimeout(() => setLooking((f) => (f === field ? null : f)), 150),
    onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Escape' && looking) { e.stopPropagation(); setLooking(null); } },
    autoComplete: 'off',
    ...extra,
  });

  const suggestions = (field: LookupField) =>
    looking === field && options.length > 0 ? (
      <ul className={styles.suggestions} role="listbox">
        {options.map((o) => (
          <li key={o.key}>
            <button type="button" role="option" aria-selected={false}
              onMouseDown={(e) => e.preventDefault()} onClick={() => fillFrom(o)}>
              <span className={styles.suggestName}>
                {o.customer.name}
                {o.vehicle ? <bdi className={styles.suggestPlate}>{o.vehicle.plate}</bdi> : null}
              </span>
              <span className={styles.suggestMeta}>
                {[
                  o.customer.phone,
                  o.vehicle ? [o.vehicle.manufacturer, o.vehicle.model].filter(Boolean).join(' ') : '',
                  o.customer.city,
                ].filter(Boolean).join(' · ')}
              </span>
            </button>
          </li>
        ))}
      </ul>
    ) : null;

  const nextUid = () => {
    const uid = `r${seq}`;
    setSeq((n) => n + 1);
    return uid;
  };

  const patch = (uid: string, over: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.uid === uid ? { ...r, ...over } : r)));

  const setRowInclVat = (uid: string, isInclVat: boolean): void => {
    setRows((current: Row[]) => current.map((row: Row) => (row.uid === uid ? withVatMode(row, isInclVat) : row)));
  };

  const setAllInclVat = (isInclVat: boolean): void => {
    setRows((current: Row[]) => current.map((row: Row) => withVatMode(row, isInclVat)));
  };

  const addFromCatalogue = async () => {
    const parts: PartDef[] | null = await pickPart({ taken: rows.map((r) => r.sku ?? '').filter(Boolean) });
    if (!parts?.length) return;
    setRows((rs) => {
      /* The blank row a fresh dialog starts with is a placeholder, not a line.
         Filling it with the first part beats leaving an empty row above them. */
      const empty = rs.find((r) => !r.desc.trim() && !r.unit_price);
      /* nextUid() reads `seq` from this render, so calling it once per part
         would hand every one the same key. Numbered off it in one go instead. */
      const lines: Row[] = parts.map((part, i) => ({
        uid: i === 0 && empty ? empty.uid : `r${seq + i}`,
        /* The catalogue holds pre-VAT prices; with כולל מע״מ on, the line
           shows what the customer pays for it. */
        sku: part.sku, desc: part.name, qty: '',
        unit_price: isAllInclVat ? round2(part.price * (1 + VAT)) : part.price,
        isInclVat: isAllInclVat,
      }));
      const [first, ...rest] = lines;
      return empty
        ? [...rs.map((r) => (r.uid === empty.uid ? first : r)), ...rest]
        : [...rs, ...lines];
    });
    setSeq((n) => n + parts.length);
  };

  const priced = rows.filter((r) => r.desc.trim() && qtyOf(r) > 0);
  /* Described or priced but no quantity: half a line. Issuing without it
     would bill less than what is on the screen. */
  const missingQty = rows.some((r) => (r.desc.trim() || r.unit_price) && !(qtyOf(r) > 0));
  const saleRows: SaleRow[] = priced.map((row: Row) => ({
    uid: row.uid,
    desc: row.desc.trim(),
    qty: qtyOf(row),
    unit_price: row.unit_price,
    isInclVat: row.isInclVat,
  }));
  /**
   * The document gets prices before VAT. The marked lines are converted and
   * the unmarked lines stay as typed (lineVat.ts).
   */
  const billed: BilledSale = billSaleRows(saleRows);
  const subtotal: number = billed.subtotal;
  const canIssue = Boolean(customerName.trim()) && priced.length > 0 && subtotal > 0 && !missingQty;

  /* The dialog issues the document itself and closes only once it exists.
     Issuing is a round trip to the provider that can take seconds: until it
     answers, the button spins and nothing can be changed or dismissed. If it
     fails, the form is still here — with the same idempotency key, so trying
     again cannot buy a second legal number. Settles with the issued Invoice,
     or null when dismissed. */
  const dispatch = useAppDispatch();
  const [issuing, setIssuing] = useState(false);

  const answer = (value: Invoice | null) => {
    settleModal(resultId, value);
    onClose();
  };

  const dismiss = () => { if (!issuing) answer(null); };

  /**
   * The document exists at this point. Thus an error here only shows a
   * message: it must not show the issue as failed.
   */
  const saveCustomerOf = async (sale: CounterSale): Promise<void> => {
    try {
      const result: SaleCustomerResult = await saveSaleCustomer({
        name: sale.customerName,
        phone: sale.customerPhone,
        idNumber: sale.customerIdNumber,
        address: sale.customerAddress,
      });
      if (result === SaleCustomerResult.Created) {
        dispatch(showSuccess('counterSale.customerSaved', { name: sale.customerName }));
      }
    } catch {
      dispatch(showErrorKey('counterSale.customerNotSaved', { name: sale.customerName }));
    }
  };

  const issue = async () => {
    if (issuing || !canIssue || last4Bad) return;
    const sale = result();
    setIssuing(true);
    try {
      const inv = await issueStandaloneInvoice({
        idempotencyKey: sale.idempotencyKey,
        customerName: sale.customerName,
        customerIdNumber: sale.customerIdNumber || null,
        customerPhone: sale.customerPhone || null,
        customerAddress: sale.customerAddress || null,
        vehiclePlate: sale.plate || null,
        vehicleCar: sale.car || null,
        docType: sale.docType,
        payMethod: sale.payMethod,
        card: sale.card,
        lines: sale.lines,
      });
      await saveCustomerOf(sale);
      answer(inv);
    } catch (e) {
      /* No answer from the provider: this sale may exist there now. It is on
         the documents page's list of sales not issued, to be checked and
         settled — the dialog closes rather than offer a button that is
         refused until then. Any other failure leaves the form to retry. */
      if (errorMessage(e).includes('billing_needs_check')) {
        dispatch(showErrorKey('counterSale.needsCheck'));
        answer(null);
        return;
      }
      dispatch(showError(e));
      setIssuing(false);
    }
  };

  const vatAmount: number = billed.vat;
  const total: number = billed.total;
  const byCard = docType === 'invoice_receipt' && payMethod === 'card';
  const maxPlan = byCard ? installmentsAllowed(cardSettings, total) : 1;
  const plan = Math.min(installments, maxPlan);
  /* Half-typed digits are held, not dropped: the receipt would print less
     than what is on screen. Empty is fine — every field is optional. */
  const last4Bad = byCard && cardLast4 !== '' && !/^\d{4}$/.test(cardLast4);
  const card = (): StandaloneCard | null => {
    if (!byCard) return null;
    const c: StandaloneCard = {
      ...(plan > 1 ? { installments: plan } : {}),
      ...(cardLast4 ? { cardLast4 } : {}),
      ...(approval.trim() ? { approvalNumber: approval.trim() } : {}),
    };
    return Object.keys(c).length ? c : null;
  };
  const result = (): CounterSale => ({
    idempotencyKey,
    customerName: customerName.trim(),
    customerIdNumber: customerIdNumber.trim(),
    customerPhone: customerPhone.trim(),
    customerAddress: customerAddress.trim(),
    plate: plate.trim(),
    car: car.trim(),
    docType,
    payMethod: docType === 'invoice_receipt' ? payMethod : null,
    card: card(),
    lines: billed.lines,
  });

  /* The document as it would print, before it exists. Marked a preview on
     every part of the page (printInvoice's draft mode), and with the build's
     VAT rate — the provider's own rate decides the real one. */
  const preview = () => {
    const sale = result();
    const now = new Date().toISOString();
    const vat = vatAmount;
    warnIfBlocked(printInvoice({
      id: 'preview', ticketId: null, ticketKey: null, docType: sale.docType, provider: '',
      docnum: '', allocationNumber: null, pdfUrl: null, issuedAt: '',   // not issued: printed as '-'
      customerName: sale.customerName || null, customerIdNumber: sale.customerIdNumber || null,
      customerAddress: sale.customerAddress || null, customerPhone: sale.customerPhone || null,
      lines: sale.lines.map((l) => ({ ...l, line_total: Math.round(l.qty * l.unit_price * 100) / 100 })),
      subtotal, vatRate: VAT, vat, total: Math.round((subtotal + vat) * 100) / 100,
      payMethod: sale.payMethod, payReference: null, payments: null,
      vehicle: sale.plate || sale.car ? { plate: sale.plate || null, car: sale.car || null, km: null, openedAt: null, closedAt: null } : null,
      status: 'issued', cancelledBy: null, creditsInvoiceId: null, paysInvoiceId: null, createdAt: now,
    } as Invoice, { draft: true }));
  };

  return (
    <Modal
      title="counterSale.title"
      subtitle="counterSale.subtitle"
      size="lg"
      isTop={isTop}
      stacked={stacked}
      onClose={dismiss}
      actions={
        <div className={styles.footActions}>
          {/* Focus starts on Cancel, as it does on every dialog here that can
              create a document a credit note is the only way out of. */}
          <Button data-autofocus onClick={dismiss} disabled={issuing}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!canIssue || last4Bad || issuing} aria-busy={issuing} onClick={() => void issue()}>
            {issuing ? (
              <><span className={styles.spinner} aria-hidden /> {t('counterSale.issuing')}</>
            ) : t('counterSale.issueAs', { docType: t(`invoices.docType.${docType}`) })}
          </Button>
        </div>
      }
    >
      <fieldset className={styles.form} disabled={issuing}>
      <div className={styles.docType}>
        <label htmlFor="cs-doc-type">{t('counterSale.fields.docType')}</label>
        <select id="cs-doc-type" className="input" value={docType}
          onChange={(e) => setDocType(e.target.value as CounterSale['docType'])}>
          <option value="invoice_receipt">{t('invoices.docType.invoice_receipt')}</option>
          <option value="tax_invoice">{t('invoices.docType.tax_invoice')}</option>
        </select>
      </div>

      <div className={styles.layout}>
        <div className={styles.main}>
          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h4 className={styles.cardTitle}>{t('counterSale.customer')}</h4>
              <div className={`${styles.lookup} ${styles.search}`}>
                <span className={styles.searchIcon} aria-hidden><IconSearch size={17} /></span>
                <input className="input" type="search"
                  aria-label={t('counterSale.searchPlaceholder')}
                  {...lookup('any', search, setSearch, { placeholder: t('counterSale.searchPlaceholder') })} />
                {suggestions('any')}
              </div>
              <Button size="sm" className={styles.accentBtn} onClick={newCustomer}>
                ＋ {t('counterSale.newCustomer')}
              </Button>
            </div>

            <div className={styles.grid3}>
              <Field label={t('counterSale.fields.name')}>
                <div className={styles.lookup}>
                  <input className="input" ref={nameRef}
                    {...lookup('name', customerName, setCustomerName,
                      { placeholder: t('counterSale.fields.namePlaceholder') })} />
                  {suggestions('name')}
                </div>
              </Field>
              <Field label={t('counterSale.fields.phone')}>
                <div className={styles.lookup}>
                  <input className="input" dir="ltr" inputMode="tel"
                    {...lookup('phone', customerPhone, setCustomerPhone)} />
                  {suggestions('phone')}
                </div>
              </Field>
              <Field label={t('counterSale.fields.idNumber')}>
                <input className="input" dir="ltr" inputMode="numeric"
                  placeholder={t('counterSale.fields.idPlaceholder')}
                  value={customerIdNumber} onChange={(e) => setCustomerIdNumber(e.target.value)} />
              </Field>
            </div>
            <div className={styles.grid3}>
              <Field label={t('counterSale.fields.plate')}>
                <div className={styles.lookup}>
                  <input className="input" dir="ltr" {...lookup('plate', plate, setPlate)} />
                  {suggestions('plate')}
                </div>
              </Field>
              <Field label={t('counterSale.fields.car')}>
                <input className="input" value={car} placeholder={t('counterSale.fields.carPlaceholder')}
                  onChange={(e) => setCar(e.target.value)} />
              </Field>
              <Field label={t('counterSale.fields.address')}>
                <input className="input" value={customerAddress}
                  onChange={(e) => setCustomerAddress(e.target.value)} />
              </Field>
            </div>
          </section>

          <section className={styles.card}>
            <div className={styles.cardHead}>
              <h4 className={styles.cardTitle}>{t('counterSale.lines')}</h4>
              <Button size="sm" className={styles.accentBtn} onClick={() => void addFromCatalogue()}>
                <IconBox /> {t('counterSale.fromCatalogue')}
              </Button>
            </div>

            <div className={styles.table} role="table">
              <div className={`${styles.line} ${styles.lineHead}`} role="row">
                <span role="columnheader">{t('counterSale.fields.desc')}</span>
                <span role="columnheader">{t('counterSale.fields.qty')}</span>
                <span role="columnheader">{t('counterSale.fields.unitPrice')}</span>
                <span role="columnheader">{t('counterSale.fields.lineTotal')}</span>
                <span />
              </div>
              {rows.map((r) => (
                <div className={styles.line} key={r.uid} role="row">
                  <input
                    className={styles.cell}
                    value={r.desc}
                    placeholder={t('counterSale.fields.descPlaceholder')}
                    aria-label={t('counterSale.fields.desc')}
                    onChange={(e) => patch(r.uid, { desc: e.target.value, sku: null })}
                  />
                  <input
                    className={styles.cell} type="number" min={0} {...decimalDefaults('number')} dir="ltr"
                    aria-label={t('counterSale.fields.qty')}
                    value={r.qty}
                    onChange={(e) => patch(r.uid, { qty: e.target.value })}
                  />
                  <div className={styles.priceCell}>
                    <input
                      className={styles.cell} type="number" min={0} {...decimalDefaults('number')} dir="ltr"
                      aria-label={t('counterSale.fields.unitPrice')}
                      value={r.unit_price}
                      onChange={(e) => patch(r.uid, { unit_price: Number(e.target.value) || 0 })}
                    />
                    <button
                      type="button"
                      className={[styles.vatToggle, r.isInclVat && styles.vatToggleOn].filter(Boolean).join(' ')}
                      title={t('works.vatDiscountHint')}
                      aria-label={t('counterSale.lineInclVat')}
                      aria-pressed={r.isInclVat}
                      onClick={() => setRowInclVat(r.uid, !r.isInclVat)}
                    >
                      {t('works.vatDiscount')}
                    </button>
                  </div>
                  <span className={styles.lineTotal}>{money(qtyOf(r) * r.unit_price)}</span>
                  <Button
                    variant="ghostDanger" size="sm"
                    aria-label={t('counterSale.removeLine')}
                    disabled={rows.length === 1}
                    onClick={() => setRows((rs) => rs.filter((x) => x.uid !== r.uid))}
                  >
                    <IconTrash />
                  </Button>
                </div>
              ))}
            </div>

            <div className={styles.tableFoot}>
              <button type="button" className={styles.addRow}
                onClick={() => setRows((rs) => [...rs, blank(nextUid(), isAllInclVat)])}>
                ＋ {t('counterSale.addLine')}
              </button>
              <label className={styles.inclVat}>
                <input
                  type="checkbox"
                  checked={isAllInclVat}
                  /**
                   * Some lines are marked and some are not.
                   * The box then shows a dash, and a click marks all lines.
                   */
                  ref={(input: HTMLInputElement | null) => {
                    if (input) {
                      input.indeterminate = isSomeInclVat && !isAllInclVat;
                    }
                  }}
                  onChange={(event) => setAllInclVat(event.target.checked)}
                />
                {t('counterSale.pricesInclVat')}
              </label>
            </div>
          </section>

          {/* A tax invoice records no payment — the money has not arrived. */}
          {docType === 'invoice_receipt' && (
            <section className={styles.card}>
              <h4 className={styles.cardTitle}>{t('counterSale.payment')}</h4>
              <div className={styles.grid2}>
                <Field label={t('counterSale.fields.payMethod')}>
                  <select className="input" value={payMethod} onChange={(e) => setPayMethod(e.target.value)}>
                    {PAY_METHODS.map((m) => (
                      <option key={m} value={m}>{payMethodLabel(t, m)}</option>
                    ))}
                  </select>
                </Field>
                {/* An invoice-receipt says the whole bill was paid, so the
                    amount is the total — shown, not typed. */}
                <Field label={t('counterSale.fields.received')}>
                  <input className="input" dir="ltr" readOnly tabIndex={-1} value={money(total)} />
                </Field>
              </div>
              {byCard && (
                <div className={styles.grid2}>
                  {maxPlan > 1 && (
                    <Field label="close.installments.label" hint="close.installments.hint">
                      <select className="input" value={String(plan)} onChange={(e) => setInstallments(Number(e.target.value))}>
                        {Array.from({ length: maxPlan }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>
                            {n === 1
                              ? t('close.installments.single')
                              : t('close.installments.option', { count: n, each: money(round2(total / n)) })}
                          </option>
                        ))}
                      </select>
                    </Field>
                  )}
                  <Field label="close.methods.cardRef" hint="close.optional"
                    error={last4Bad ? t('counterSale.last4Invalid') : undefined}>
                    <input className="input" dir="ltr" inputMode="numeric" maxLength={4} value={cardLast4}
                      onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, '').slice(0, 4))} />
                  </Field>
                  <Field label="close.methods.cardApproval" hint="close.optional">
                    <input className="input" dir="ltr" value={approval}
                      onChange={(e) => setApproval(e.target.value.replace(/[^0-9A-Za-z-]/g, '').slice(0, 20))} />
                  </Field>
                </div>
              )}
            </section>
          )}
        </div>

        <aside className={styles.side}>
          <h4 className={styles.cardTitle}>{t('counterSale.summary')}</h4>
          <div className={styles.sumRow}>
            <span>{t('counterSale.subtotal')}</span><b>{money(subtotal)}</b>
          </div>
          {/* The provider adds VAT at the rate configured for this garage, which
              the browser does not hold; the note below says so. */}
          <div className={styles.sumRow}>
            <span>{t('counterSale.vat', { percent: Math.round(VAT * 100) })}</span><b>{money(vatAmount)}</b>
          </div>
          <div className={styles.sumGrand}>
            <span>{t('counterSale.total')}</span><b>{money(total)}</b>
          </div>
          {/* About one total in six cannot be reached once VAT is rounded to
              the agora; said here rather than discovered on the document. */}
          {isSomeInclVat && billed.typedTotal > 0 && billed.total !== billed.typedTotal && (
            <p className={styles.muted} role="note">
              {t('counterSale.inclVatAgora', { typed: money(billed.typedTotal), total: money(billed.total) })}
            </p>
          )}
          {issuing && (
            <div className={styles.issuingNote} role="status" aria-live="polite">
              <span className={styles.spinner} aria-hidden /> {t('counterSale.issuingLong')}
            </div>
          )}
          <Button className={`${styles.accentBtn} ${styles.previewBtn}`} onClick={preview} disabled={priced.length === 0}>
            <IconDoc /> {t('counterSale.preview')}
          </Button>
          <div className={styles.note}>
            <IconInfo size={18} />
            <div>
              <p>{t('counterSale.final')}</p>
              <p className={styles.muted}>{t('counterSale.vatNote')}</p>
            </div>
          </div>
        </aside>
      </div>
      </fieldset>
    </Modal>
  );
}
