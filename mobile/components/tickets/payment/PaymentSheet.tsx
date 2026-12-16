/**
 * The payment sheet: how the customer pays, how much, and a summary to confirm.
 * It is the same three steps as the close drawer of the web, for a garage
 * that does not charge cards through the system. A card here is a payment
 * taken on a terminal that the system does not talk to, and the sheet
 * records it. Nothing is charged from the phone.
 */

import { useEffect, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { money } from '@garage/shared';
import { C, s } from '../../../lib/theme';
import { Button, Field, Sheet, Stepper } from '../../ui';
import { choiceInfo, choicesFor, PaymentChoice, type PaymentChoiceInfo } from './paymentChoices';
import { AmountProblem, PaymentMode, amountProblem, parseAmount, round2, type PaymentAnswer } from './paymentPlan';

/** What the sheet is opened on. Null closes it. */
export interface PaymentRequest {
  mode: PaymentMode;
  ticketNumber: string;
  customer: string;
  car: string;
  plate: string;
  /** What this round can take: the total of the visit, or what is left of it. */
  total: number;
  /** Taken earlier in this visit by other methods, and not yet on a document. */
  soFar: number;
  /** The amount can go down to a part payment. Only when the garage issues documents. */
  canPartial: boolean;
  /** The garage issues documents. Without them the sheet says that the payment is a record only. */
  hasInvoicing: boolean;
  /** The bill that is collected on. Empty when closing. */
  docnum: string;
  /** The most installments on offer for a card. One means none. */
  maxInstallments: number;
}

const STEPS = 3;

/** The problem with the typed amount, as a text for the person. Null when there is none. */
function amountError(problem: AmountProblem, max: number, translate: (key: string, values?: Record<string, string>) => string): string | null {
  if (problem === AmountProblem.None || problem === AmountProblem.Empty) {
    return null;
  }

  if (problem === AmountProblem.TooMuch) {
    return translate('payment.tooMuch', { owed: money(max) });
  }

  return translate('payment.invalidAmount');
}

export function PaymentSheet({
  request,
  onAnswer,
}: {
  request: PaymentRequest | null;
  /** Null when the sheet closes without an answer. */
  onAnswer: (answer: PaymentAnswer | null) => void;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<number>(1);
  const [choice, setChoice] = useState<PaymentChoice | null>(null);
  const [amountText, setAmountText] = useState<string>('');
  const [reference, setReference] = useState<string>('');
  const [approvalNumber, setApprovalNumber] = useState<string>('');
  const [installments, setInstallments] = useState<number>(1);

  /**
   * Every opening starts clean. The amount opens on the whole sum, because
   * paying in full is the usual case, and a typed total is how a digit goes missing.
   */
  useEffect((): void => {
    setStep(1);
    setChoice(null);
    setAmountText(request ? String(request.total) : '');
    setReference('');
    setApprovalNumber('');
    setInstallments(1);
  }, [request]);

  const isCollecting: boolean = request?.mode === PaymentMode.Collect;
  const total: number = request?.total ?? 0;
  const info: PaymentChoiceInfo | null = choiceInfo(choice);
  const isPaidMethod: boolean = info !== null && info.method !== null;
  const isTyping: boolean = Boolean(request?.canPartial) && isPaidMethod;
  const problem: AmountProblem = isTyping ? amountProblem(amountText, total) : AmountProblem.None;

  /** The open charge takes no money. A typed amount is read only when the amount can be typed. */
  const amount: number = !isPaidMethod ? 0 : isTyping ? round2(parseAmount(amountText)) : total;
  const isFull: boolean = isPaidMethod && amount >= round2(total);
  const isPartPaid: boolean = !isCollecting && isPaidMethod && !isFull;
  /** This round does not end the payments of the visit: the document comes at the end. */
  const isDeferred: boolean = isPartPaid || (isCollecting && !isFull);
  const maxInstallments: number = info?.method === 'card' ? (request?.maxInstallments ?? 1) : 1;
  const plan: number = Math.min(installments, maxInstallments);

  const docLabel = (): string => {
    if (isCollecting) {
      return t('payment.doc.collect');
    }

    if (isPartPaid) {
      return t('payment.doc.invoiceAndReceipt');
    }

    return t(isPaidMethod ? 'payment.doc.receipt' : 'payment.doc.invoice');
  };

  const confirm = (): void => {
    if (!info) {
      return;
    }

    onAnswer({
      method: info.method,
      amount,
      reference,
      approvalNumber,
      installments: plan,
    });
  };

  const next = (): void => {
    if (step < STEPS) {
      setStep(step + 1);
      return;
    }

    confirm();
  };

  const isBlocked: boolean = (step === 1 && info === null) || (step === 2 && problem !== AmountProblem.None);

  const confirmLabel = (): string => {
    if (isCollecting) {
      return isDeferred
        ? t('payment.recordPayment', { amount: money(amount) })
        : t('payment.confirmReceipt', { amount: money(round2((request?.soFar ?? 0) + amount)) });
    }

    return isPaidMethod ? t('payment.confirmCollect', { amount: money(amount) }) : t('payment.confirmClose');
  };

  const backLabel = (): string => {
    if (step > 1) {
      return t('payment.back');
    }

    /**
     * Once part of the bill is in, closing is not cancelling: what was taken
     * gets its receipt, and the rest stays owed. The button says so.
     */
    return request && request.soFar > 0 ? t('payment.finishNow', { amount: money(request.soFar) }) : t('common.cancel');
  };

  /** What happens to the ticket and to the bill when the person confirms. */
  const outcomeText = (): string => {
    if (isCollecting || isPartPaid) {
      return isCollecting && isFull
        ? t('payment.willSettle')
        : t('payment.willLeaveBalance', { left: money(round2(total - amount)) });
    }

    return t(isPaidMethod ? 'payment.willClosePaid' : 'payment.willCloseBalance');
  };

  const documentNote = (): string => {
    if (!request?.hasInvoicing) {
      return t('payment.noInvoicing');
    }

    return t(isDeferred ? 'payment.issuedAtEnd' : 'payment.willIssue', { doc: docLabel() });
  };

  return (
    <Sheet
      visible={request !== null}
      onClose={() => onAnswer(null)}
      title={t(isCollecting ? 'payment.collectTitle' : 'payment.title')}
      footer={
        <View style={[s.row, { gap: 10 }]}>
          <Button label={step === STEPS ? confirmLabel() : t('payment.next')} onPress={next} disabled={isBlocked} style={{ flex: 1 }} />
          <Button
            label={backLabel()}
            onPress={() => (step > 1 ? setStep(step - 1) : onAnswer(null))}
            variant="outline"
            style={{ flex: 1 }}
          />
        </View>
      }
    >
      <ScrollView contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
        <Text style={[s.dim, { textAlign: 'center' }]}>{t('payment.step', { step: String(step), total: String(STEPS) })}</Text>

        {step === 1 && request && (
          <>
            <View style={[s.card, { gap: 6 }]}>
              <View style={s.rowBetween}>
                <Text style={s.body}>{t('payment.ticketNumber', { number: request.ticketNumber })}</Text>
                <Text style={[s.body, { fontWeight: '700' }]}>{request.customer}</Text>
              </View>
              <View style={s.rowBetween}>
                <Text style={s.dim}>{t(isCollecting ? 'payment.amountOwed' : 'payment.amountDue')}</Text>
                <Text style={[s.body, { fontSize: 18, fontWeight: '800' }]}>{money(total)}</Text>
              </View>
              {request.soFar > 0 && (
                <View style={s.rowBetween}>
                  <Text style={s.dim}>{t('payment.paidThisVisit')}</Text>
                  <Text style={s.body}>{money(request.soFar)}</Text>
                </View>
              )}
            </View>

            <View style={[s.card, { gap: 10 }]}>
              <Text style={s.h2}>{t('payment.howPaying')}</Text>
              <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
                {choicesFor(request.mode).map((option: PaymentChoiceInfo) => {
                  const isOn: boolean = option.choice === choice;
                  return (
                    <Pressable
                      key={option.choice}
                      onPress={() => setChoice(option.choice)}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: isOn }}
                      style={{
                        width: '48%',
                        flexGrow: 1,
                        padding: 12,
                        gap: 4,
                        borderRadius: 12,
                        borderWidth: isOn ? 2 : 1,
                        borderColor: isOn ? C.ink : C.line,
                        backgroundColor: isOn ? C.tint : C.card,
                        alignItems: 'flex-end',
                      }}
                    >
                      <Text style={{ fontSize: 22 }}>{option.icon}</Text>
                      <Text style={[s.body, { fontWeight: '700' }]}>{t(option.labelKey)}</Text>
                      <Text style={s.dim}>{t(option.hintKey)}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </>
        )}

        {step === 2 && request && info && (
          <View style={[s.card, { gap: 12 }]}>
            <Text style={s.h2}>
              {isPaidMethod ? t('payment.collectWith', { method: t(info.labelKey) }) : t('payment.methods.open')}
            </Text>

            {isTyping ? (
              <Field label={t('payment.amountReceived')}>
                <TextInput
                  style={[s.input, { fontSize: 18, fontWeight: '700' }]}
                  value={amountText}
                  onChangeText={setAmountText}
                  keyboardType="decimal-pad"
                  selectTextOnFocus
                  accessibilityLabel={t('payment.amountReceived')}
                />
                <Text style={[s.dim, { marginTop: 4, color: amountError(problem, total, t) ? C.danger : C.dim }]}>
                  {amountError(problem, total, t) ?? t(isCollecting ? 'payment.amountHint' : 'payment.partialHint')}
                </Text>
              </Field>
            ) : isPaidMethod ? (
              <View style={s.rowBetween}>
                <Text style={s.dim}>{t('payment.amountToCollect')}</Text>
                <Text style={[s.body, { fontSize: 18, fontWeight: '800' }]}>{money(total)}</Text>
              </View>
            ) : (
              <Text style={s.body}>{t('payment.willCloseOpen')}</Text>
            )}

            {maxInstallments > 1 && (
              <Field label={t('payment.installments.label')}>
                <View style={[s.rowBetween]}>
                  <Stepper value={plan} onChange={(value: number) => setInstallments(Math.min(value, maxInstallments))} />
                  <Text style={s.dim}>
                    {plan > 1
                      ? t('payment.installments.each', { count: String(plan), each: money(round2(amount / plan)) })
                      : t('payment.installments.single')}
                  </Text>
                </View>
              </Field>
            )}

            {info.referenceKey && (
              <Field label={`${t(info.referenceKey)} (${t('payment.optional')})`}>
                <TextInput style={s.input} value={reference} onChangeText={setReference} accessibilityLabel={t(info.referenceKey)} />
              </Field>
            )}

            {info.method === 'card' && (
              <Field label={`${t('payment.methods.cardApproval')} (${t('payment.optional')})`}>
                <TextInput
                  style={s.input}
                  value={approvalNumber}
                  onChangeText={(value: string) => setApprovalNumber(value.replace(/[^0-9A-Za-z-]/g, '').slice(0, 20))}
                  accessibilityLabel={t('payment.methods.cardApproval')}
                />
              </Field>
            )}

            <View style={{ backgroundColor: C.tint, borderRadius: 10, padding: 10, gap: 2 }}>
              <Text style={[s.body, { fontWeight: '700' }]}>{documentNote()}</Text>
              {request.hasInvoicing && isPartPaid && <Text style={s.dim}>{t('payment.restLater')}</Text>}
            </View>
          </View>
        )}

        {step === 3 && request && info && (
          <View style={[s.card, { gap: 10 }]}>
            <Text style={s.h2}>{t('payment.summary')}</Text>
            <SummaryRow label={t('payment.ticket')} value={`#${request.ticketNumber}`} />
            <SummaryRow label={t('payment.customer')} value={request.customer} />
            <SummaryRow label={t('payment.vehicle')} value={`${request.car} · ${request.plate}`} />
            {isCollecting && request.docnum !== '' && <SummaryRow label={t('payment.doc.collect')} value={`#${request.docnum}`} />}
            <SummaryRow label={t('payment.method')} value={`${info.icon} ${t(info.labelKey)}`} />
            {plan > 1 && <SummaryRow label={t('payment.installments.label')} value={t('payment.installments.summary', { count: String(plan) })} />}
            {reference.trim() !== '' && info.referenceKey && <SummaryRow label={t(info.referenceKey)} value={reference.trim()} />}
            {approvalNumber.trim() !== '' && info.method === 'card' && (
              <SummaryRow label={t('payment.methods.cardApproval')} value={approvalNumber.trim()} />
            )}
            {request.hasInvoicing && <SummaryRow label={t('payment.documentToIssue')} value={docLabel()} />}
            {isPartPaid && <SummaryRow label={t('payment.amountDue')} value={money(total)} />}
            <View style={s.rowBetween}>
              <Text style={s.body}>{t(isPartPaid ? 'payment.amountReceived' : 'payment.total')}</Text>
              <Text style={[s.body, { fontSize: 20, fontWeight: '800' }]}>{money(isPaidMethod ? amount : total)}</Text>
            </View>

            <View style={{ backgroundColor: isPaidMethod ? C.okBg : C.tint, borderRadius: 10, padding: 10, gap: 2 }}>
              <Text style={[s.body, { fontWeight: '700', color: isPaidMethod ? C.okText : C.text }]}>{outcomeText()}</Text>
              <Text style={s.dim}>{documentNote()}</Text>
            </View>
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={s.rowBetween}>
      <Text style={s.dim}>{label}</Text>
      <Text style={[s.body, { fontWeight: '600', flexShrink: 1 }]} numberOfLines={2}>{value}</Text>
    </View>
  );
}
