import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  AppointmentStatus, appointmentEnd, toJerusalem, type Appointment, type Worker,
} from '@garage/shared';
import { C, s } from '../../lib/theme';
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

export interface AppointmentCardProps {
  appointment: Appointment;
  /** The worker of the appointment, when one is assigned and still on file. */
  worker: Worker | undefined;
  onPress: () => void;
  /** A narrow card for a column of the week on a tablet. It leaves out the second line. */
  isCompact?: boolean;
}

/** One appointment in a list: the time, the customer, the plate, the worker and the status. */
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
        /** The colour of the worker, as on the web. A card with no worker keeps the neutral one. */
        borderRightWidth: 4,
        borderRightColor: worker?.color ?? C.mist,
        backgroundColor: pressed ? C.tint : C.card,
        opacity: isCancelled ? 0.6 : 1,
      }]}
    >
      <View style={s.rowBetween}>
        <Text style={{ fontSize: isCompact ? 12 : 13, fontWeight: '700', color: C.slate }}>
          {isCompact ? startTime : `${startTime}-${endTime}`}
        </Text>
        {appointment.status !== AppointmentStatus.Scheduled && <StatusBadge status={appointment.status} />}
      </View>
      <Text
        style={[s.h2, isCancelled ? { textDecorationLine: 'line-through' } : null]}
        numberOfLines={1}
      >
        {appointment.customerName}
      </Text>
      {!isCompact && details !== '' && <Text style={s.dim} numberOfLines={1}>{details}</Text>}
    </Pressable>
  );
}
