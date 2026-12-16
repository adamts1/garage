import { money, type SupplierExpense } from '@garage/shared';
import { useMemo, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { labelOf, MultiComboBox, type ComboOption } from '../../components/ComboBox';
import { ClearFilters, Filter, FilterBar } from '../../components/FilterBar';
import { KpiCard, KpiRow } from '../../components/KpiCard';
import type { Column } from '../../components/Table';
import { IconCard, IconCustomers, IconPrint, IconReports } from '../../icons';
import { warnIfBlocked } from '../../lib/print';
import { DateRangeFilters } from './DateRangeFilters';
import { ALL_DATES, isRangeSet, today, type DateRange } from './localDay';
import { printObligoReport } from './obligoReportDoc';
import {
  ObligoGrouping,
  byMonth,
  bySupplier,
  filterBills,
  isObligoGrouping,
  obligoTotals,
  supplierOptions,
  type MonthObligo,
  type ObligoTotals,
  type SupplierObligo,
  type SupplierOption,
} from './obligoRollUp';
import styles from './ReportsPage.module.css';
import { ReportTable, useReportTable } from './ReportTable';
import { useExpenses } from './useExpenses';

const SUPPLIER_COLUMNS: Column<SupplierObligo>[] = [
  {
    key: 'supplier',
    header: 'reports.obligo.fields.supplier',
    sortValue: (row) => row.supplier,
    render: (row) => row.supplier,
  },
  {
    key: 'count',
    header: 'reports.obligo.fields.bills',
    sortValue: (row) => row.count,
    render: (row) => row.count,
  },
  {
    key: 'oldestDue',
    header: 'reports.obligo.fields.oldestDue',
    sortValue: (row) => row.oldestDue,
    render: (row) => row.oldestDue || '-',
  },
  {
    key: 'overdue',
    header: 'reports.obligo.fields.overdue',
    sortValue: (row) => row.overdue,
    /**
     * Zero is the answer that a garage wants here.
     * Thus a zero does not show in red.
     */
    render: (row) => (row.overdue > 0 ? <span className={styles.open}>{money(row.overdue)}</span> : '-'),
  },
  {
    key: 'total',
    header: 'reports.obligo.fields.total',
    sortValue: (row) => row.total,
    cellClassName: styles.amount,
    render: (row) => money(row.total),
  },
];

const MONTH_COLUMNS: Column<MonthObligo>[] = [
  {
    key: 'month',
    header: 'reports.obligo.fields.month',
    sortValue: (row) => row.month,
    render: (row) => row.month,
  },
  {
    key: 'count',
    header: 'reports.obligo.fields.bills',
    sortValue: (row) => row.count,
    render: (row) => row.count,
  },
  {
    key: 'onCheques',
    header: 'reports.obligo.fields.onCheques',
    sortValue: (row) => row.onCheques,
    render: (row) => (row.onCheques > 0 ? money(row.onCheques) : '-'),
  },
  {
    key: 'total',
    header: 'reports.obligo.fields.total',
    sortValue: (row) => row.total,
    cellClassName: styles.amount,
    render: (row) => money(row.total),
  },
];

function ObligoCards({ totals }: { totals: ObligoTotals }): ReactElement {
  return (
    <KpiRow>
      <KpiCard
        label="reports.obligo.kpi.outstanding"
        sub="reports.obligo.kpi.outstandingSub"
        value={money(totals.outstanding)}
        tone="warn"
        icon={<IconReports />}
      />
      <KpiCard
        label="reports.obligo.kpi.overdue"
        sub="reports.obligo.kpi.overdueSub"
        value={money(totals.overdue)}
        tone="danger"
        icon={<IconCard />}
      />
      <KpiCard
        label="reports.obligo.kpi.cheques"
        sub="reports.obligo.kpi.chequesSub"
        value={money(totals.onFutureCheques)}
        icon={<IconCard />}
      />
      <KpiCard
        label="reports.obligo.kpi.suppliers"
        sub="reports.obligo.kpi.suppliersSub"
        value={String(totals.suppliers)}
        icon={<IconCustomers />}
      />
    </KpiRow>
  );
}

/**
 * What the garage owes.
 *
 * Two groupings of the same bills, because they answer different questions.
 * By supplier tells to whom the garage owes money.
 * By month tells when the money leaves the account.
 * The supplier filter and the date filter apply together.
 * The dates filter the day on which the money of a bill leaves the account.
 */
export default function ObligoReport(): ReactElement {
  const { t } = useTranslation();
  const expenses: SupplierExpense[] = useExpenses();
  const [grouping, setGrouping] = useState<ObligoGrouping>(ObligoGrouping.Supplier);
  const [supplierIds, setSupplierIds] = useState<string[]>([]);
  const [range, setRange] = useState<DateRange>(ALL_DATES);
  const [now] = useState(today);

  const suppliers: SupplierOption[] = useMemo(() => supplierOptions(expenses), [expenses]);
  const supplierChoices: ComboOption[] = useMemo(
    () => suppliers.map((option) => ({
      value: option.id,
      label: option.name,
    })),
    [suppliers],
  );
  const bills: SupplierExpense[] = useMemo(
    () => filterBills(expenses, { supplierIds, range }),
    [expenses, supplierIds, range],
  );
  const totals: ObligoTotals = useMemo(() => obligoTotals(bills, now), [bills, now]);
  const supplierRows: SupplierObligo[] = useMemo(() => bySupplier(bills, now), [bills, now]);
  const monthRows: MonthObligo[] = useMemo(() => byMonth(bills), [bills]);

  const supplierTable = useReportTable(supplierRows, SUPPLIER_COLUMNS, { key: 'total', dir: -1 });
  const monthTable = useReportTable(monthRows, MONTH_COLUMNS, { key: 'month', dir: 1 });

  const isFiltered: boolean = supplierIds.length > 0 || isRangeSet(range);

  const clearFilters = (): void => {
    setSupplierIds([]);
    setRange(ALL_DATES);
  };

  const pickGrouping = (value: string): void => {
    if (isObligoGrouping(value)) {
      setGrouping(value);
    }
  };

  const printSheet = (): void => {
    /**
     * The sheet names the suppliers in the order that the person selected them,
     * as the chips show them on the screen.
     */
    const supplierNames: string[] = supplierIds.map((supplierId) => labelOf(supplierChoices, supplierId));

    warnIfBlocked(printObligoReport({
      grouping,
      supplierNames,
      range,
      totals,
      supplierRows: supplierTable.sorted,
      monthRows: monthTable.sorted,
    }));
  };

  return (
    <>
      <FilterBar>
        <Filter label="reports.obligo.filters.grouping">
          {(id) => (
            <select id={id} value={grouping} onChange={(event) => pickGrouping(event.target.value)}>
              <option value={ObligoGrouping.Supplier}>{t('reports.obligo.groupings.supplier')}</option>
              <option value={ObligoGrouping.Month}>{t('reports.obligo.groupings.month')}</option>
            </select>
          )}
        </Filter>

        <Filter label="reports.obligo.filters.supplier">
          {(id) => (
            <MultiComboBox
              inputId={id}
              options={supplierChoices}
              values={supplierIds}
              placeholder="reports.obligo.filters.allSuppliers"
              onChange={setSupplierIds}
            />
          )}
        </Filter>

        <DateRangeFilters
          range={range}
          onChange={setRange}
          fromLabel="reports.obligo.filters.from"
          toLabel="reports.obligo.filters.to"
        />

        <ClearFilters show={isFiltered} onClick={clearFilters} />

        <Button variant="primary" onClick={printSheet}>
          <IconPrint /> {t('reports.pdf')}
        </Button>
      </FilterBar>

      <ObligoCards totals={totals} />

      <section className={styles.tableCard}>
        <h3 className={styles.tableTitle}>{t(`reports.obligo.breakdown.${grouping}`)}</h3>

        {grouping === ObligoGrouping.Supplier && (
          <ReportTable
            state={supplierTable}
            columns={SUPPLIER_COLUMNS}
            rowKey={(row) => row.supplierId}
            emptyKey="reports.obligo.emptySupplier"
          />
        )}

        {grouping === ObligoGrouping.Month && (
          <ReportTable
            state={monthTable}
            columns={MONTH_COLUMNS}
            rowKey={(row) => row.month}
            emptyKey="reports.obligo.emptyMonth"
          />
        )}
      </section>
    </>
  );
}
