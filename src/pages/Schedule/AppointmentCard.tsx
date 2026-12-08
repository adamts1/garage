import {
  APPOINTMENT_TEXT_COLOR, AppointmentStatus, appointmentEnd, toJerusalem, type Appointment, type Worker,
} from '@garage/shared';
import type { CSSProperties } from 'react';
import { useTranslation } from 'react-i18next';
import { Pill } from '../../components/Pill';
import { STATUS_LABEL_KEYS, STATUS_TONES } from '../../features/appointments';
import styles from './SchedulePage.module.css';


export interface AppointmentCardProps {
  appointment: Appointment;
  /** The worker of the appointment, when one is assigned and still on file. */
  worker: Worker | undefined;
  onOpen: (id: string) => void;
  /** The place of the card on the hour axis. A card in a list has none. */
  style?: CSSProperties;
  className?: string;
}

/**
 * One appointment as a button: the time, the customer, the plate, the worker and the status.
 * The card has the colour that a person picked for the appointment. The status is a badge on it.
 */
export default function AppointmentCard({ appointment, worker, onOpen, style, className }: AppointmentCardProps) {
  const { t } = useTranslation();
  const startTime: string = toJerusalem(appointment.startsAt).time;
  const endTime: string = toJerusalem(appointmentEnd(appointment)).time;
  const isCancelled: boolean = appointment.status === AppointmentStatus.Cancelled;
  const classes: string = [styles.card, isCancelled ? styles.cancelled : '', className].filter(Boolean).join(' ');

  return (
    <button
      type="button"
      className={classes}
      style={{ ...style, background: appointment.color, color: APPOINTMENT_TEXT_COLOR }}
      onClick={(event): void => {
        /** The hour axis under the card opens a new appointment on a press. This press is for the card. */
        event.stopPropagation();
        onOpen(appointment.id);
      }}
    >
      <span className={styles.cardTime} dir="ltr">{startTime}-{endTime}</span>
      <span className={styles.cardName}>{appointment.customerName}</span>
      {appointment.plate && <span className={styles.cardMeta} dir="ltr">{appointment.plate}</span>}
      {appointment.description && <span className={styles.cardMeta}>{appointment.description}</span>}
      {worker && <span className={styles.cardMeta}>{worker.name}</span>}
      {appointment.status !== AppointmentStatus.Scheduled && (
        <Pill tone={STATUS_TONES[appointment.status]}>{t(STATUS_LABEL_KEYS[appointment.status])}</Pill>
      )}
    </button>
  );
}
