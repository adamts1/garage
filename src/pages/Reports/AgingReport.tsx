import { money, type SupplierExpense, type Ticket } from '@garage/shared';
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { Button } from '../../components/Button';
import { ClearFilters, Filter, FilterBar } from '../../components/FilterBar';
import { KpiCard, KpiRow } from '../../components/KpiCard';
import type { Column } from '../../components/Table';
import { IconCard, IconCustomers, IconPrint, IconReports } from '../../icons';
import { warnIfBlocked } from '../../lib/print';
import { printAgingReport, type AgingSheetTotals } from './agingReportDoc';
import {
  AgingSide,
  BUCKETS,
  agingTotals,
  customerAging,
  isAgingSide,
  supplierAging,
  type AgingRow,
  type BucketId,
} from './agingRollUp';
import { DateRangeFilters } from './DateRangeFilters';
import { ALL_DATES, isRangeSet, today, type DateRange } from './localDay';
import styles from './ReportsPage.module.css';
import { ReportTable, useReportTable } from './ReportTable';
import { useExpenses } from './useExpenses';

/**
 * Gives one age cell.
 * Only the oldest column is red, because the report exists for that column.
 * When all the columns are red, no column stands out.
 */
function bucketCell(row: AgingRow, bucketId: BucketId): ReactElement | string {
  const amount: number = row.buckets[bucketId];

  if (amount === 0) {
    return '-';
  }

  if (bucketId === 'ninety') {
    return <span className={styles.open}>{money(amount)}</span>;
  }

  return money(amount);
}

function agingColumns(t: TFunction, side: AgingSide): Column<AgingRow>[] {
  const bucketColumns: Column<AgingRow>[] = BUCKETS.map((bucket) => ({
    key: bucket.id,
    header: `reports.aging.buckets.${bucket.id}`,
    sortValue: (row: AgingRow): number => row.buckets[bucket.id],
    render: (row: AgingRow) => bucketCell(row, bucket.id),
  }));

  return [
    {
      key: 'name',
      header: side === AgingSide.Customers ? 'reports.aging.fields.customer' : 'reports.aging.fields.supplier',
      sortValue: (row) => row.name,
      render: (row) => (
        <>
          <div className={styles.name}>{row.name}</div>
          {row.sub && <div className={styles.sub}>{row.sub}</div>}
        </>
      ),
    },
    ...bucketColumns,
    {
      key: 'total',
      header: 'reports.aging.fields.total',
      sortValue: (row) => row.total,
      cellClassName: styles.amount,
      render: (row) => money(row.total),
    },
    {
      key: 'oldest',
      header: 'reports.aging.fields.oldest',
      sortValue: (row) => row.oldest,
      render: (row) => t('reports.aging.days', { count: Math.max(0, row.oldest) }),
    },
  ];
}

function AgingCards({ side, totals }: { side: AgingSide; totals: AgingSheetTotals }): ReactElement {
  const isCustomers: boolean = side === AgingSide.Customers;

  return (
    <KpiRow>
      <KpiCard
        label={isCustomers ? 'reports.aging.kpi.owedToUs' : 'reports.aging.kpi.owedByUs'}
        sub="reports.aging.kpi.totalSub"
        value={money(totals.total)}
        tone={isCustomers ? 'ok' : 'warn'}
        icon={<IconReports />}
      />
      <KpiCard
        label="reports.aging.kpi.overNinety"
        sub="reports.aging.kpi.overNinetySub"
        value={money(totals.buckets.ninety)}
        tone="danger"
        icon={<IconCard />}
      />
      <KpiCard
        label="reports.aging.kpi.current"
        sub="reports.aging.kpi.currentSub"
        value={money(totals.buckets.current)}
        icon={<IconCard />}
      />
      <KpiCard
        label={isCustomers ? 'reports.aging.kpi.customers' : 'reports.aging.kpi.suppliers'}
        sub="reports.aging.kpi.countSub"
        value={String(totals.count)}
        icon={<IconCustomers />}
      />
    </KpiRow>
  );
}

/**
 * How old the debts are, in both directions.
 *
 * The total is not the point. A garage knows about how much money it is owed.
 * It does not know which part of that money is old.
 * Thus each row shows four ages, and the table sorts by the oldest debt in the row.
 * The dates filter the day on which each debt started.
 */
export default function AgingReport({ tickets }: { tickets: Ticket[] }): ReactElement {
  const { t } = useTranslation();
  const expenses: SupplierExpense[] = useExpenses();
  const [side, setSide] = useState<AgingSide>(AgingSide.Customers);
  const [range, setRange] = useState<DateRange>(ALL_DATES);
  const [now] = useState(today);

  const rows: AgingRow[] = useMemo(() => {
    if (side === AgingSide.Customers) {
      return customerAging(tickets, now, range);
    }

    return supplierAging(expenses, now, range);
  }, [side, tickets, expenses, now, range]);
  const totals: AgingSheetTotals = useMemo(() => agingTotals(rows), [rows]);

  const columns: Column<AgingRow>[] = useMemo(() => agingColumns(t, side), [t, side]);
  const table = useReportTable(rows, columns, { key: 'oldest', dir: -1 });

  const isCustomers: boolean = side === AgingSide.Customers;

  const pickSide = (value: string): void => {
    if (isAgingSide(value)) {
      setSide(value);
    }
  };

  const printSheet = (): void => {
    warnIfBlocked(printAgingReport({
      side,
      range,
      rows: table.sorted,
      totals,
    }));
  };

  return (
    <>
      <FilterBar>
        <Filter label="reports.aging.filters.side">
          {(id) => (
            <select id={id} value={side} onChange={(event) => pickSide(event.target.value)}>
              <option value={AgingSide.Customers}>{t('reports.aging.sides.customers')}</option>
              <option value={AgingSide.Suppliers}>{t('reports.aging.sides.suppliers')}</option>
            </select>
          )}
        </Filter>

        {/**
          * The label tells which date the filter reads,
          * because the two sides start a debt on different days.
          */}
        <DateRangeFilters
          range={range}
          onChange={setRange}
          fromLabel={`reports.aging.filters.from.${side}`}
          toLabel={`reports.aging.filters.to.${side}`}
        />

        <ClearFilters show={isRangeSet(range)} onClick={() => setRange(ALL_DATES)} />

        <Button variant="primary" onClick={printSheet}>
          <IconPrint /> {t('reports.pdf')}
        </Button>
      </FilterBar>

      <AgingCards side={side} totals={totals} />

      <section className={styles.tableCard}>
        <h3 className={styles.tableTitle}>{t(`reports.aging.breakdown.${side}`, { count: rows.length })}</h3>

        <ReportTable
          state={table}
          columns={columns}
          rowKey={(row) => row.id}
          emptyKey={isCustomers ? 'reports.aging.emptyCustomers' : 'reports.aging.emptySuppliers'}
        />
      </section>
    </>
  );
}
