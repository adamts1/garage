import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  APPOINTMENT_TEXT_COLOR, AppointmentStatus, appointmentEnd, toJerusalem, type Appointment, type Worker,
} from '@garage/shared';
import { s } from '../../lib/theme';
import { STATUS_LABEL_KEYS } from './appointmentParts';
import { STATUS_COLORS, type StatusColors } from './statusColors';

/** The badge of a status, as the expense list draws its own. */
export function StatusBadge({ status }: { status: AppointmentStatus }) {
  const { t } = useTranslation();
  const colors: StatusColors = STATUS_COLORS[status];

  return (
    <Text
      style={{
        fontSize: 11,
        fontWeight: '700',
        borderRadius: 10,
        paddingHorizontal: 8,
        paddingVertical: 2,
        overflow: 'hidden',
        color: colors.text,
        backgroundColor: colors.background,
      }}
    >
      {t(STATUS_LABEL_KEYS[status])}
    </Text>
  );
}

const CANCELLED_OPACITY = 0.55;
const PRESSED_OPACITY = 0.85;

/** A cancelled card is pale. A card under a finger is a little pale, so the press shows on each colour. */
function cardOpacity(isCancelled: boolean, isPressed: boolean): number {
  if (isCancelled) {
    return CANCELLED_OPACITY;
  }

  return isPressed ? PRESSED_OPACITY : 1;
}

export interface AppointmentCardProps {
  appointment: Appointment;
  /** The worker of the appointment, when one is assigned and still on file. */
  worker: Worker | undefined;
  onPress: () => void;
  /** A narrow card for a column of the week on a tablet. It leaves out the second line. */
  isCompact?: boolean;
}

/**
 * One appointment in a list: the time, the customer, the plate, the worker and the status.
 * The card has the colour that a person picked for the appointment, as on the web.
 */
export function AppointmentCard({ appointment, worker, onPress, isCompact = false }: AppointmentCardProps) {
  const startTime: string = toJerusalem(appointment.startsAt).time;
  const endTime: string = toJerusalem(appointmentEnd(appointment)).time;
  const isCancelled: boolean = appointment.status === AppointmentStatus.Cancelled;
  const details: string = [appointment.plate, appointment.description, worker?.name].filter(Boolean).join(' · ');

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.card, {
        gap: 4,
        padding: isCompact ? 8 : 12,
        borderWidth: 0,
        backgroundColor: appointment.color,
        opacity: cardOpacity(isCancelled, pressed),
      }]}
    >
      <View style={s.rowBetween}>
        <Text style={{ fontSize: isCompact ? 12 : 13, fontWeight: '700', color: APPOINTMENT_TEXT_COLOR, opacity: 0.85 }}>
          {isCompact ? startTime : `${startTime}-${endTime}`}
        </Text>
        {appointment.status !== AppointmentStatus.Scheduled && <StatusBadge status={appointment.status} />}
      </View>
      <Text
        style={[s.h2, { color: APPOINTMENT_TEXT_COLOR }, isCancelled ? { textDecorationLine: 'line-through' } : null]}
        numberOfLines={1}
      >
        {appointment.customerName}
      </Text>
      {!isCompact && details !== '' && (
        <Text style={[s.dim, { color: APPOINTMENT_TEXT_COLOR, opacity: 0.9 }]} numberOfLines={1}>{details}</Text>
      )}
    </Pressable>
  );
}
