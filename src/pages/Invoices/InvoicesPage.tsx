import { money, shekelRounded } from '@garage/shared';
import type { Invoice, Ticket } from '@garage/shared';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { EmptyState } from '../../components/EmptyState';
import { ClearFilters, Filter, FilterBar } from '../../components/FilterBar';
import { KpiCard, KpiRow } from '../../components/KpiCard';
import { PageHeader } from '../../components/PageHeader';
import { Pill } from '../../components/Pill';
import { PagedTable, type Column } from '../../components/Table';
import { IconCard, IconCheck, IconDoc } from '../../icons';
import InvoiceDetail from './InvoiceDetail';
import UnissuedSales from './UnissuedSales';
import styles from './InvoicesPage.module.css';
import { useInvoices, type DocTypeFilter, type StatusFilter } from './useInvoices';

const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('he-IL') : '-');

export interface InvoicesPageProps {
  onOpenTicket: (key: string) => void;
  /** Only for the printed copy: grouping its lines, and naming the car.
   *  Nothing on this screen reads a ticket for a figure — see the note below,
   *  which is the rule these tickets must not be used to break. */
  tickets: Ticket[];
}

/* Invoices are READ from the stored, immutable invoices table — one row per
   real document iCount issued. Nothing here recomputes anything from live
   tickets (the §3.1 bug): number, VAT and totals are whatever was frozen at
   issue. See docs/PRODUCTION.md §4a. */
