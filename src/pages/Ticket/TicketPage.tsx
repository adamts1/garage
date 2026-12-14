import {
  assignableWorkers, cardPaymentReference, COLUMNS, hasPhotosFirst, isArchived, isCancelled, money, VAT, waLink, waMessage,
  waNumber, workerChip,
  type Ticket, type TicketPhoto, type Worker, type WorkerMap,
} from '@garage/shared';
import { Fragment, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import SwitchCustomer from '../../features/ticket/SwitchCustomer/SwitchCustomer';
import { FinalPrice } from '../../features/ticket/FinalPrice/FinalPrice';
import { isClosed, isSettled, ticketTotals } from '../../features/ticket/ticketTotals';
import { WorksStep } from '../../features/works';
import {
  IconCar, IconCard, IconChat, IconCheck, IconClock, IconCustomers,
  IconDoc, IconEye, IconEyeOff, IconPhoto, IconPrint, IconTrash, IconWhatsapp, IconWrench,
} from '../../icons';
import { payMethodLabel } from '../../lib/payMethodLabel';
import { printInvoice, printTicket, warnIfBlocked } from '../../lib/print';
import { signedTotal } from './ticketDocuments';
import { useTicketPage } from './useTicketPage';

export interface TicketPageProps {
  ticket: Ticket;
  /** Writes the ticket and resolves once it is stored. See useTickets.saveTicket. */
  saveTicket: (next: Ticket) => Promise<void>;
  /** The garage's staff. Only the active ones can be assigned new work. */
  workers: Worker[];
  /** Code → chip, retired workers included: this page shows history. */
  workerChips: WorkerMap;
  onBack: () => void;
  /** Cancels the ticket; throws when the server refuses. */
  onCancelTicket: (key: string, reason: string) => Promise<void>;
  /** Told whenever the page gains or loses unsaved edits, so the shell can ask
   *  before any way out of the page throws them away. */
  onDirtyChange?: (dirty: boolean) => void;
}

interface TicketStep {
  id: string;
  label: string;
}

const STEPS: TicketStep[] = [
  { id: 'tp-details', label: 'ticket.steps.details' },
  { id: 'tp-works', label: 'ticket.steps.works' },
  { id: 'tp-summary', label: 'ticket.steps.summary' },
];

const PHOTOS_STEP: TicketStep = { id: 'tp-photos', label: 'ticket.steps.photos' };

/**
 * The steps at the top of the page, in the order of the sections below them.
 * A body-shop ticket has the photos first, and thus a step for them at the start.
 */
function ticketSteps(isPhotosFirst: boolean): TicketStep[] {
  if (isPhotosFirst) {
    return [PHOTOS_STEP, ...STEPS];
  }

  return STEPS;
}

const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

/** The vehicle card, in the order the intake form asks for it. */
const VEHICLE_FIELDS: {
  field: 'plate' | 'car' | 'year' | 'km' | 'vehicleCode';
  label: string;
  ltr?: boolean;
  numeric?: boolean;
}[] = [
  { field: 'plate', label: 'ticket.fields.plate', ltr: true },
  { field: 'car', label: 'ticket.fields.model' },
  { field: 'year', label: 'ticket.fields.year', ltr: true, numeric: true },
  { field: 'km', label: 'ticket.fields.km', ltr: true, numeric: true },
  { field: 'vehicleCode', label: 'ticket.fields.vehicleCode', ltr: true },
];

/** The customer's details as this ticket holds them. The ת״ז is not among
 *  them: it lives on the customer record and has its own field below. */
const CUSTOMER_FIELDS: {
  field: 'customer' | 'phone' | 'phone2' | 'email' | 'address';
  label: string;
  ltr?: boolean;
  type?: string;
  /** Not on any document, so a bill does not freeze it. */
  notBilled?: boolean;
}[] = [
  { field: 'customer', label: 'ticket.fields.name' },
  { field: 'phone', label: 'ticket.fields.phone', ltr: true, type: 'tel' },
  { field: 'phone2', label: 'ticket.fields.phone2', ltr: true, type: 'tel', notBilled: true },
  { field: 'email', label: 'ticket.fields.email', ltr: true, type: 'email' },
  { field: 'address', label: 'ticket.fields.address' },
];

/** '-' for anything the intake form never filled in, so blanks read as blank,
 *  not as data. */
const Val = ({ children }: { children?: string | number | null }) =>
  children === undefined || children === null || children === ''
    ? <span className="kv-empty">-</span>
    : <>{children}</>;

export default function TicketPage({
  ticket, saveTicket, workers, workerChips, onBack, onCancelTicket, onDirtyChange,
}: TicketPageProps) {
  const { t } = useTranslation();
  const page = useTicketPage({ ticket, saveTicket, onBack, onCancelTicket, onDirtyChange });
  const { photos, invoice, busy, totals, works, dirty } = page;

  /* Everything on this screen reads the DRAFT, not the row. The row is what the
     database holds; the draft is what the person is looking at, and until they
     press save the two are allowed to differ. */
  const draft = page.draft;

  /** The kind of a ticket never changes, so the order of the page is the same for its whole life. */
  const isPhotosFirst: boolean = hasPhotosFirst(ticket.kind);
  const steps: TicketStep[] = ticketSteps(isPhotosFirst);
  const [step, setStep] = useState<string>(steps[0].id);
  const [lightbox, setLightbox] = useState<TicketPhoto | null>(null);
  const [switching, setSwitching] = useState(false);

  /* The summary rail pins right under the sticky header and the step links
     scroll to just below it, so both need its height. It was a number in the
     stylesheet that went stale whenever the header changed; measured, it
     cannot. The stylesheet's value stays as the first-paint fallback. */
  const rootRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = rootRef.current;
    const head = headRef.current;
    if (!root || !head || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      root.style.setProperty('--tp-head-h', `${head.offsetHeight}px`);
    });
    ro.observe(head);
    return () => ro.disconnect();
  }, []);

  const itemCount = works.reduce((s, w) => s + w.items.length, 0);
  const column = COLUMNS.find((c) => c.id === draft.st);
  /* Kept for good, changed never: the database refuses any write to it, so the
     page offers none. Everything below the header sits in a disabled fieldset
     rather than threading a flag through every control. */
  const cancelled = isCancelled(ticket);
  /* Fully credited: the bill was cancelled by a credit note for the whole of
     it, and no other stands. A closed record from then on - in שולם, every
     field frozen but the internal notes (20261206090000). `invoice` is the
     live bill when there is one, so this is only ever the credited one. */
  const credited = !cancelled && invoice?.status === 'cancelled';
  /* Frozen everywhere a cancelled ticket is, except the notes. */
  const frozen = cancelled || credited;
  /* A bill, standing or credited, freezes the vehicle and the works — the
     database enforces both, this only stops offering an edit it would refuse. */
  const billLocked = frozen || invoice?.status === 'issued';
  /* Paid and aged off the board: it can be put back for the day. */
  const archived = !cancelled && isArchived(ticket);
  const closed = isClosed(draft);
  const settled = isSettled(draft);
  /** The ticket's bill, while it stands — a fully credited one no longer bills anything. */
  const liveBill = invoice?.status === 'issued' ? invoice : null;
  const wa = waNumber(draft.phone);
  const chip = workerChip(workerChips, draft.who);
  const worker = chip.n;

  /* Who this ticket can be handed to: the active staff, plus — when the person
     it is already on has since retired — that person, so opening the picker
     cannot silently rewrite the assignment to somebody else. Choosing them
     again is not offered anywhere else, and losing them is not an option
     either: the ticket says what it says until somebody changes it. */
  const assignable = assignableWorkers(workers);
  const assigneeGone = Boolean(draft.who) && !assignable.some((w) => w.code === draft.who);

  /**
   * The photos of the ticket. The section is the same on each kind of ticket.
   * Only its place on the page changes: first on a body-shop ticket, after the works on a mechanics ticket.
   */
  const photosSection: ReactNode = (
    <section className="card" id="tp-photos">
      <div className="tp-works-head">
        <h3 className="card-title"><IconPhoto /> {t('ticket.photos')}</h3>
        <span className="card-count">{t('ticket.photoCount', { count: photos.length })}</span>
      </div>

      {photos.length === 0 ? (
        <p className="photo-empty">{t('ticket.noPhotos')}</p>
      ) : (
        <div className="photo-grid">
          {photos.map((p) => (
            <button
              key={p.id}
              type="button"
              className="photo-cell"
              onClick={() => setLightbox(p)}
              title={p.caption || p.createdAt}
            >
              <img
                src={p.url}
                alt={p.caption || t('ticket.photoAlt', { key: ticket.k })}
                loading="lazy"
              />
            </button>
          ))}
        </div>
      )}
    </section>
  );

  return (
    <div className="tp" ref={rootRef}>
      <header className="tp-head" ref={headRef}>
        <div className="tp-head-bar">
          <div>
            <div className="tp-title">
              <h2>{t('ticket.title', { number: ticket.k.split('-')[1] })}</h2>
              <span
                className={`tp-status${cancelled ? ' cancelled' : ''}`}
                style={{ '--dot': column?.dot } as CSSProperties}
              >
                <i className="tp-status-dot" />
                {cancelled ? t('ticket.statusCancelled') : column?.title}
              </span>
            </div>
            <div className="tp-sub">
              <span className="tp-meta">
                <span className="tp-meta-key">{t('ticket.created')}</span>
                <Val>{ticket.createdAt}</Val>
              </span>
              <span className="tp-sep" aria-hidden />
              {/* The assignment, and the one place to change it. The whole pill
                  is the native select — the chip only sits over its padding —
                  so a click anywhere on it opens the list. */}
              <span className="tp-assign">
                {draft.who && (
                  <span className="tp-assign-chip" style={{ background: chip.bg }} aria-hidden>
                    {chip.ini}
                  </span>
                )}
                <select
                  disabled={frozen}
                  className={`tp-assign-select${draft.who ? '' : ' none'}`}
                  aria-label={t('ticket.assignWorker')}
                  value={draft.who ?? ''}
                  onChange={(e) => page.assign(e.target.value || null)}
                >
                  <option value="">{t('ticket.unassigned')}</option>
                  {assignable.map((w) => (
                    <option key={w.code} value={w.code}>{w.name}</option>
                  ))}
                  {/* Retired, and still on this ticket. Kept selectable so the
                      control can show the truth; not offered to any other. */}
                  {assigneeGone && (
                    <option value={draft.who ?? ''}>{t('ticket.workerRetired', { name: worker })}</option>
                  )}
                </select>
              </span>
            </div>
          </div>

          <div className="foot-spacer" />

          {/* Both ways out ask first when something is unsaved. */}
          <button className="btn ghost" onClick={() => void page.leave()}>
            {t('ticket.backToList')} <span className="arrow">←</span>
          </button>
        </div>

        <nav className="tabs tp-tabs">
          {steps.map((s, i) => (
            <button
              key={s.id}
              type="button"
              className={`tab${step === s.id ? ' on' : ''}`}
              onClick={() => { setStep(s.id); scrollTo(s.id); }}
            >
              <span className="tab-num">{step === s.id ? <IconCheck /> : i + 1}</span>
              {t(s.label)}
            </button>
          ))}
        </nav>
      </header>

      {cancelled && (
        <div className="tp-cancelled" role="status">
          <b>{t('ticket.cancelledBanner', {
            date: ticket.cancelledAt ? new Date(ticket.cancelledAt).toLocaleDateString('he-IL') : '',
          })}</b>
          <span>{t('ticket.cancelledReason', { reason: ticket.cancelReason ?? '' })}</span>
        </div>
      )}
      {/* The credit note that closed it is the ticket's primary document now. */}
      {credited && (
        <div className="tp-cancelled" role="status">
          <b>{t('ticket.credited.banner', { docnum: page.documents.primary?.docnum ?? '' })}</b>
        </div>
      )}

      <fieldset className="tp-grid tp-frozen" disabled={cancelled}>
        {/* ------- main column ------- */}
        <div className="tp-main">
          {isPhotosFirst && photosSection}

          <div className="tp-row" id="tp-details">
            <section className="card">
              <h3 className="card-title"><IconCar /> {t('ticket.vehicle')}</h3>
              {/* Editable like the phone's details tab, until the ticket is
                  billed: the invoice was printed with this plate and this
                  reading, and the database refuses to let the two disagree
                  (tickets_vehicle_follows_invoice). A save also carries the
                  edit into the customer's own vehicle record. */}
              <dl className="kv">
                {VEHICLE_FIELDS.map(({ field, label, ltr, numeric }) => (
                  <Fragment key={field}>
                    <dt>{t(label)}</dt>
                    <dd>
                      <input
                        className="kv-input"
                        dir={ltr ? 'ltr' : 'auto'}
                        inputMode={numeric ? 'numeric' : undefined}
                        aria-label={t(label)}
                        placeholder="-"
                        value={draft[field] ?? ''}
                        disabled={billLocked}
                        title={billLocked ? t('ticket.vehicleLocked') : undefined}
                        onChange={(e) => page.patch({ [field]: e.target.value })}
                      />
                    </dd>
                  </Fragment>
                ))}
              </dl>
              {billLocked && !cancelled && (
                <div className="tp-note">{t('ticket.vehicleLocked')}</div>
              )}
              {/* Every work order for this plate, whoever brought it in. */}
              {draft.carId && (
                <div className="tp-customer-actions">
                  <Link className="kv-link" to={`/cars/${draft.carId}`}>{t('ticket.openCar')}</Link>
                </div>
              )}
            </section>

            <section className="card">
              <h3 className="card-title"><IconCustomers /> {t('ticket.customer')}</h3>
              {/* Editable while the ticket is open, frozen with the vehicle once
                  billed (tickets_customer_follows_invoice). A correction here
                  reaches the customer record too — see save(). Every ticket of
                  theirs, cancelled ones included, is on the customer page. */}
              <dl className="kv">
                {CUSTOMER_FIELDS.map(({ field, label, ltr, type, notBilled }) => (
                  <Fragment key={field}>
                    <dt>{t(label)}</dt>
                    <dd>
                      <input
                        className="kv-input"
                        type={type}
                        dir={ltr ? 'ltr' : 'auto'}
                        aria-label={t(label)}
                        placeholder="-"
                        value={draft[field] ?? ''}
                        disabled={notBilled ? frozen : billLocked}
                        title={billLocked && !notBilled ? t('ticket.customerLocked') : undefined}
                        onChange={(e) => page.patch({ [field]: e.target.value })}
                      />
                    </dd>
                  </Fragment>
                ))}

                {/* The one editable thing about the customer on this screen.
                    It is a column on `customers`, not on the ticket — a person
                    has one ת״ז, not one per visit — so it is saved to the
                    record this ticket belongs to. Blank is a real answer: most
                    walk-ins never give it. */}
                <dt>{t('ticket.fields.idNumber')}</dt>
                <dd>
                  <input
                    className={`kv-input${page.idConflict ? ' invalid' : ''}`}
                    inputMode="numeric"
                    dir="ltr"
                    aria-label={t('ticket.fields.idNumber')}
                    placeholder={page.customer ? t('ticket.idPlaceholder') : ''}
                    value={page.idNumber}
                    disabled={!page.customer}
                    title={page.customer ? undefined : t('ticket.noCustomerRecord')}
                    onChange={(e) => page.setIdNumber(e.target.value)}
                  />
                </dd>
              </dl>

              {/* Taken, and by whom — the same courtesy the intake form pays
                  a phone number that is already on file. The database would
                  refuse the save anyway; this says so before the typing is
                  finished, and names the person instead of a constraint. */}
              {page.idConflict && (
                <div className="tp-warn" role="status">
                  {t(
                    page.idConflict.differentName
                      ? 'ticket.idTakenByOther'
                      : 'ticket.idTakenBySame',
                    { name: page.idConflict.customer.name },
                  )}
                </div>
              )}
              {!page.customer && (
                <div className="tp-note">{t('ticket.noCustomerRecord')}</div>
              )}
              {billLocked && !cancelled && (
                <div className="tp-note">{t('ticket.customerLocked')}</div>
              )}
              {!billLocked && page.customer && (
                <div className="tp-note">{t('ticket.customerEditHint')}</div>
              )}

              <div className="tp-customer-actions">
                {draft.customerId && (
                  <Link className="kv-link" to={`/customers/${draft.customerId}`}>{t('ticket.openCustomer')}</Link>
                )}
                {!billLocked && !switching && (
                  <button type="button" className="btn ghost" onClick={() => setSwitching(true)}>
                    {t('ticket.switchCustomer')}
                  </button>
                )}
              </div>
              {!billLocked && switching && (
                <SwitchCustomer
                  currentId={draft.customerId ?? null}
                  onPick={page.switchCustomer}
                  onClose={() => setSwitching(false)}
                />
              )}
            </section>
          </div>

          <section className="card" id="tp-works">
            <div className="tp-works-head">
              <h3 className="card-title"><IconWrench /> {t('ticket.worksAndParts')}</h3>
              <span className="card-count">
                {t('ticket.worksCount', { works: works.length, items: itemCount })}
              </span>
            </div>

            {/* Frozen with the vehicle once billed: the invoice was built from
                these lines, and the database refuses a change to them
                (works_follow_ticket_lock). */}
            <fieldset className="tp-frozen" disabled={billLocked}>
              <WorksStep
                works={works}
                setWorks={page.setWorks}
                combinedEmpty      /* one toolbox empty-state instead of two */
              />
            </fieldset>
            {billLocked && !cancelled && (
              <div className="tp-note">{t('ticket.worksLocked')}</div>
            )}
          </section>

          {!isPhotosFirst && photosSection}

          <div className="tp-row">
            <section className="card">
              <h3 className="card-title"><IconClock /> {t('ticket.history')}</h3>
              <div className="log">
                <div className="log-row">
                  <div className="log-when">{ticket.createdAt ?? '-'}</div>
                  <div className="log-who">{worker}</div>
                  <div className="log-what">{t('ticket.logOpened')}</div>
                </div>
                {works.length > 0 && (
                  <div className="log-row">
                    <div className="log-when">-</div>
                    <div className="log-who">{worker}</div>
                    <div className="log-what">{t('ticket.logWorksAdded', { count: works.length })}</div>
                  </div>
                )}
              </div>
            </section>

            <section className="card">
              <h3 className="card-title"><IconChat /> {t('ticket.notes')}</h3>
              {/* Typed into the draft. It used to write to the database on
                  every blur — a note was final the moment the cursor left it. */}
              <textarea
                className="note-box"
                placeholder={t('ticket.notesPlaceholder')}
                value={draft.notes ?? ''}
                onChange={(e) => page.patch({ notes: e.target.value })}
              />
            </section>
          </div>
        </div>

        {/* ------- side column ------- */}
        <aside className="tp-side" id="tp-summary">
          <section className="card">
            <h3 className="card-title"><IconDoc /> {t('ticket.summary')}</h3>
            <div className="sum">
              <div>
                <span>{t('ticket.worksTotal')} <i className="sum-n">{works.length}</i></span>
                <b>{money(totals.labour)}</b>
              </div>
              <div>
                <span>{t('ticket.partsTotal')} <i className="sum-n">{itemCount}</i></span>
                <b>{money(totals.items)}</b>
              </div>
              <div className="sum-sub">
                <span>{t('ticket.subtotal')}</span>
                <b>{money(totals.labour + totals.items)}</b>
              </div>
              {/* Said, not subtracted: the lines above are already after it. */}
              {totals.discount > 0 && (
                <div>
                  <span>{t('ticket.discountIncluded')}</span>
                  <b>-{money(totals.discount)}</b>
                </div>
              )}
              {/* Subtracted, unlike the discount: the lines above show the
                  price before it, and VAT goes on what is left. */}
              {totals.vatDiscount > 0 && (
                <div>
                  <span>{t('ticket.vatDiscount')}</span>
                  <b>-{money(totals.vatDiscount)}</b>
                </div>
              )}
              {/* A final price for the whole ticket, below the lines. */}
              {totals.ticketDiscount > 0 && (
                <div>
                  <span>{t('ticket.finalPrice.discount')}</span>
                  <b>-{money(totals.ticketDiscount)}</b>
                </div>
              )}
              {(totals.vatDiscount > 0 || totals.ticketDiscount > 0) && (
                <div className="sum-sub">
                  <span>{t('ticket.beforeVat')}</span>
                  <b>{money(totals.labour + totals.items - totals.vatDiscount - totals.ticketDiscount)}</b>
                </div>
              )}
              <div>
                <span>{t('ticket.vat', { percent: Math.round(VAT * 100) })}</span>
                <b>{money(totals.vat)}</b>
              </div>
              <div className="grand">
                <span>{t('ticket.grandTotal')}</span>
                <b>{money(totals.total)}</b>
              </div>
            </div>
            {page.canSetFinalPrice && (
              <FinalPrice
                works={works}
                finalPrice={draft.finalPrice}
                linesTotal={ticketTotals(works).total}
                total={totals.total}
                locked={billLocked}
                onSet={page.setFinalPrice}
                onRaise={page.raiseLabourTo}
              />
            )}
          </section>

          <section className="card">
            <h3 className="card-title"><IconCard /> {t('ticket.billing')}</h3>
            {/* Read off the document that exists, not off the ticket's `doc`
                column: that is written when the ticket is closed, BEFORE the
                document is issued — and stays when issuing fails, which is how
                a ticket with no document at all read "הופקה חשבונית מס-קבלה". */}
            <div className={`bill-note${draft.paid && liveBill ? ' ok' : ''}`}>
              {liveBill
                ? t(page.owed > 0 ? 'ticket.billOpen' : 'ticket.billPaid')
                : credited
                  ? t('ticket.credited.bill')
                  : t(draft.paid ? 'ticket.billPaidNoDoc' : 'ticket.billNone')}
            </div>
            <dl className="kv">
              <dt>{t('ticket.fields.status')}</dt>
              <dd>
                <span className="prio-dot" style={{ background: column?.dot }} /> {column?.title}
              </dd>
              <dt>{t('ticket.fields.payment')}</dt>
              <dd>
                {credited
                  ? t('ticket.credited.payment')
                  : draft.paid
                    ? t('ticket.paidWith', { method: payMethodLabel(t, draft.payMethod) ?? '-' })
                    : draft.doc ? t('ticket.openCharge') : '-'}
              </dd>
              <dt>{t('ticket.fields.document')}</dt><dd>{draft.doc ?? '-'}</dd>
            </dl>

            {/* The one money button on this screen. What it opens follows the
                ticket: a bill still owed on is collected, anything else goes
                through the close-and-charge drawer — page.close() routes it.

                An outstanding balance keeps it live even on a ticket marked
                שולם. That pairing should not arise, but it does on any ticket
                closed while the drawer was issuing nothing and settling the
                ticket anyway; disabling on `settled` alone would leave those
                with a debt at the provider and no way in the app to collect it. */}
            {/* Money a card already gave for this visit with no document behind
                it — the receipt failed when it was taken. Said until a document
                records it: the next receipt for this ticket includes it, and the
                one thing nobody should do is charge the card again. */}
            {page.unclaimed.length > 0 && (
              <div className="tp-warn" role="alert">
                {t('ticket.unclaimedCharge', {
                  amount: money(page.unclaimed.reduce((s, p) => s + p.amount, 0)),
                  card: page.unclaimed.map(cardPaymentReference).filter(Boolean).join(', ') || '-',
                })}
              </div>
            )}
            {/* The same for cash, Bit, cheques: taken, on no document yet. */}
            {page.pending.length > 0 && (
              <div className="tp-warn" role="alert">
                {t('ticket.unrecordedPayment', {
                  amount: money(page.pending.reduce((s, p) => s + p.amount, 0)),
                  methods: [...new Set(page.pending.map((p) => payMethodLabel(t, p.method) ?? '-'))].join(' + '),
                })}
              </div>
            )}

            {/* Nothing to charge on a credited ticket: it is closed for good. */}
            {!credited && (
            <button
              className="btn primary block"
              onClick={() => void page.close()}
              disabled={settled && page.owed <= 0}
            >
              <IconCard /> {page.owed > 0
                ? t('ticket.collectPayment')     // an open bill, whatever the ticket says
                : settled
                  ? t('ticket.alreadySettled')
                  : draft.st === 'done'
                    ? t('ticket.collectPayment') // ready for pickup, still owes money
                    : t('ticket.closeAndCharge')}
            </button>
            )}

            {/* ---- invoicing: the real tax document, issued through iCount ----
                 An issued invoice-receipt shows its legal number + PDF and can be
                 cancelled by a credit note; a paid-but-not-yet-invoiced ticket
                 offers the (irreversible) issue button behind a dialog. */}
            {invoice ? (
              <div className="bill-invoice">
                <dl className="kv">
                  <dt>{t(`invoices.docType.${invoice.docType}`)}</dt>
                  <dd>
                    <b>#{invoice.docnum}</b>
                    {invoice.status === 'cancelled' && (
                      <span className="inv-pill overdue" style={{ marginInlineStart: 8 }}>
                        {t('invoices.status.cancelled')}
                      </span>
                    )}
                  </dd>
                  {invoice.allocationNumber && (
                    <>
                      <dt>{t('invoices.fields.allocation')}</dt>
                      <dd>{invoice.allocationNumber}</dd>
                    </>
                  )}
                </dl>
                {/* The document that stands for the sale — the live bill, or
                    the credit note that cancelled it. Named on the button, so
                    with several on the ticket nobody has to guess which opens. */}
                {page.documents.primary?.pdfUrl && (
                  <a className="btn ghost block" href={page.documents.primary.pdfUrl} target="_blank" rel="noreferrer">
                    <IconDoc /> {t('ticket.docs.view', {
                      doc: t(`invoices.docType.${page.documents.primary.docType}`),
                      docnum: page.documents.primary.docnum,
                      amount: money(signedTotal(page.documents.primary)),
                    })}
                  </a>
                )}
                {/* A readable copy from the stored row — reachable even when the
                    provider PDF is missing, which is the case for every invoice
                    issued before pdfUrl was captured. */}
                <button className="btn ghost block" onClick={() => warnIfBlocked(printInvoice(invoice, { ticket: draft }))}>
                  <IconPrint /> {t('ticket.printInvoice')}
                </button>
                {/* Money back to the customer — part of the bill or the rest of
                    it, in one place. Cancelling the whole invoice is the same
                    act with the amount left alone, so it is the same dialog and
                    not a second button beside it.

                    Offered only while something is left to credit, and only to
                    an admin: the Edge Function refuses a member outright, and a
                    button that always fails is worse than no button. */}
                {page.creditable > 0 && page.canCredit && (
                  <button className="btn ghost block" onClick={() => void page.credit()} disabled={busy}>
                    {t('ticket.creditCustomer')}
                  </button>
                )}
                {/* Already partly given back — so the number above is not what
                    the garage kept, and the panel should not imply that it is. */}
                {invoice.status === 'issued' && page.creditable < invoice.total && (
                  <p className="muted">
                    {t('credit.alreadyOnInvoice', {
                      credited: money(invoice.total - page.creditable),
                    })}
                  </p>
                )}

                {/* An open חשבונית מס: what the customer still owes. Nothing
                    here for a מס-קבלה, which was paid the moment it was issued.

                    Stating it only — the button that records the money arriving
                    is the primary one above, which reads "גבה תשלום" and opens
                    the same dialog this one did. Two buttons for one act, on one
                    screen, is a choice the advisor has to make and cannot get
                    right, since both did the same thing. */}
                {page.owed > 0 && (
                  <p className="muted">{t('collect.outstanding', { owed: money(page.owed) })}</p>
                )}

                {/* The rest of the ticket's documents — receipts, credit notes,
                    a cancelled bill — each openable here, so nobody has to go
                    to the invoices page for one. The latest is flagged "new"
                    for a few days: it is the one the customer most likely has
                    not been sent yet. */}
                {page.documents.others.length > 0 && (
                  <div className="ticket-docs">
                    <h5>{t('ticket.docs.others')}</h5>
                    <ul>
                      {page.documents.others.map(({ doc, isNew }) => (
                        <li key={doc.id} className={isNew ? 'is-new' : undefined}>
                          <span className="ticket-docs-name">
                            {t(`invoices.docType.${doc.docType}`)} {doc.docnum}
                            {isNew && <span className="inv-pill due">{t('ticket.docs.new')}</span>}
                            {doc.status === 'cancelled' && (
                              <span className="inv-pill overdue">{t('invoices.status.cancelled')}</span>
                            )}
                          </span>
                          <span className="ticket-docs-date">{new Date(doc.issuedAt).toLocaleDateString('he-IL')}</span>
                          <b className="ticket-docs-amount">{money(signedTotal(doc))}</b>
                          {doc.pdfUrl ? (
                            <a href={doc.pdfUrl} target="_blank" rel="noreferrer">{t('ticket.docs.open')}</a>
                          ) : <span />}
                        </li>
                      ))}
                    </ul>
                    {invoice.status === 'issued' && page.creditable < invoice.total && (
                      <p className="ticket-docs-net">
                        {t('ticket.docs.netAfterCredit')} <b>{money(page.creditable)}</b>
                      </p>
                    )}
                  </div>
                )}
              </div>
            ) : settled ? (
              <button className="btn primary block" onClick={() => void page.issue('invoice_receipt')} disabled={busy}>
                <IconDoc /> {t('ticket.issueInvoice')}
              </button>
            ) : closed ? (
              /* Work finished, money not in. This is the case a חשבונית מס
                 exists for: bill the customer now, collect later. A מס-קבלה is
                 not offered here — it would claim money that has not arrived. */
              <button className="btn ghost block" onClick={() => void page.issue('tax_invoice')} disabled={busy}>
                <IconDoc /> {t('ticket.issueTaxInvoice')}
              </button>
            ) : null}

            {/* WhatsApp, on any ticket rather than only a finished one.
                A closed ticket sends the pickup notice it always did; an open
                one sends the quote — the works, their parts and the total —
                and asks the customer to approve it. That is the message a
                garage needs BEFORE the work is done, and until now the only
                way to send it from the web was to retype it by hand.

                Both come from the shared builder, which switches on `closed`;
                nothing about the wording is decided here. */}
            {/* Not on a credited ticket: either message would tell the
                customer about a job and a payment that no longer stand. */}
            {credited ? null : wa ? (
              <a
                className="btn whatsapp block"
                href={waLink(wa, waMessage({ ticket: draft, closed, total: totals.total, photos }))}
                target="_blank"
                rel="noreferrer"
              >
                <IconWhatsapp /> {t(closed ? 'ticket.messageCustomer' : 'ticket.requestApproval')}
              </a>
            ) : (
              <button className="btn ghost block" disabled title={t('ticket.noPhoneTitle')}>
                <IconWhatsapp /> {t('ticket.noPhone')}
              </button>
            )}

            {/* Not window.print(): that printed the whole screen — sidebar, tabs
                and buttons included. This opens the ticket as a document. */}
            <button
              className="btn ghost block"
              onClick={() => warnIfBlocked(printTicket(
                draft,
                totals,
                { photoCount: photos.length },
              ))}
            >
              <IconPrint /> {t('ticket.printTicket')}
            </button>

            {/* The board's eye button, from inside the ticket. The table view
                lists it either way. An archived ticket is off the board by
                age, not by hand, so it gets the way back instead: on the board
                for the rest of today, in the archive again tomorrow. */}
            {archived ? (
              <button className="btn ghost block" onClick={page.restoreToBoard}>
                <IconEye /> {t('ticket.restore.button')}
              </button>
            ) : (
              <button
                className="btn ghost block"
                onClick={() => page.setBoardHidden(!ticket.boardHidden)}
              >
                {ticket.boardHidden ? <IconEye /> : <IconEyeOff />}{' '}
                {t(ticket.boardHidden ? 'board.showOnBoard' : 'board.hideFromBoard')}
              </button>
            )}
          </section>
        </aside>
      </fieldset>

      {lightbox && (
        <div
          className="photo-lightbox"
          role="dialog"
          aria-modal="true"
          onClick={() => setLightbox(null)}
        >
          <img src={lightbox.url} alt={lightbox.caption || t('ticket.photoAltPlain')} />
          <div className="photo-lightbox-bar" onClick={(e) => e.stopPropagation()}>
            <span>{lightbox.caption || lightbox.createdAt}</span>
            <button className="btn ghost" onClick={() => setLightbox(null)}>{t('common.close')}</button>
          </div>
        </div>
      )}

      {/* The save button used to scroll the page to the works table. Nothing on
          this screen saved anything, because everything already had. */}
      {cancelled ? (
        <footer className="tp-foot">
          {/* The one action left: a kept record has to be printable. It sits
              here because the panel's own print button is inside the frozen
              fieldset. */}
          <button
            className="btn ghost"
            onClick={() => warnIfBlocked(printTicket(draft, totals, { photoCount: photos.length }))}
          >
            <IconPrint /> {t('ticket.printTicket')}
          </button>
          <div className="foot-spacer" />
          <button className="btn ghost" onClick={() => void page.leave()}>{t('common.close')}</button>
        </footer>
      ) : (
        <footer className="tp-foot">
          <button className="btn danger" onClick={() => void page.cancel()}>
            <IconTrash /> {t('ticket.cancelTicket')}
          </button>
          <div className="foot-spacer" />
          {dirty && <span className="tp-unsaved" role="status">{t('ticket.unsaved')}</span>}
          <button className="btn ghost" onClick={page.discard} disabled={!dirty || busy}>
            {t('ticket.discard')}
          </button>
          <button className="btn ghost" onClick={() => void page.leave()}>{t('common.close')}</button>
          <button
            className="btn primary lg"
            onClick={() => void page.save()}
            disabled={!dirty || busy}
          >
            {t('common.save')} <span className="arrow">←</span>
          </button>
        </footer>
      )}
    </div>
  );
}
