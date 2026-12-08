import {
  AppointmentStatus, appointmentsOfDay, toJerusalem, todayInJerusalem, type Appointment,
} from '@garage/shared';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Pill } from '../../components/Pill';
import { IconCalendar } from '../../icons';
import { STATUS_LABEL_KEYS, STATUS_TONES, schedulePath } from './status';
import styles from './TodayStrip.module.css';
import { useAppointments } from './useAppointments';

/**
 * The appointments of today, as one line above the board.
 * A cancelled appointment is not in the line. A day with no appointment shows no line.
 */
export default function TodayStrip() {
  const { t } = useTranslation();
  const today: string = todayInJerusalem();
  const { appointments } = useAppointments(today, today);
  const shown: Appointment[] = appointmentsOfDay(appointments, today).filter(
    (appointment: Appointment): boolean => appointment.status !== AppointmentStatus.Cancelled,
  );

  if (shown.length === 0) {
    return null;
  }

  return (
    <div className={styles.strip} aria-label={t('appointments.today.title')}>
      <Link to={schedulePath(today)} className={styles.title}>
        <IconCalendar /> {t('appointments.today.count', { count: shown.length })}
      </Link>

      <div className={styles.list}>
        {shown.map((appointment: Appointment) => (
          <Link
            key={appointment.id}
            to={schedulePath(today, appointment.id)}
            className={styles.item}
            style={{ borderInlineStartColor: appointment.color }}
          >
            <b>{toJerusalem(appointment.startsAt).time}</b>
            <span>{appointment.customerName}</span>
            {appointment.plate && <span className={styles.plate} dir="ltr">{appointment.plate}</span>}
            {appointment.status !== AppointmentStatus.Scheduled && (
              <Pill tone={STATUS_TONES[appointment.status]}>{t(STATUS_LABEL_KEYS[appointment.status])}</Pill>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}
