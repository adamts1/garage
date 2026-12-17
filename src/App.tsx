import { garageName, isArchived, isCancelled, listWorkers, signOut, subscribeToTable, workerMap, type Ticket, type Worker } from '@garage/shared';
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { AvatarUrlsProvider } from './components/Avatar';
import Sidebar from './app/Sidebar';
import { useLeaveGuard } from './app/useLeaveGuard';
import { takePrefetched } from './lib/prefetch';
import { isConfigured } from './lib/supabase';
import { useTickets } from './lib/useTickets';
import { BoardPage } from './pages/Board';
import { originFromState } from './pages/NewTicket/fromAppointment';
import SetupNotice from './app/SetupNotice';

/* Every screen but the board is its own chunk, fetched the first time it is
   opened. They all used to ship in the one bundle the login screen waits on,
   though most sessions only ever see the board and a ticket. The board stays
   in the main bundle: it is the first paint for nearly everyone. */
const AppraisersPage = lazy(() => import('./pages/Appraisers'));
const ArchivePage = lazy(() => import('./pages/Archive').then((m) => ({ default: m.ArchivePage })));
const CustomersPage = lazy(() => import('./pages/Customers').then((m) => ({ default: m.CustomersPage })));
const CustomerPage = lazy(() => import('./pages/Customers').then((m) => ({ default: m.CustomerPage })));
const CarPage = lazy(() => import('./pages/Car').then((m) => ({ default: m.CarPage })));
const CarsPage = lazy(() => import('./pages/Cars').then((m) => ({ default: m.CarsPage })));
const ExpensesPage = lazy(() => import('./pages/Expenses').then((m) => ({ default: m.ExpensesPage })));
const InvoicesPage = lazy(() => import('./pages/Invoices').then((m) => ({ default: m.InvoicesPage })));
const ItemsPage = lazy(() => import('./pages/Items').then((m) => ({ default: m.ItemsPage })));
const WorksPage = lazy(() => import('./pages/Works').then((m) => ({ default: m.WorksPage })));
const NewTicketPage = lazy(() => import('./pages/NewTicket').then((m) => ({ default: m.NewTicketPage })));
const SchedulePage = lazy(() => import('./pages/Schedule').then((m) => ({ default: m.SchedulePage })));
const ReportsPage = lazy(() => import('./pages/Reports').then((m) => ({ default: m.ReportsPage })));
const SuppliersPage = lazy(() => import('./pages/Suppliers').then((m) => ({ default: m.SuppliersPage })));
const TicketPage = lazy(() => import('./pages/Ticket').then((m) => ({ default: m.TicketPage })));
const LegacyTicketPage = lazy(() => import('./pages/Ticket/LegacyTicketPage'));
const WorkersPage = lazy(() => import('./pages/Workers').then((m) => ({ default: m.WorkersPage })));

export const ticketPath = (key: string) => `/tickets/${encodeURIComponent(key)}`;

/* The ticket key comes from the URL, not from state, so this needs its own
   component to call useParams. Kept at module scope — declared inside App it
   would be a new component type on every render, and the ticket page would
   remount, losing its scroll and any half-typed edit, on every keystroke. */
function TicketRoute({ tickets, ...rest }: {
  tickets: Ticket[];
} & Omit<React.ComponentProps<typeof TicketPage>, 'ticket'>) {
  const { key } = useParams();
  const ticket = tickets.find((x) => x.k === key);

  /* Not in the board's list: an imported card from the previous system (RB-…),
     which listTickets leaves out and is fetched on its own — or a key that
     matches nothing at all (a typo, another garage's link), which that page
     says plainly. No loading branch for the list itself: the routes render
     only once the tickets have arrived. */
  if (!ticket) return <LegacyTicketPage ticketKey={key ?? ''} />;
  return <TicketPage ticket={ticket} {...rest} />;
}

/**
 * The new-ticket page can open from an appointment in the diary.
 * The diary sends the values in the navigation state, and this component
 * reads them one time. A later render does not start the form again.
 */
function NewTicketRoute(props: Omit<React.ComponentProps<typeof NewTicketPage>, 'initial' | 'appointmentId'>) {
  const location = useLocation();
  const [origin] = useState(() => originFromState(location.state));

  return <NewTicketPage {...props} initial={origin?.initial} appointmentId={origin?.appointmentId} />;
}

/**
 * The extra class of the main panel for a path.
 * The classes are in styles.css, next to the rules of the panel.
 */
function mainClassFor(pathname: string): string {
  if (pathname === '/') {
    return ' board-full';
  }
  if (pathname === '/schedule') {
    return ' page-tall';
  }

  return '';
}

