import { Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  AppointmentStatus, appointmentsOfDay, toJerusalem, todayInJerusalem, type Appointment,
} from '@garage/shared';
import { C, s } from '../../lib/theme';
import { useAppointments } from '../../lib/useAppointments';
import { STATUS_COLORS } from './statusColors';

/**
 * The appointments of today, as one line above the ticket list.
 * A cancelled appointment is not in the line. A day with no appointment shows no line.
 */
export function TodayStrip() {
  const { t } = useTranslation();
  const router = useRouter();
  const today: string = todayInJerusalem();
  const { appointments } = useAppointments(today, today);
  const shown: Appointment[] = appointmentsOfDay(appointments ?? [], today).filter(
    (appointment: Appointment): boolean => appointment.status !== AppointmentStatus.Cancelled,
  );

  if (shown.length === 0) {
    return null;
  }

  return (
    <View style={{ gap: 6 }}>
      <Pressable onPress={(): void => router.push('/appointments')} accessibilityRole="button" hitSlop={6}>
        <Text style={[s.dim, { fontWeight: '700', color: C.slate }]}>
          {t('appointments.today.count', { count: shown.length })}
        </Text>
      </Pressable>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: 6, flexDirection: 'row-reverse' }}
      >
        {shown.map((appointment: Appointment) => (
          <Pressable
            key={appointment.id}
            onPress={(): void => router.push(`/appointments/${appointment.id}`)}
            accessibilityRole="button"
            style={{
              flexDirection: 'row-reverse',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 10,
              paddingVertical: 7,
              borderRadius: 10,
              backgroundColor: STATUS_COLORS[appointment.status].background,
            }}
          >
            <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: appointment.color }} />
            <Text style={{ fontSize: 12, fontWeight: '800', color: C.ink }}>{toJerusalem(appointment.startsAt).time}</Text>
            <Text style={{ fontSize: 12, fontWeight: '600', color: C.ink }} numberOfLines={1}>{appointment.customerName}</Text>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}
