import { DEBT_REDUCTION, listInvoices, money, subscribeToInvoices, type Invoice, type RefundPart } from '@garage/shared';
import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button } from '../../components/Button';
import { Filter, FilterBar } from '../../components/FilterBar';
import { KpiCard, KpiRow } from '../../components/KpiCard';
import { Table, type Column } from '../../components/Table';
import { IconCard, IconDoc, IconExcel, IconPrint, IconReports } from '../../icons';
import { warnIfBlocked } from '../../lib/print';
import { downloadXlsx } from '../../lib/xlsx';
import { showError, useAppDispatch } from '../../store';
import styles from './ReportsPage.module.css';
import {
  PeriodPreset,
  UNRECORDED_METHOD,
  isPeriodPreset,
  moneyInParts,
  presetRange,
  summarise,
  type CreditLine,
  type CreditRow,
  type DateRange,
  type DocumentTypeLine,
  type IncomeMethod,
  type IncomeSummary,
  type MethodAmount,
  type MethodLine,
  type OpenInvoiceRow,
  type ReceiptRow,
} from './incomeRollUp';
import { printIncomeReport } from './incomeReportDoc';

/**
 * "Custom" is not in the list. When the user types a date, the period becomes custom.
 */
const PRESETS: readonly PeriodPreset[] = [
  PeriodPreset.ThisMonth,
  PeriodPreset.LastMonth,
  PeriodPreset.ThisVatPeriod,
  PeriodPreset.ThisYear,
  PeriodPreset.All,
];

/** Gives a stored date as DD/MM/YYYY, from the same date part that the period uses. */
function dayOf(iso: string): string {
  const [year, month, day] = iso.slice(0, 10).split('-');

  return `${day}/${month}/${year}`;
}

function methodLabel(t: TFunction, method: IncomeMethod): string {
  if (method === UNRECORDED_METHOD) {
    return t('reports.income.methods.unrecorded');
  }

  return t(`payMethods.${method}`);
}

function partsLabel(t: TFunction, parts: readonly MethodAmount[]): string {
  if (parts.length === 1) {
    return methodLabel(t, parts[0].method);
  }

  return parts.map((part) => `${methodLabel(t, part.method)} ${money(part.amount)}`).join(' + ');
}

/** Gives one refund part as text: the method and the amount. */
function refundPartLabel(t: TFunction, part: RefundPart): string {
  if (part.method === DEBT_REDUCTION) {
    return t('reports.income.refund.debtPart', { amount: money(part.amount) });
  }

  return `${t(`payMethods.${part.method}`)} ${money(part.amount)}`;
}

/**
 * Tells how the money of a credit note went back.
 * One part gives a short text. More parts give each method with its amount.
 */
function refundLabel(t: TFunction, parts: readonly RefundPart[] | null): string {
  if (parts === null) {
    return t('reports.income.refund.unknown');
  }

  if (parts.length > 1) {
    return t('reports.income.refund.split', { parts: parts.map((part) => refundPartLabel(t, part)).join(' + ') });
  }

  if (parts[0].method === DEBT_REDUCTION) {
    return t('reports.income.refund.debtReduction');
  }

  return t('reports.income.refund.method', { method: t(`payMethods.${parts[0].method}`) });
}

/**
 * The credit notes of one bill, under the bill's row.
 * A note from another period shows with a mark, because the totals of this period do not count it.
 */
