import {
  assignableWorkers, COLUMNS, garageModules, matchesKind, shekel, showsTicketKind, ticketNumber, workerChip,
  type Status, type Ticket, type TicketKind, type Worker, type WorkerMap,
} from '@garage/shared';
import { useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { SearchBar } from '../../components/SearchBar';
import { Table, type Column } from '../../components/Table';
import { TodayStrip } from '../../features/appointments';
import { KindBadge, KindFilter } from '../../features/ticketKind';
import { IconBoard, IconEye, IconEyeOff, IconTickets } from '../../icons';
import { epicChip } from '../../lib/epic';
import { showInfo, useAppDispatch } from '../../store';
import styles from './BoardPage.module.css';
import { BOARD_ATTR, CARD_ATTR, DROP_LIST_ATTR, useBoardDrag } from './useBoardDrag';

export interface BoardPageProps {
  tickets: Ticket[];
  setTickets: Dispatch<SetStateAction<Ticket[]>>;
  /** The garage's staff. Only active ones are offered as a filter. */
  workers: Worker[];
  /** Code → chip for rendering, retired workers included. */
  workerChips: WorkerMap;
  onNewTicket: () => void;
  onOpenTicket: (k: string) => void;
}


const PRIO_RANK: Record<string, number> = { urgent: 0, high: 1, med: 2, low: 3 };

export default function BoardPage({
  tickets, setTickets, workers, workerChips, onNewTicket, onOpenTicket,
}: BoardPageProps) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [view, setView] = useState<'board' | 'table'>('board');
  const [who, setWho] = useState<string | null>(null);
  /** The kind that the board shows. Null shows every kind. */
  const [kind, setKind] = useState<TicketKind | null>(null);
  /**
   * Only a business with tickets of both kinds sees the kind on the board.
   * A mechanics garage sees the board as it was.
   */
  const showKind: boolean = useMemo(() => showsTicketKind(garageModules(), tickets), [tickets]);

  const { drag, hover, onPointerDown } = useBoardDrag({ setTickets, onOpenTicket });

  /* Off the board or back onto it. A view choice, not a status — the ticket
     keeps its column, and the table shows it either way. Persisted like any
     other edit, so the whole garage sees the same board. */
  const dispatch = useAppDispatch();
  const setHidden = (k: string, boardHidden: boolean) => {
    setTickets((prev) => prev.map((x) => (x.k === k ? { ...x, boardHidden } : x)));
    // Hidden is not gone — say where it went.
    dispatch(showInfo(boardHidden ? 'board.hiddenToast' : 'board.shownToast'));
  };

  const visible = useMemo(
    () =>
      tickets.filter((ticket) => {
        if (who && ticket.who !== who) return false;
        if (!matchesKind(ticket.kind, kind)) return false;
        if (query) {
          const hay = (ticket.k + ticket.title + ticket.plate + ticket.car + ticket.customer)
            .toLowerCase();
          if (!hay.includes(query.toLowerCase())) return false;
        }
        return true;
      }),
    [tickets, who, kind, query],
  );

  /* The table is the full list; only the board leaves the hidden ones out. */
  const onBoard = useMemo(() => visible.filter((x) => !x.boardHidden), [visible]);
  const hiddenCount = visible.length - onBoard.length;

  /* The last hand-rolled sort in the app is gone: these are the table's own
     columns, sorted by the table. `st`, `prio` and `who` sort on a rank or a
     resolved name rather than on what the cell draws — a status pill sorted as
     text would order by its Hebrew label, not by where it sits on the board. */
  const columns: Column<Ticket>[] = [
    {
      key: 'k',
      header: 'board.fields.key',
      sortValue: (ticket) => ticket.k,
      cellClassName: styles.tblKey,
      render: (ticket) => ticket.k,
    },
    {
      key: 'title',
      header: 'board.fields.title',
      sortValue: (ticket) => ticket.title,
      render: (ticket) => {
        const epic = epicChip(ticket.epic);
        return (
          <>
            <div className={styles.tblTitle}>{ticket.title || t('common.untitled')}</div>
            <span className={styles.epic} style={{ background: epic.bg, color: epic.c }}>
              {epic.t}
            </span>
            {showKind && <KindBadge ticket={ticket} />}
            {ticket.blocked && <span className={styles.blocked}>⛔ {t('board.blocked')}</span>}
            {ticket.boardHidden && <span className={styles.offBoard}>{t('board.offBoard')}</span>}
          </>
        );
      },
    },
    {
      key: 'customer',
      header: 'board.fields.customer',
      sortValue: (ticket) => ticket.customer,
      render: (ticket) => ticket.customer,
    },
    {
      key: 'plate',
      header: 'board.fields.plate',
      sortValue: (ticket) => ticket.plate,
      render: (ticket) => <span className={styles.plate}>{ticket.plate}</span>,
    },
    {
      key: 'car',
      header: 'board.fields.car',
      sortValue: (ticket) => ticket.car,
      render: (ticket) => ticket.car,
    },
    {
      key: 'st',
      header: 'board.fields.status',
      // Board order, not alphabetical order of the label.
      sortValue: (ticket) => COLUMNS.findIndex((c) => c.id === ticket.st),
      render: (ticket) => {
        const col = COLUMNS.find((c) => c.id === ticket.st);
        return (
          <span className={styles.stPill}>
            <span className={styles.dot} style={{ background: col?.dot }} />
            {col?.title}
          </span>
        );
      },
    },
    {
      key: 'who',
      header: 'board.fields.worker',
      sortValue: (ticket) => workerChip(workerChips, ticket.who).n,
      render: (ticket) => {
        const chip = workerChip(workerChips, ticket.who);
        return (
          <Avatar
            className={styles.avatar}
            initials={chip.ini}
            color={chip.bg}
            avatarPath={chip.avatarPath}
            size={30}
            title={chip.n}
          />
        );
      },
    },
    {
      key: 'prio',
      header: 'board.fields.priority',
      width: 90,
      sortValue: (ticket) => PRIO_RANK[ticket.prio] ?? 99,
      render: (ticket) => t(`board.priority.${ticket.prio}`),
    },
    {
      key: 'amount',
      header: 'board.fields.amount',
      sortValue: (ticket) => ticket.amount,
      cellClassName: styles.amount,
      render: (ticket) => (ticket.amount ? shekel(ticket.amount) : '-'),
    },
    {
      key: 'board',
      width: 150,
      render: (ticket) => (
        <Button
          size="sm"
          /* The row opens the ticket; this button must not do both. */
          onClick={(e) => { e.stopPropagation(); setHidden(ticket.k, !ticket.boardHidden); }}
        >
          {ticket.boardHidden ? <IconEye size={16} /> : <IconEyeOff size={16} />}
          {' '}
          {t(ticket.boardHidden ? 'board.showOnBoard' : 'board.hideFromBoard')}
        </Button>
      ),
    },
  ];

  const card = (ticket: Ticket) => (
    <div
      key={ticket.k}
      className={`${styles.card}${drag?.k === ticket.k ? ` ${styles.hidden}` : ''}`}
      data-k={ticket.k}
      {...{ [CARD_ATTR]: '' }}
      onPointerDown={(e) => onPointerDown(e, ticket)}
    >
      <button
        type="button"
        className={styles.hideBtn}
        title={t('board.hideFromBoard')}
        aria-label={t('board.hideFromBoard')}
        /* Stopped at pointer-down, or the card would take it as the start of a
           drag — and a drag that never moves is a click that opens the ticket. */
        onPointerDown={(e) => e.stopPropagation()}
        onClick={() => setHidden(ticket.k, true)}
      >
        <IconEyeOff size={15} />
      </button>
      <CardHead ticket={ticket} showKind={showKind} />
      <div className={styles.cardTitle}>{ticket.title}</div>
      <div className={styles.cardCar}>{ticket.car}</div>
      <CardCustomer ticket={ticket} />
    </div>
  );

  const boardView = (list: Ticket[], lane: string) => (
    <div className={styles.board} {...{ [BOARD_ATTR]: '' }}>
      {COLUMNS.map((col) => {
        const items = list.filter((ticket) => ticket.st === col.id);
        const over = Boolean(col.wip) && items.length > col.wip!;
        const dropping = hover?.col === (col.id as Status) && hover.lane === lane;

        const rendered: ReactNode[] = items.map(card);
        if (dropping && drag) {
          rendered.splice(
            hover.index,
            0,
            <div key="slot" className={styles.slot} style={{ height: drag.h }} />,
          );
        }

        return (
          <section key={col.id} className={`${styles.col}${over ? ` ${styles.wipOver}` : ''}`}>
            <header className={styles.colHead}>
              <span className={styles.dot} style={{ background: col.dot }} />
              {col.title}
              {over && <span className={styles.wip}>{t('board.wipExceeded')}</span>}
              <span className={styles.count}>
                {items.length}
                {col.wip ? `/${col.wip}` : ''}
              </span>
            </header>
            <div
              className={`${styles.list}${dropping ? ` ${styles.isTarget}` : ''}`}
              data-col={col.id}
              data-lane={lane}
              {...{ [DROP_LIST_ATTR]: '' }}
            >
              {rendered}
            </div>
          </section>
        );
      })}
    </div>
  );

  const ghost = drag ? tickets.find((ticket) => ticket.k === drag.k) : null;

  return (
    <div className={styles.jb}>
      <div className={styles.bar}>
        {/**
          * The avatars stand side by side and do not overlap. A text chip clears the filter.
          * When a filter is on, the other avatars are pale, so the chosen worker is clear.
          */}
        <div
          className={`${styles.workerFilter}${who ? ` ${styles.isFiltered}` : ''}`}
          role="group"
          aria-label={t('board.fields.worker')}
        >
          <button
            type="button"
            className={`${styles.allChip}${who ? '' : ` ${styles.on}`}`}
            aria-pressed={!who}
            onClick={() => setWho(null)}
          >
            {t('board.allWorkers')}
          </button>
          {/* Active workers only. A retired mechanic still shows on their old
              tickets, but filtering by one is noise on a live board. */}
          {assignableWorkers(workers).map((w) => (
            <button
              key={w.code}
              type="button"
              className={`${styles.avatarButton}${who === w.code ? ` ${styles.on}` : ''}`}
              title={w.name}
              aria-label={w.name}
              aria-pressed={who === w.code}
              onClick={() => setWho(who === w.code ? null : w.code)}
            >
              <Avatar
                initials={w.initials}
                color={w.color}
                avatarPath={w.avatarPath}
                size={32}
              />
            </button>
          ))}
        </div>

        <div className={styles.spacer} />

        {showKind && <KindFilter value={kind} onChange={setKind} />}

        <div className={styles.viewToggle}>
          <button
            type="button"
            className={view === 'board' ? styles.on : undefined}
            onClick={() => setView('board')}
          >
            <IconBoard /> {t('board.viewBoard')}
          </button>
          <button
            type="button"
            className={view === 'table' ? styles.on : undefined}
            onClick={() => setView('table')}
          >
            <IconTickets /> {t('board.viewTable')}
          </button>
        </div>

        <Button variant="primary" onClick={onNewTicket}>
          {t('board.newTicket')} ＋
        </Button>
      </div>

      <TodayStrip />

      <SearchBar value={query} onChange={setQuery} placeholder="board.searchPlaceholder">
        <div className={styles.spacer} />
        {/* Hidden is not gone: say how many, and where they are. */}
        {view === 'board' && hiddenCount > 0 && (
          <button type="button" className={styles.hiddenLink} onClick={() => setView('table')}>
            {t('board.hiddenCount', { count: hiddenCount })}
          </button>
        )}
        <span className={styles.shown}>
          {t('board.shown', {
            shown: view === 'board' ? onBoard.length : visible.length,
            total: tickets.length,
          })}
        </span>
      </SearchBar>

      {view === 'board' ? (
        boardView(onBoard, 'all')
      ) : (
        <Table
          columns={columns}
          rows={visible}
          rowKey={(ticket) => ticket.k}
          onRowClick={(ticket) => onOpenTicket(ticket.k)}
          defaultSort={{ key: 'k', dir: 1 }}
          emptyKey="board.empty"
          className={styles.tableWrap}
        />
      )}

      {/* The card that follows the pointer while dragging. */}
      {drag && ghost && (
        <div
          className={`${styles.card} ${styles.ghost}`}
          style={{ left: drag.x - drag.dx, top: drag.y - drag.dy, width: drag.w }}
        >
          <CardHead ticket={ghost} showKind={showKind} />
          <div className={styles.cardTitle}>{ghost.title}</div>
          <div className={styles.cardCar}>{ghost.car}</div>
          <CardCustomer ticket={ghost} />
        </div>
      )}
    </div>
  );
}

/**
 * The plate and the ticket number. People ask for a car by its ticket number,
 * so the number is on the card and they do not open the ticket to find it.
 */
function CardHead({ ticket, showKind }: { ticket: Ticket; showKind: boolean }): ReactNode {
  return (
    <div className={styles.cardHead}>
      <span className={styles.plate}>{ticket.plate}</span>
      {showKind && <KindBadge ticket={ticket} />}
      <span className={styles.cardNumber}>#{ticketNumber(ticket.k)}</span>
    </div>
  );
}

/* Who the car belongs to, so the counter can call without opening the ticket.
   Plain text, not a tel: link — the card is a drag handle, and a click on it
   opens the ticket. The phone app, where a tap is not a drag, dials instead. */
function CardCustomer({ ticket }: { ticket: Ticket }) {
  if (!ticket.customer && !ticket.phone) return null;
  return (
    <div className={styles.cardCustomer}>
      {ticket.customer && <span>{ticket.customer}</span>}
      {ticket.phone && <span dir="ltr">{ticket.phone}</span>}
    </div>
  );
}
