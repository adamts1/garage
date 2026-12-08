import {
  AppointmentStatus, dayLabel, isDay, isLiveAppointment, nextHalfHour, shiftDay, shortDayLabel,
  todayInJerusalem, weekDays, weekdayOf,
  type Appointment, type Worker,
} from '@garage/shared';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { Button } from '../../components/Button';
import { DatePicker } from '../../components/DatePicker';
import { PageHeader } from '../../components/PageHeader';
import { WEEKDAY_KEYS, useAppointments } from '../../features/appointments';
import { ChevronSide, IconChevron } from '../../icons';
import AppointmentDrawer from './AppointmentDrawer';
import DayGrid from './DayGrid';
import styles from './SchedulePage.module.css';
import WeekGrid from './WeekGrid';

/**
 * The two views of the diary.
 * The values are the text in the address of the page.
 */
enum ScheduleView {
  Day = 'day',
  Week = 'week',
}

const DAY_PARAM = 'day';
const VIEW_PARAM = 'view';
const OPEN_PARAM = 'open';
const DAYS_IN_WEEK = 7;
/** A new appointment on a day that is not today starts here until a person picks a time. */
const DEFAULT_NEW_TIME = '08:00';

/** The day and the time of a new appointment that a person started. */
interface NewSlot {
  day: string;
  time: string;
}

export interface SchedulePageProps {
  /** The staff of the garage, for the worker of an appointment. */
  workers: Worker[];
  onOpenTicket: (key: string) => void;
}

function readDay(value: string | null, today: string): string {
  return value !== null && isDay(value) ? value : today;
}

function readView(value: string | null): ScheduleView {
  return value === ScheduleView.Day ? ScheduleView.Day : ScheduleView.Week;
}

/** The time of a new appointment: the next half hour for today, the morning for each other day. */
function newTimeFor(day: string): string {
  const next = nextHalfHour();
  return next.day === day ? next.time : DEFAULT_NEW_TIME;
}