function CreditLines({ credits }: { credits: readonly CreditLine[] }): ReactElement | null {
  const { t } = useTranslation();

  if (credits.length === 0) {
    return null;
  }

  return (
    <ul className={styles.creditLines}>
      {credits.map((line) => (
        <li key={line.note.id}>
          <span>↳ {t('invoices.docType.credit_note')} {line.note.docnum}</span>
          <span>{dayOf(line.note.issuedAt)}</span>
          <span className={styles.refundMethod}>{refundLabel(t, line.parts)}</span>
          {!line.isInPeriod && <span className={styles.otherPeriod}>{t('reports.income.otherPeriod')}</span>}
          <span className={styles.open}>
            <Amount value={-line.note.total} />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The document type and number, with a mark when a credit note took all of it. */
function DocumentName({ invoice }: { invoice: Invoice }): ReactElement {
  const { t } = useTranslation();

  return (
    <span>
      {t(`invoices.docType.${invoice.docType}`)} {invoice.docnum}
      {invoice.status === 'cancelled' && (
        <span className={styles.open}> · {t('reports.income.fullyCredited')}</span>
      )}
    </span>
  );
}

/** Money reads from left to right, also on a right-to-left page. */
function Amount({ value }: { value: number }): ReactElement {
  return <span dir="ltr">{money(value)}</span>;
}

function sumRows<Row>(rows: readonly Row[], field: (row: Row) => number): number {
  return Math.round(rows.reduce((sum, row) => sum + field(row), 0) * 100) / 100;
}

/** One section of the report: a title, an optional button and a table. */
function ReportSection({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }): ReactElement {
  const { t } = useTranslation();

  return (
    <section className={styles.tableCard}>
      <h3 className={styles.tableTitle}>
        {t(title)}
        {action}
      </h3>
      {children}
    </section>
  );
}

function MethodsSection({ summary }: { summary: IncomeSummary }): ReactElement {
  const { t } = useTranslation();
  const columns: Column<MethodLine>[] = [
    {
      key: 'method',
      header: 'reports.income.fields.method',
      render: (line) => methodLabel(t, line.method),
    },
    {
      key: 'count',
      header: 'reports.income.fields.payments',
      sortValue: (line) => line.count,
      render: (line) => line.count,
    },
    {
      key: 'received',
      header: 'reports.income.fields.received',
      sortValue: (line) => line.received,
      render: (line) => <Amount value={line.received} />,
    },
    {
      key: 'refunded',
      header: 'reports.income.fields.refunded',
      sortValue: (line) => line.refunded,
      render: (line) => <Amount value={line.refunded} />,
    },
    {
      key: 'net',
      header: 'reports.income.fields.netReceived',
      sortValue: (line) => line.net,
      cellClassName: styles.amount,
      render: (line) => <Amount value={line.net} />,
    },
  ];

  return (
    <ReportSection title="reports.income.sections.byMethod">
      <Table
        columns={columns}
        rows={summary.methodLines}
        rowKey={(line) => line.method}
        emptyKey="reports.income.emptyReceived"
        footer={summary.methodLines.length > 0 && (
          <span className={styles.amount}>
            {t('reports.income.totalReceived')} <Amount value={summary.totals.received} />
            {' · '}
            {t('reports.income.totalRefunded')} <Amount value={summary.totals.refunded} />
            {' · '}
            {t('reports.income.totalNet')} <Amount value={summary.totals.receivedNet} />
          </span>
        )}
      />
    </ReportSection>
  );
}

function ReceiptsSection({ summary }: { summary: IncomeSummary }): ReactElement {
  const { t } = useTranslation();
  const columns: Column<ReceiptRow>[] = [
    {
      key: 'date',
      header: 'reports.income.fields.date',
      sortValue: (row) => row.invoice.issuedAt,
      render: (row) => dayOf(row.invoice.issuedAt),
    },
    {
      key: 'document',
      header: 'reports.income.fields.document',
      render: (row) => <DocumentName invoice={row.invoice} />,
    },
    {
      key: 'customer',
      header: 'reports.income.fields.customer',
      sortValue: (row) => row.invoice.customerName ?? '',
      render: (row) => row.invoice.customerName ?? '-',
    },
    {
      key: 'ticket',
      header: 'reports.income.fields.ticket',
      render: (row) => row.invoice.ticketKey ?? '-',
    },
    {
      key: 'methods',
      header: 'reports.income.fields.method',
      render: (row) => partsLabel(t, moneyInParts(row.invoice)),
    },
    {
      key: 'amount',
      header: 'reports.income.fields.amount',
      sortValue: (row) => row.invoice.total,
      cellClassName: styles.amount,
      render: (row) => <Amount value={row.invoice.total} />,
    },
  ];

  return (
    <ReportSection title="reports.income.sections.receipts">
      <Table
        columns={columns}
        rows={summary.receipts}
        rowKey={(row) => row.invoice.id}
        emptyKey="reports.income.emptyReceipts"
        renderExpanded={(row) => (row.credits.length > 0 ? <CreditLines credits={row.credits} /> : null)}
      />
    </ReportSection>
  );
}

function OpenInvoicesSection({ summary }: { summary: IncomeSummary }): ReactElement {
  const { t } = useTranslation();
  const rows: readonly OpenInvoiceRow[] = summary.openInvoices;
  const columns: Column<OpenInvoiceRow>[] = [
    {
      key: 'date',
      header: 'reports.income.fields.date',
      sortValue: (row) => row.invoice.issuedAt,
      render: (row) => dayOf(row.invoice.issuedAt),
    },
    {
      key: 'document',
      header: 'reports.income.fields.document',
      render: (row) => <DocumentName invoice={row.invoice} />,
    },
    {
      key: 'customer',
      header: 'reports.income.fields.customer',
      sortValue: (row) => row.invoice.customerName ?? '',
      render: (row) => row.invoice.customerName ?? '-',
    },
    {
      key: 'ticket',
      header: 'reports.income.fields.ticket',
      render: (row) => row.invoice.ticketKey ?? '-',
    },
    {
      key: 'total',
      header: 'reports.income.fields.amount',
      sortValue: (row) => row.invoice.total,
      render: (row) => <Amount value={row.invoice.total} />,
    },
    {
      key: 'paid',
      header: 'reports.income.fields.paid',
      sortValue: (row) => row.paid,
      render: (row) => <Amount value={row.paid} />,
    },
    {
      key: 'credited',
      header: 'reports.income.fields.credited',
      sortValue: (row) => row.credited,
      render: (row) => <Amount value={row.credited} />,
    },
    {
      key: 'open',
      header: 'reports.income.fields.open',
      sortValue: (row) => row.open,
      render: (row) => (
        <span className={row.open > 0 ? styles.open : styles.clear}>
          <Amount value={row.open} />
        </span>
      ),
    },
  ];

  return (
    <ReportSection title="reports.income.sections.openInvoices">
      <Table
        columns={columns}
        rows={rows}
        rowKey={(row) => row.invoice.id}
        emptyKey="reports.income.emptyOpenInvoices"
        renderExpanded={(row) => (row.credits.length > 0 ? <CreditLines credits={row.credits} /> : null)}
        footer={rows.length > 0 && (
          <span className={styles.amount}>
            {t('reports.income.totalBilled')} <Amount value={sumRows(rows, (row) => row.invoice.total)} />
            {' · '}
            {t('reports.income.totalOpen')} <Amount value={summary.totals.openBalance} />
          </span>
        )}
      />
    </ReportSection>
  );
}

/**
 * The credit notes of the period whose bill is from another period.
 * The other notes show under their bills, thus the section is empty most of the time and then it is not shown.
 */
function OtherCreditsSection({ summary }: { summary: IncomeSummary }): ReactElement | null {
  const { t } = useTranslation();

  if (summary.otherCredits.length === 0) {
    return null;
  }

  const columns: Column<CreditRow>[] = [
    {
      key: 'date',
      header: 'reports.income.fields.date',
      sortValue: (row) => row.note.issuedAt,
      render: (row) => dayOf(row.note.issuedAt),
    },
    {
      key: 'document',
      header: 'reports.income.fields.document',
      render: (row) => <DocumentName invoice={row.note} />,
    },
    {
      key: 'customer',
      header: 'reports.income.fields.customer',
      sortValue: (row) => row.note.customerName ?? '',
      render: (row) => row.note.customerName ?? '-',
    },
    {
      key: 'original',
      header: 'reports.income.fields.creditsDocument',
      render: (row) => (row.original === null ? '-' : <DocumentName invoice={row.original} />),
    },
    {
      key: 'refundMethod',
      header: 'reports.income.fields.refundMethod',
      render: (row) => refundLabel(t, row.parts),
    },
    {
      key: 'net',
      header: 'reports.income.fields.net',
      sortValue: (row) => row.note.subtotal,
      render: (row) => <Amount value={row.note.subtotal} />,
    },
    {
      key: 'vat',
      header: 'reports.income.fields.vat',
      sortValue: (row) => row.note.vat,
      render: (row) => <Amount value={row.note.vat} />,
    },
    {
      key: 'gross',
      header: 'reports.income.fields.gross',
      sortValue: (row) => row.note.total,
      cellClassName: styles.amount,
      render: (row) => <Amount value={row.note.total} />,
    },
  ];

  return (
    <ReportSection title="reports.income.sections.otherCredits">
      <Table
        columns={columns}
        rows={summary.otherCredits}
        rowKey={(row) => row.note.id}
      />
    </ReportSection>
  );
}

function DocumentTypesSection({ summary, onExport }: { summary: IncomeSummary; onExport: () => void }): ReactElement {
  const { t } = useTranslation();
  const columns: Column<DocumentTypeLine>[] = [
    {
      key: 'docType',
      header: 'reports.income.fields.docType',
      sortValue: (line) => line.docType,
      render: (line) => t(`invoices.docType.${line.docType}`),
    },
    {
      key: 'count',
      header: 'reports.income.fields.count',
      sortValue: (line) => line.count,
      render: (line) => line.count,
    },
    {
      key: 'net',
      header: 'reports.income.fields.net',
      sortValue: (line) => line.net,
      render: (line) => <Amount value={line.net} />,
    },
    {
      key: 'vat',
      header: 'reports.income.fields.vat',
      sortValue: (line) => line.vat,
      render: (line) => <Amount value={line.vat} />,
    },
    {
      key: 'gross',
      header: 'reports.income.fields.gross',
      sortValue: (line) => line.gross,
      cellClassName: styles.amount,
      render: (line) => <Amount value={line.gross} />,
    },
  ];

  return (
    <ReportSection
      title="reports.income.breakdown"
      action={<Button onClick={onExport}><IconExcel /> {t('reports.export')}</Button>}
    >
      <Table
        columns={columns}
        rows={summary.documentLines}
        rowKey={(line) => line.docType}
        emptyKey="reports.income.empty"
      />
    </ReportSection>
  );
}

function SummaryCards({ summary }: { summary: IncomeSummary }): ReactElement {
  const { totals } = summary;

  return (
    <KpiRow>
      <KpiCard
        label="reports.income.kpi.received"
        sub="reports.income.kpi.receivedSub"
        subValues={{
          refunded: money(totals.refunded),
          net: money(totals.receivedNet),
        }}
        value={money(totals.received)}
        tone="ok"
        icon={<IconCard />}
      />
      <KpiCard
        label="reports.income.kpi.billed"
        sub="reports.income.kpi.billedSub"
        value={money(totals.billed)}
        icon={<IconReports />}
      />
      <KpiCard
        label="reports.income.kpi.net"
        sub="reports.income.kpi.netSub"
        value={money(totals.billedNet)}
        icon={<IconDoc />}
      />
      <KpiCard
        label="reports.income.kpi.vat"
        sub="reports.income.kpi.vatSub"
        value={money(totals.billedVat)}
        tone="warn"
        icon={<IconDoc />}
      />
      <KpiCard
        label="reports.income.kpi.credited"
        sub="reports.income.kpi.creditedSub"
        value={money(totals.credited)}
        tone="danger"
        icon={<IconCard />}
      />
      <KpiCard
        label="reports.income.kpi.openBalance"
        sub="reports.income.kpi.openBalanceSub"
        value={money(totals.openBalance)}
        tone="navy"
        icon={<IconDoc />}
      />
    </KpiRow>
  );
}

/**
 * The income of the garage over a period that the garage selects:
 * the money that arrived by payment method, the receipts, the tax invoices
 * on open account, and the credit notes.
 */
export default function IncomeReport(): ReactElement {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [preset, setPreset] = useState<PeriodPreset | null>(PeriodPreset.ThisMonth);
  const [range, setRange] = useState<DateRange>(() => presetRange(PeriodPreset.ThisMonth, new Date()));

  useEffect(() => {
    let isMounted = true;
    const load = (): Promise<void> => listInvoices()
      .then((rows) => {
        if (isMounted) {
          setInvoices(rows);
        }
      })
      .catch((error: unknown) => {
        dispatch(showError(error));
      });

    void load();
    const unsubscribe = subscribeToInvoices(() => void load());

    return () => {
      isMounted = false;
      unsubscribe();
    };
  }, [dispatch]);

  const summary: IncomeSummary = useMemo(() => summarise(invoices, range), [invoices, range]);

  const pickPreset = (value: string): void => {
    if (!isPeriodPreset(value)) {
      return;
    }

    setPreset(value);
    setRange(presetRange(value, new Date()));
  };

  /**
   * A typed date removes the preset name.
   * The dates on the screen are the truth, and "this month" over other dates is false.
   */
  const editRange = (patch: Partial<DateRange>): void => {
    setPreset(null);
    setRange((previous) => ({ ...previous, ...patch }));
  };

  /**
   * The cells are numbers and not formatted text.
   * Thus the sheet formats them, and the accountant can sum a column.
   */
  const exportSheet = (): void => {
    downloadXlsx(`income-${range.from || 'start'}-${range.to || 'today'}`, {
      name: t('reports.tabs.income'),
      columns: [
        { header: t('reports.income.fields.docType'), width: 24 },
        { header: t('reports.income.fields.count'), width: 10, format: 'int' },
        { header: t('reports.income.fields.net'), width: 14, format: 'money' },
        { header: t('reports.income.fields.vat'), width: 14, format: 'money' },
        { header: t('reports.income.fields.gross'), width: 14, format: 'money' },
      ],
      rows: summary.documentLines.map((line) => [
        t(`invoices.docType.${line.docType}`),
        line.count,
        line.net,
        line.vat,
        line.gross,
      ]),
    });
  };

  return (
    <>
      <FilterBar>
        <Filter label="reports.income.filters.period">
          {(id) => (
            <select id={id} value={preset ?? ''} onChange={(event) => pickPreset(event.target.value)}>
              {preset === null && <option value="">{t('reports.income.periods.custom')}</option>}
              {PRESETS.map((option) => (
                <option key={option} value={option}>{t(`reports.income.periods.${option}`)}</option>
              ))}
            </select>
          )}
        </Filter>

        <Filter label="reports.income.filters.from">
          {(id) => (
            <input id={id} type="date" value={range.from} onChange={(event) => editRange({ from: event.target.value })} />
          )}
        </Filter>

        <Filter label="reports.income.filters.to">
          {(id) => (
            <input id={id} type="date" value={range.to} onChange={(event) => editRange({ to: event.target.value })} />
          )}
        </Filter>

        <Button variant="primary" onClick={() => warnIfBlocked(printIncomeReport(summary, range))}>
          <IconPrint /> {t('reports.income.pdf')}
        </Button>
      </FilterBar>

      <SummaryCards summary={summary} />
      <MethodsSection summary={summary} />
      <ReceiptsSection summary={summary} />
      <OpenInvoicesSection summary={summary} />
      <OtherCreditsSection summary={summary} />
      <DocumentTypesSection summary={summary} onExport={exportSheet} />
    </>
  );
}
