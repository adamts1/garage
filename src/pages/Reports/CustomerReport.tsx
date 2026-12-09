import { COLUMNS, money, VAT, type Status, type Ticket } from '@garage/shared';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { ClearFilters, Filter, FilterBar } from '../../components/FilterBar';
import { KpiCard, KpiRow } from '../../components/KpiCard';
import type { Column } from '../../components/Table';
import { IconCustomers, IconDoc, IconPrint, IconReports, IconTickets } from '../../icons';
import { warnIfBlocked } from '../../lib/print';
import { printCustomerReport } from './customerReportDoc';
import styles from './ReportsPage.module.css';
import { ReportTable, useReportTable } from './ReportTable';
import { useCustomerReport, type DocFilter, type ReportRow } from './useCustomerReport';

const vatPercent = Math.round(VAT * 100);

/**
 * What each customer is worth, from the work cards of the customer.
 * The PDF button prints all the rows that the filters keep, not only the page on the screen.
 */
export default function CustomerReport({ tickets }: { tickets: Ticket[] }) {
  const { t } = useTranslation();
  const report = useCustomerReport(tickets);

  const columns: Column<ReportRow>[] = [
    {
      key: 'name',
      header: 'reports.fields.customer',
      sortValue: (r) => r.name,
      /* The number under the name, because it is what the row is grouped by —
         it used to be a sequential 1001+i that identified nothing and changed
         whenever a filter did. */
      render: (r) => (
        <>
          <div className={styles.name}>{r.name}</div>
          <div className={styles.sub}>{r.phone}</div>
        </>
      ),
    },
    { key: 'tickets', header: 'reports.fields.tickets', sortValue: (r) => r.tickets, render: (r) => r.tickets },
    { key: 'net', header: 'reports.fields.net', sortValue: (r) => r.net, render: (r) => money(r.net) },
    {
      key: 'vat',
      /* The rate is part of the heading, so it is interpolated rather than
         baked into the Hebrew string. */
      renderHeader: () => t('reports.fields.vat', { percent: vatPercent }),
      sortValue: (r) => r.vat,
      render: (r) => money(r.vat),
    },
    {
      key: 'gross',
      header: 'reports.fields.gross',
      sortValue: (r) => r.gross,
      cellClassName: styles.amount,
      render: (r) => money(r.gross),
    },
    {
      key: 'balance',
      header: 'reports.fields.balance',
      sortValue: (r) => r.balance,
      render: (r) => (
        <span className={r.balance > 0 ? styles.open : styles.clear}>{money(r.balance)}</span>
      ),
    },
    { key: 'avg', header: 'reports.fields.avg', sortValue: (r) => r.avg, render: (r) => money(r.avg) },
  ];

  const table = useReportTable(report.rows, columns, { key: 'gross', dir: -1 });

  const printSheet = (): void => {
    warnIfBlocked(printCustomerReport({
      query: report.query,
      status: report.status,
      docFilter: report.docFilter,
      rows: table.sorted,
      totals: report.totals,
    }));
  };

  return (
    <>
      <FilterBar>
        <Filter label="reports.filters.customer">
          {(id) => (
            <input
              id={id}
              value={report.query}
              onChange={(e) => report.setQuery(e.target.value)}
              placeholder={t('reports.filters.customerPlaceholder')}
            />
          )}
        </Filter>

        <Filter label="reports.filters.status">
          {(id) => (
            <select
              id={id}
              value={report.status}
              onChange={(e) => report.setStatus(e.target.value as Status | 'all')}
            >
              <option value="all">{t('reports.filters.allStatuses')}</option>
              {COLUMNS.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          )}
        </Filter>

        <Filter label="reports.filters.doc">
          {(id) => (
            <select
              id={id}
              value={report.docFilter}
              onChange={(e) => report.setDocFilter(e.target.value as DocFilter)}
            >
              <option value="all">{t('reports.filters.docAll')}</option>
              <option value="paid">{t('reports.filters.docPaid')}</option>
              <option value="open">{t('reports.filters.docOpen')}</option>
              <option value="none">{t('reports.filters.docNone')}</option>
            </select>
          )}
        </Filter>

        <ClearFilters show={report.filtered} onClick={report.clear} />

        <Button variant="primary" onClick={printSheet}>
          <IconPrint /> {t('reports.pdf')}
        </Button>
      </FilterBar>

      <KpiRow>
        <KpiCard label="reports.kpi.gross" sub="reports.kpi.grossSub" value={money(report.totals.gross)} tone="ok" icon={<IconReports />} />
        <KpiCard label="reports.kpi.net" sub="reports.kpi.netSub" value={money(report.totals.net)} icon={<IconDoc />} />
        <KpiCard label="reports.kpi.vat" sub="reports.kpi.vatSub" subValues={{ percent: vatPercent }} value={money(report.totals.vat)} tone="warn" icon={<IconDoc />} />
        <KpiCard label="reports.kpi.tickets" sub="reports.kpi.ticketsSub" value={String(report.totals.count)} icon={<IconTickets />} />
        <KpiCard label="reports.kpi.customers" sub="reports.kpi.customersSub" value={String(report.totals.customers)} icon={<IconCustomers />} />
        <KpiCard label="reports.kpi.avg" sub="reports.kpi.avgSub" value={money(report.totals.avg)} icon={<IconReports />} />
      </KpiRow>

      <section className={styles.tableCard}>
        <h3 className={styles.tableTitle}>{t('reports.breakdown', { count: report.rows.length })}</h3>

        <ReportTable
          state={table}
          columns={columns}
          rowKey={(row) => row.id}
          emptyKey="reports.empty"
        />
      </section>
    </>
  );
}