export default function InvoicesPage({ onOpenTicket, tickets }: InvoicesPageProps) {
  const { t } = useTranslation();
  const inv = useInvoices();

  const docLabel = (d: Invoice['docType']) => t(`invoices.docType.${d}`);
  const statusLabel = (s: Invoice['status']) => t(`invoices.status.${s}`);
  const statusTone = (s: Invoice['status']) => (s === 'issued' ? 'ok' as const : 'danger' as const);

  const columns: Column<Invoice>[] = [
    {
      key: 'docnum',
      header: 'invoices.fields.docnum',
      width: 96,
      sortValue: (i) => i.docnum,
      render: (i) => <b className={styles.docnum}>{i.docnum}</b>,
    },
    {
      key: 'customer',
      header: 'invoices.fields.customer',
      sortValue: (i) => i.customerName ?? '',
      render: (i) => i.customerName ?? '-',
    },
    {
      key: 'issuedAt',
      header: 'invoices.fields.issuedAt',
      width: 110,
      /* Sorts on the ISO timestamp while the cell shows a Hebrew short date,
         which as text would order by day-of-month. */
      sortValue: (i) => i.issuedAt ?? '',
      cellClassName: styles.muted,
      render: (i) => fmt(i.issuedAt),
    },
    {
      key: 'docType',
      header: 'invoices.fields.docType',
      width: 170,
      sortValue: (i) => i.docType,
      cellClassName: styles.muted,
      render: (i) => docLabel(i.docType),
    },
    {
      key: 'total',
      header: 'invoices.fields.total',
      width: 120,
      sortValue: (i) => i.total,
      render: (i) => <strong>{money(i.total)}</strong>,
    },
    {
      key: 'status',
      header: 'invoices.fields.status',
      width: 120,
      sortValue: (i) => i.status,
      render: (i) => <Pill tone={statusTone(i.status)}>{statusLabel(i.status)}</Pill>,
    },
    {
      key: 'allocation',
      header: 'invoices.fields.allocation',
      width: 130,
      cellClassName: styles.muted,
      render: (i) => i.allocationNumber ?? '-',
    },
  ];

  const body = () => {
    if (inv.loading) {
      return <EmptyState title="invoices.loading" icon={<IconDoc />} />;
    }
    if (inv.invoices.length === 0) {
      return (
        <EmptyState
          title="invoices.emptyTitle"
          body="invoices.emptyBody"
          icon={<IconDoc />}
          large
        />
      );
    }
    if (inv.shown.length === 0) {
      return (
        <EmptyState title="invoices.noMatchTitle" body="invoices.noMatchBody" icon={<IconDoc />} />
      );
    }

    return (
      <>
        <PagedTable
          columns={columns}
          rows={inv.shown}
          rowKey={(i) => i.id}
          onRowClick={(i) => inv.setSelectedId(i.id)}
          isRowSelected={(i) => i.id === inv.selectedId}
          footer={
            <span className={styles.footRow}>
              <span>{t(inv.filtered ? 'invoices.netFiltered' : 'invoices.net')}</span>
              <strong>{money(inv.shownNet)}</strong>
              <span className={styles.muted}>
                {t('invoices.showing', { shown: inv.shown.length, total: inv.invoices.length })}
              </span>
            </span>
          }
        />
        <p className={styles.hint}>{t('invoices.rowHint')}</p>
      </>
    );
  };

  return (
    <>
      <PageHeader
        title="invoices.title"
        subtitle="invoices.subtitle"
        actions={inv.canIssue && (
          <>
            {/* Admin: prove the card terminal set-up, charging nothing. */}
            <Button onClick={() => void inv.checkTerminal()}>{t('terminalCheck.open')}</Button>
            {/* A document with no ticket behind it. Offered here rather than on
                the board because that is what it is: a sale that never became a
                job. Admin only — the Edge Function refuses a member either way. */}
            <Button variant="primary" onClick={() => void inv.counterSale()} disabled={inv.issuing}>
              <IconDoc /> {inv.issuing ? t('counterSale.issuing') : t('counterSale.open')}
            </Button>
          </>
        )}
      />

      {/* Above the ledger: a sale here is money the garage took or is owed
          with no document yet, which matters more than any row below. */}
      <UnissuedSales
        sales={inv.unissued}
        onIssueAgain={(u) => void inv.counterSale(u)}
        onSettle={(u, outcome) => void inv.settleSale(u, outcome)}
      />

      <KpiRow>
        <KpiCard
          label="invoices.kpi.issued"
          value={shekelRounded(inv.totals.issued)}
          sub="invoices.kpi.issuedSub"
          subValues={{ count: inv.totals.issuedCount }}
          tone="navy"
          icon={<IconDoc />}
        />
        <KpiCard
          label="invoices.kpi.receipts"
          value={String(inv.totals.receiptCount)}
          sub="invoices.kpi.receiptsSub"
          tone="ok"
          icon={<IconCheck />}
        />
        <KpiCard
          label="invoices.kpi.cancelled"
          value={String(inv.totals.cancelledCount)}
          sub="invoices.kpi.cancelledSub"
          tone="danger"
          icon={<IconCard />}
        />
        {/* Money handed back. Beside the takings rather than folded into them:
            "we billed 40k and refunded 3k" is two facts a garage acts on
            separately, and the first card already has the second subtracted. */}
        <KpiCard
          label="invoices.kpi.credited"
          value={shekelRounded(inv.totals.credited)}
          sub="invoices.kpi.creditedSub"
          subValues={{ count: inv.totals.partiallyCreditedCount }}
          tone="danger"
          icon={<IconCard />}
        />
      </KpiRow>

      <FilterBar>
        <Filter label="invoices.filters.search">
          {(id) => (
            <input
              id={id}
              value={inv.query}
              onChange={(e) => inv.setQuery(e.target.value)}
              placeholder={t('invoices.filters.searchPlaceholder')}
            />
          )}
        </Filter>

        <Filter label="invoices.filters.docType">
          {(id) => (
            <select
              id={id}
              value={inv.docType}
              onChange={(e) => inv.setDocType(e.target.value as DocTypeFilter)}
            >
              <option value="all">{t('invoices.filters.allDocTypes')}</option>
              <option value="invoice_receipt">{t('invoices.docType.invoice_receipt')}</option>
              <option value="credit_note">{t('invoices.docType.credit_note')}</option>
            </select>
          )}
        </Filter>

        <Filter label="invoices.filters.status">
          {(id) => (
            <select
              id={id}
              value={inv.status}
              onChange={(e) => inv.setStatus(e.target.value as StatusFilter)}
            >
              <option value="all">{t('invoices.filters.allStatuses')}</option>
              <option value="issued">{t('invoices.status.issued')}</option>
              <option value="cancelled">{t('invoices.status.cancelled')}</option>
            </select>
          )}
        </Filter>

        <ClearFilters show={inv.filtered} onClick={inv.clear} />
      </FilterBar>

      <section className={styles.card}>{body()}</section>

      {inv.selected && (
        <InvoiceDetail
          invoice={inv.selected}
          docLabel={docLabel}
          statusLabel={statusLabel}
          statusTone={statusTone}
          onOpenTicket={onOpenTicket}
          ticket={tickets.find((x) => x.k === inv.selected?.ticketKey)}
          creditable={inv.selectedCreditable}
          canCredit={inv.canCredit}
          onCredit={() => void inv.credit(inv.selected!)}
          busy={inv.crediting}
          onClose={() => inv.setSelectedId(null)}
        />
      )}
    </>
  );
}