/** The appointment diary: one day on an hour axis, or one week in seven columns. */
export default function SchedulePage({ workers, onOpenTicket }: SchedulePageProps) {
  const { t } = useTranslation();
  const [searchParams, setSearchParams] = useSearchParams();
  const [newSlot, setNewSlot] = useState<NewSlot | null>(null);
  const [isShowingCancelled, setIsShowingCancelled] = useState<boolean>(false);

  const today: string = todayInJerusalem();
  const day: string = readDay(searchParams.get(DAY_PARAM), today);
  const view: ScheduleView = readView(searchParams.get(VIEW_PARAM));
  const openId: string | null = searchParams.get(OPEN_PARAM);

  const days: string[] = useMemo(
    (): string[] => (view === ScheduleView.Week ? weekDays(day) : [day]),
    [day, view],
  );
  const { appointments, isLoaded, reload } = useAppointments(days[0], days[days.length - 1]);

  const workersById: ReadonlyMap<string, Worker> = useMemo(
    (): ReadonlyMap<string, Worker> => new Map(workers.map((worker: Worker): [string, Worker] => [worker.id, worker])),
    [workers],
  );

  const shown: Appointment[] = useMemo(
    (): Appointment[] => appointments.filter(
      (appointment: Appointment): boolean =>
        isShowingCancelled || appointment.status !== AppointmentStatus.Cancelled,
    ),
    [appointments, isShowingCancelled],
  );
  const liveCount: number = appointments.filter(
    (appointment: Appointment): boolean => isLiveAppointment(appointment.status),
  ).length;
  const openAppointment: Appointment | undefined = appointments.find(
    (appointment: Appointment): boolean => appointment.id === openId,
  );

  /**
   * The day, the view and the open appointment are in the address.
   * Thus a reload keeps the place, and the strip on the board can link to one appointment.
   */
  const patchParams = useCallback((patch: Record<string, string | null>): void => {
    setSearchParams((previous: URLSearchParams): URLSearchParams => {
      const next: URLSearchParams = new URLSearchParams(previous);
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) {
          next.delete(key);
        } else {
          next.set(key, value);
        }
      }
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const step: number = view === ScheduleView.Week ? DAYS_IN_WEEK : 1;
  const openAppointmentById = useCallback((id: string): void => {
    setNewSlot(null);
    patchParams({ [OPEN_PARAM]: id });
  }, [patchParams]);
  const startNew = useCallback((slot: NewSlot): void => {
    patchParams({ [OPEN_PARAM]: null });
    setNewSlot(slot);
  }, [patchParams]);
  const closeDrawer = useCallback((): void => {
    setNewSlot(null);
    patchParams({ [OPEN_PARAM]: null });
  }, [patchParams]);
  const reloadDiary = useCallback((): void => {
    void reload();
  }, [reload]);

  /** The header button books on the day in view. In a week that holds today, it books today. */
  const headerDay: string = view === ScheduleView.Week && days.includes(today) ? today : days[0];
  const rangeLabel: string = view === ScheduleView.Day
    ? `${t(WEEKDAY_KEYS[weekdayOf(day)])} ${dayLabel(day)}`
    : `${shortDayLabel(days[0])} - ${dayLabel(days[days.length - 1])}`;

  return (
    <div className={styles.page}>
      <PageHeader
        title="appointments.title"
        count={liveCount}
        actions={
          <Button variant="primary" onClick={(): void => startNew({ day: headerDay, time: newTimeFor(headerDay) })}>
            {t('appointments.new')} ＋
          </Button>
        }
      />

      <div className={styles.toolbar}>
        <div className={styles.viewToggle} role="group" aria-label={t('appointments.view.label')}>
          <button
            type="button"
            className={view === ScheduleView.Day ? styles.on : undefined}
            onClick={(): void => patchParams({ [VIEW_PARAM]: ScheduleView.Day })}
          >
            {t('appointments.view.day')}
          </button>
          <button
            type="button"
            className={view === ScheduleView.Week ? styles.on : undefined}
            onClick={(): void => patchParams({ [VIEW_PARAM]: ScheduleView.Week })}
          >
            {t('appointments.view.week')}
          </button>
        </div>

        <div className={styles.pager}>
          {/**
            * The page is right to left. Thus the button on the right goes back in time,
            * and its arrow points to the right.
            */}
          <button
            type="button"
            className={styles.arrow}
            aria-label={t(view === ScheduleView.Week ? 'appointments.nav.previousWeek' : 'appointments.nav.previousDay')}
            onClick={(): void => patchParams({ [DAY_PARAM]: shiftDay(day, -step) })}
          >
            <IconChevron side={ChevronSide.Right} />
          </button>
          <Button onClick={(): void => patchParams({ [DAY_PARAM]: today })}>{t('appointments.nav.today')}</Button>
          <button
            type="button"
            className={styles.arrow}
            aria-label={t(view === ScheduleView.Week ? 'appointments.nav.nextWeek' : 'appointments.nav.nextDay')}
            onClick={(): void => patchParams({ [DAY_PARAM]: shiftDay(day, step) })}
          >
            <IconChevron side={ChevronSide.Left} />
          </button>
        </div>

        {/**
          * A range of dates reads from left to right, as a date does.
          * The name of a day in Hebrew reads from right to left.
          */}
        <b className={styles.rangeLabel} dir={view === ScheduleView.Week ? 'ltr' : undefined}>{rangeLabel}</b>

        <DatePicker
          value={day}
          label={t('appointments.nav.jump')}
          onChange={(picked: string): void => patchParams({ [DAY_PARAM]: picked })}
        />

        <div className={styles.spacer} />

        <label className={styles.cancelledToggle}>
          <input
            type="checkbox"
            checked={isShowingCancelled}
            onChange={(event): void => setIsShowingCancelled(event.target.checked)}
          />
          {t('appointments.showCancelled')}
        </label>
      </div>

      {!isLoaded && appointments.length === 0 && <div className="db-loading">{t('app.loading')}</div>}

      {view === ScheduleView.Day ? (
        <DayGrid
          appointments={shown}
          workersById={workersById}
          onOpen={openAppointmentById}
          onNewAt={(time: string): void => startNew({ day, time })}
        />
      ) : (
        <WeekGrid
          days={days}
          today={today}
          appointments={shown}
          workersById={workersById}
          onOpen={openAppointmentById}
          onPickDay={(picked: string): void => patchParams({ [DAY_PARAM]: picked, [VIEW_PARAM]: ScheduleView.Day })}
          onNew={(picked: string): void => startNew({ day: picked, time: newTimeFor(picked) })}
        />
      )}

      {newSlot && (
        <AppointmentDrawer
          key={`new-${newSlot.day}-${newSlot.time}`}
          appointment={null}
          initialDay={newSlot.day}
          initialTime={newSlot.time}
          workers={workers}
          onClose={closeDrawer}
          onChanged={reloadDiary}
          onOpenTicket={onOpenTicket}
        />
      )}

      {!newSlot && openAppointment && (
        <AppointmentDrawer
          key={openAppointment.id}
          appointment={openAppointment}
          initialDay={day}
          initialTime={DEFAULT_NEW_TIME}
          workers={workers}
          onClose={closeDrawer}
          onChanged={reloadDiary}
          onOpenTicket={onOpenTicket}
        />
      )}
    </div>
  );
}
