/**
 * The money of the ticket on the screen: the state of the bill, the money
 * button, the documents that were issued, and the buttons that open a
 * document or send it to the customer.
 */

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { money, signedTotal, type BillDocType, type Invoice, type Ticket, type TicketDocRow } from '@garage/shared';
import { C, s } from '../../../lib/theme';
import { Button } from '../../ui';
import { PaymentOffer, unclaimedNames, type TicketPayment } from './useTicketPayment';

export function BillingCard({
  payment,
  ticket,
  onPay,
  onIssue,
}: {
  payment: TicketPayment;
  /** The stored ticket. */
  ticket: Ticket;
  onPay: () => void;
  onIssue: (docType: BillDocType) => void;
}) {
  const { t } = useTranslation();
  const { offer, invoice, documents, owed, pending, unclaimed } = payment;
  /** A card that the web charged with no document: the web finishes it, and the phone offers nothing until then. */
  const isOffered: boolean = offer === PaymentOffer.Offered && unclaimed.length === 0;
  const isSettled: boolean = ticket.paid === true;
  const isClosed: boolean = ticket.st === 'done' || ticket.st === 'paid';
  /** A bill that a full credit cancelled: the ticket is closed for good, and nothing is charged. */
  const isCredited: boolean = invoice !== null && invoice.status === 'cancelled';
  const hasDocuments: boolean = documents.primary !== null;

  /** A garage without documents has nothing here. The settings that are not read yet show nothing either. */
  if (offer !== PaymentOffer.Offered && !hasDocuments) {
    return null;
  }

  const payLabel = (): string => {
    if (owed > 0) {
      return t('payment.collect');
    }

    if (isSettled) {
      return t('payment.settled');
    }

    return t(ticket.st === 'done' ? 'payment.collect' : 'payment.closeAndCharge');
  };

  const stateLabel = (): string => {
    if (invoice && invoice.docType === 'invoice_receipt' && invoice.status === 'issued') {
      return t('payment.state.paidWithDoc');
    }

    if (invoice && owed > 0) {
      return t('payment.state.openBill', { owed: money(owed) });
    }

    if (isCredited) {
      return t('payment.state.credited');
    }

    if (isSettled) {
      return t('payment.state.paidNoDoc');
    }

    return t('payment.state.none');
  };

  return (
    <View style={[s.card, { gap: 10 }]}>
      <View style={s.rowBetween}>
        <Text style={s.h2}>{t('payment.docs.title')}</Text>
        <Text style={s.dim}>{stateLabel()}</Text>
      </View>

      {unclaimed.length > 0 && (
        <View style={{ backgroundColor: C.warnBg, borderRadius: 10, padding: 10 }}>
          <Text style={[s.body, { color: C.warnText }]}>
            {t('payment.unclaimed.body', {
              amount: money(unclaimed.reduce((sum, charge) => sum + charge.amount, 0)),
              card: unclaimedNames(unclaimed),
            })}
          </Text>
        </View>
      )}

      {pending.length > 0 && (
        <View style={{ backgroundColor: C.warnBg, borderRadius: 10, padding: 10 }}>
          <Text style={[s.body, { color: C.warnText }]}>
            {t('payment.unrecorded', {
              amount: money(pending.reduce((sum, part) => sum + part.amount, 0)),
              methods: [...new Set(pending.map((part) => t(`payMethods.${part.method}`)))].join(' + '),
            })}
          </Text>
        </View>
      )}

      {isOffered && !isCredited && (
        <Button label={payLabel()} onPress={onPay} disabled={isSettled && owed <= 0} />
      )}

      {documents.primary && (
        <DocumentRow document={documents.primary} isPrimary payment={payment} />
      )}

      {documents.others.length > 0 && (
        <View style={{ gap: 8 }}>
          <Text style={s.label}>{t('payment.docs.others')}</Text>
          {documents.others.map((row: TicketDocRow) => (
            <DocumentRow key={row.doc.id} document={row.doc} isNew={row.isNew} payment={payment} />
          ))}
        </View>
      )}

      {!invoice && isOffered && isSettled && (
        <Button label={t('payment.issue.receipt')} onPress={() => onIssue('invoice_receipt')} variant="outline" />
      )}
      {!invoice && isOffered && !isSettled && isClosed && (
        <Button label={t('payment.issue.taxInvoice')} onPress={() => onIssue('tax_invoice')} variant="outline" />
      )}
    </View>
  );
}

/** One document: its name and number, its amount, and what can be done with it. */
function DocumentRow({
  document,
  isPrimary = false,
  isNew = false,
  payment,
}: {
  document: Invoice;
  /** The document that stands for the sale. Its buttons are full size. */
  isPrimary?: boolean;
  isNew?: boolean;
  payment: TicketPayment;
}) {
  const { t } = useTranslation();
  const hasPdf: boolean = Boolean(document.pdfUrl);
  const issuedOn: string = new Date(document.issuedAt).toLocaleDateString('he-IL');

  return (
    <View style={{ gap: 8, paddingTop: isPrimary ? 0 : 8, borderTopWidth: isPrimary ? 0 : 1, borderTopColor: C.line }}>
      <View style={s.rowBetween}>
        <View style={{ flexShrink: 1 }}>
          <Text style={[s.body, { fontWeight: '700' }]}>
            {t('payment.docs.name', { doc: t(`invoices.docType.${document.docType}`), docnum: document.docnum })}
            {isNew ? ` · ${t('payment.docs.new')}` : ''}
            {document.status === 'cancelled' ? ` · ${t('payment.docs.cancelled')}` : ''}
          </Text>
          <Text style={s.dim}>{issuedOn}</Text>
        </View>
        <Text style={[s.body, { fontWeight: '800' }]}>{money(signedTotal(document))}</Text>
      </View>

      {hasPdf ? (
        <View style={[s.row, { gap: 8 }]}>
          <Button
            label={t('payment.docs.send')}
            onPress={() => payment.sendDocument(document)}
            color={C.whatsapp}
            size={isPrimary ? 'md' : 'sm'}
            style={{ flex: 1 }}
          />
          <Button
            label={t('payment.docs.open')}
            onPress={() => payment.openDocument(document)}
            variant="outline"
            size={isPrimary ? 'md' : 'sm'}
          />
          <Button
            label={t('payment.docs.share')}
            onPress={() => void payment.shareDocument(document)}
            variant="outline"
            size={isPrimary ? 'md' : 'sm'}
          />
        </View>
      ) : (
        <Text style={s.dim}>{t('payment.docs.noPdf')}</Text>
      )}
    </View>
  );
}