export default function App() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { tickets, setTickets, saveTicket, cancel, loading, error } = useTickets();   // Supabase-backed, live

  /* Unsaved edits on an open ticket. Held here, above the routes, because every
     way out of that page — the sidebar, the browser's Back, signing out — starts
     outside it. */
  const leaveGuard = useLeaveGuard();
  // Stable, or the intake form would report itself clean and dirty on every render.
  const { setUnsaved } = leaveGuard;
  const setIntakeStarted = useCallback(
    (started: boolean) => setUnsaved(started, 'newTicket.confirmLeave'),
    [setUnsaved],
  );

  // Name the browser tab after the garage — several are often open at once.
  useEffect(() => { document.title = garageName(); }, []);

  /* The garage's own staff. Empty is a valid state — a newly onboarded garage
     has entered nobody yet — so every consumer resolves a code through
     workerChip() and falls back to "unassigned" rather than indexing in. */
  const [workers, setWorkers] = useState<Worker[]>([]);

  // Retired workers stay in the map on purpose: a closed ticket must keep
  // showing who did the job, even after they leave.
  const workerChips = useMemo(() => workerMap(workers), [workers]);

  useEffect(() => {
    if (!isConfigured) return;
    let live = true;
    // Usually already in flight, started at sign-in.
    takePrefetched('workers')
      .then((team) => { if (live) setWorkers(team); })
      .catch(() => {});   // an empty picker beats a crash
    return () => { live = false; };
  }, []);

  /* The board's avatars and the table's מכונאי column read from this list, so an
     edit on the workers screen has to reach them. Subscribing rather than
     passing a callback down also covers the other device: two people are often
     on the board while a third fixes a name. */
  useEffect(() => {
    if (!isConfigured) return;
    return subscribeToTable('garage_workers', () => {
      listWorkers().then(setWorkers).catch(() => {});   // a stale chip beats a crash
    });
  }, []);

  /* The sidebar is a narrow rail that opens over the page on hover (its own
     state, so hovering never re-renders the app), or pinned open beside it. */
  const [pinned, setPinned] = useState(false);

  /* Paid tickets that have aged past the cutoff leave the board for the
     archive. Derived, so it recomputes as time passes — no stored flag to keep
     in sync. */
  const activeTickets = useMemo(() => tickets.filter((x) => !isArchived(x)), [tickets]);
  /* Money and workload are about jobs that happened. A cancelled ticket is kept
     on file and listed under its customer and in the archive, but counts for
     nothing in a report. */
  const liveTickets = useMemo(() => tickets.filter((x) => !isCancelled(x)), [tickets]);

  const openTicket = useCallback((k: string) => navigate(ticketPath(k)), [navigate]);

  return (
    <AvatarUrlsProvider workers={workers}>
    <div className={`app-shell${pinned ? '' : ' rail'}`}>
      <Sidebar
        activeCount={activeTickets.length}
        workers={workers}
        pinned={pinned}
        onPinToggle={() => setPinned((v) => !v)}
        onSignOut={() => {
          void leaveGuard.confirmDiscard().then((ok) => { if (ok) void signOut(); });
        }}
      />

      {/**
        * The board runs edge to edge and does not scroll. The diary is as tall
        * as the screen at least. Each other screen keeps its normal scroll.
        */}
      <main className={`main-content${isConfigured && !loading ? mainClassFor(pathname) : ''}`}>
        <section className="panel">
          {error && <div className="db-error">{t('app.supabaseError', { error })}</div>}

          {!isConfigured ? (
            <SetupNotice />
          ) : loading ? (
            <div className="db-loading">{t('app.loading')}</div>
          ) : (
            <Suspense fallback={<div className="db-loading">{t('app.loading')}</div>}>
              <Routes>
                <Route
                  path="/tickets/new"
                  element={
                    <NewTicketRoute
                      tickets={tickets}
                      setTickets={setTickets}
                      workers={workers}
                      onDone={() => navigate('/')}
                      onCancel={() => navigate('/')}
                      onOpenTicket={openTicket}
                      onDirtyChange={setIntakeStarted}
                    />
                  }
                />

                <Route
                  path="/"
                  element={
                    <BoardPage
                      tickets={activeTickets}
                      setTickets={setTickets}
                      workers={workers}
                      workerChips={workerChips}
                      onNewTicket={() => navigate('/tickets/new')}
                      onOpenTicket={openTicket}
                    />
                  }
                />

                <Route
                  path="/tickets/:key"
                  element={
                    <TicketRoute
                      tickets={tickets}
                      saveTicket={saveTicket}
                      workers={workers}
                      workerChips={workerChips}
                      onBack={() => navigate('/')}
                      onCancelTicket={cancel}
                      onDirtyChange={leaveGuard.setUnsaved}
                    />
                  }
                />

                <Route path="/schedule" element={<SchedulePage workers={workers} onOpenTicket={openTicket} />} />
                <Route path="/invoices" element={<InvoicesPage onOpenTicket={openTicket} tickets={tickets} />} />
                <Route path="/expenses" element={<ExpensesPage />} />
                <Route path="/suppliers" element={<SuppliersPage />} />
                <Route path="/customers" element={<CustomersPage tickets={tickets} />} />
                <Route
                  path="/customers/:id"
                  element={<CustomerPage tickets={tickets} onOpenTicket={openTicket} />}
                />
                <Route path="/cars" element={<CarsPage tickets={tickets} />} />
                <Route path="/cars/:id" element={<CarPage tickets={tickets} onOpenTicket={openTicket} />} />
                <Route path="/appraisers" element={<AppraisersPage />} />
                <Route path="/workers" element={<WorkersPage />} />
                <Route path="/items" element={<ItemsPage />} />
                <Route path="/works" element={<WorksPage />} />
                <Route path="/reports" element={<ReportsPage tickets={liveTickets} />} />
                <Route
                  path="/archive"
                  element={
                    <ArchivePage
                      tickets={tickets}
                      workerChips={workerChips}
                      onOpenTicket={openTicket}
                    />
                  }
                />

                {/* A mistyped or stale URL lands on the board rather than a blank
                    panel. replace, so Back does not bounce off the bad path. */}
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          )}
        </section>
      </main>
    </div>
    </AvatarUrlsProvider>
  );
}
