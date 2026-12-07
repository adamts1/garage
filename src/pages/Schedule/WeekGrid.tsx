import {
  groupByDay, shortDayLabel, weekdayOf,
  type Appointment, type DayGroup, type Worker,
} from '@garage/shared';
import { useTranslation } from 'react-i18next';
import { WEEKDAY_KEYS } from '../../features/appointments';
import AppointmentCard from './AppointmentCard';
import styles from './SchedulePage.module.css';

export interface WeekGridProps {
  /** The seven days, from Sunday. */
  days: string[];
  today: string;
  appointments: Appointment[];
  workersById: ReadonlyMap<string, Worker>;
  onOpen: (id: string) => void;
  /** A press on the head of a day opens that day on the hour axis. */
  onPickDay: (day: string) => void;
  onNew: (day: string) => void;
}

/**
 * One week as seven columns. The page is right to left, so Sunday is on the right.
 * Each column lists its appointments in the order of time.
 */
export default function WeekGrid({
  days, today, appointments, workersById, onOpen, onPickDay, onNew,
}: WeekGridProps) {
  const { t } = useTranslation();
  const groups: DayGroup[] = groupByDay(appointments, days);

  return (
    <div className={styles.week}>
      {groups.map((group: DayGroup) => (
        <section key={group.day} className={`${styles.weekDay}${group.day === today ? ` ${styles.today}` : ''}`}>
          <button type="button" className={styles.weekHead} onClick={(): void => onPickDay(group.day)}>
            <b>{t(WEEKDAY_KEYS[weekdayOf(group.day)])}</b>
            <span>{shortDayLabel(group.day)}</span>
          </button>

          <div className={styles.weekList}>
            {group.appointments.map((appointment: Appointment) => (
              <AppointmentCard
                key={appointment.id}
                appointment={appointment}
                worker={workersById.get(appointment.workerId ?? '')}
                onOpen={onOpen}
              />
            ))}
          </div>

          <button
            type="button"
            className={styles.weekAdd}
            aria-label={t('appointments.newOn', { day: shortDayLabel(group.day) })}
            onClick={(): void => onNew(group.day)}
          >
            ＋
          </button>
        </section>
      ))}
    </div>
  );
}
