import { isGarageAdmin, type Ticket } from '@garage/shared';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { TabPanel, Tabs, type TabDef } from '../../components/Tabs';
import { IconPrint } from '../../icons';
import { showErrorKey, showSuccess, useAppDispatch } from '../../store';
import AgingReport from './AgingReport';
import BookkeepingExport from './BookkeepingExport';
import CustomerReport from './CustomerReport';
import DriveBackup from './DriveBackup';
import IncomeReport from './IncomeReport';
import ObligoReport from './ObligoReport';

/* Four reports and the bookkeeper's export, one page.
 *
 * Tabs rather than four routes, because a garage comparing what it is owed
 * against what it owes switches between them in the same breath, and a page
 * load between the two questions is a page load in the middle of a thought.
 *
 * Only the selected panel is mounted. Each report loads its own data — invoices
 * for income, expenses for obligo and aging — and mounting all four would have
 * the page fetch three tables nobody is looking at, then keep them live over a
 * realtime subscription for the rest of the session.
 */
type ReportId = 'income' | 'obligo' | 'aging' | 'customers' | 'bookkeeping' | 'backup';

const TABS: readonly TabDef<ReportId>[] = [
  { id: 'income', label: 'reports.tabs.income' },
  { id: 'obligo', label: 'reports.tabs.obligo' },
  { id: 'aging', label: 'reports.tabs.aging' },
  { id: 'customers', label: 'reports.tabs.customers' },
  { id: 'bookkeeping', label: 'reports.tabs.bookkeeping' },
];

/**
 * The Drive backup tab. Only a garage admin sees it, because only an admin
 * can connect or remove the Drive of the garage.
 */
const BACKUP_TAB: TabDef<ReportId> = { id: 'backup', label: 'reports.tabs.backup' };

/**
 * The tabs that are a screen of actions and not a report.
 * They have their own title and no print button.
 */
const ACTION_TABS: readonly ReportId[] = ['bookkeeping', 'backup'];

/**
 * The tabs that print their own sheet.
 * The print button of the page prints the screen, thus these tabs do not show it.
 */
const OWN_SHEET_TABS: readonly ReportId[] = ['income'];

/**
 * The query parameter that the Google connection puts on the address
 * when it sends the browser back, and the result values it can have.
 */
const DRIVE_RESULT_PARAM = 'drive';

enum DriveConnectResult {
  Connected = 'connected',
  Denied = 'denied',
  Error = 'error',
}

export default function ReportsPage({ tickets }: { tickets: Ticket[] }) {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const [searchParams, setSearchParams] = useSearchParams();
  const driveResult = searchParams.get(DRIVE_RESULT_PARAM);
  const [tab, setTab] = useState<ReportId>(driveResult === null ? 'income' : 'backup');
  const tabs: readonly TabDef<ReportId>[] = isGarageAdmin() ? [...TABS, BACKUP_TAB] : TABS;
  const isActionTab = ACTION_TABS.includes(tab);
  const hasPagePrint: boolean = !isActionTab && !OWN_SHEET_TABS.includes(tab);

  /**
   * The browser comes back from Google with the result on the address.
   * The page tells the result one time and then removes it from the address,
   * so that a reload does not tell it again.
   */
  useEffect(() => {
    if (driveResult === null) {
      return;
    }

    if (driveResult === DriveConnectResult.Connected) {
      dispatch(showSuccess('driveBackup.connected'));
    } else if (driveResult === DriveConnectResult.Denied) {
      dispatch(showErrorKey('driveBackup.denied'));
    } else {
      dispatch(showErrorKey('driveBackup.connectFailed'));
    }

    setSearchParams({}, { replace: true });
  }, [driveResult, dispatch, setSearchParams]);

  return (
    <>
      <PageHeader
        /* The bookkeeping export is not a report about the garage's customers,
           so it does not borrow that title. */
        title={isActionTab ? `reports.tabs.${tab}` : 'reports.title'}
        subtitle={`reports.subtitles.${tab}`}
        actions={
          /* Print stays on the shell: it prints what is on screen, and what is
             on screen is whichever report is open. Export does not — each report
             exports its own columns, so its button lives with its table.
             Not on the bookkeeping export: it is a screen of actions, not a
             report, and there is nothing on it worth a sheet of paper. */
          !hasPagePrint ? undefined : (
            <Button onClick={() => window.print()}>
              <IconPrint /> {t('reports.print')}
            </Button>
          )
        }
      />

      <Tabs tabs={tabs} selected={tab} onSelect={setTab} label="reports.title" />

      <TabPanel id={tab}>
        {tab === 'income' && <IncomeReport />}
        {tab === 'obligo' && <ObligoReport />}
        {tab === 'aging' && <AgingReport tickets={tickets} />}
        {tab === 'customers' && <CustomerReport tickets={tickets} />}
        {tab === 'bookkeeping' && <BookkeepingExport />}
        {tab === 'backup' && <DriveBackup />}
      </TabPanel>
    </>
  );
}
