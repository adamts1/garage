/**
 * The appointment diary on the phone.
 *
 * One day is a list in the order of time. One week is seven groups, from
 * Sunday. On a tablet the seven groups stand side by side, as on the web.
 * The diary reads again when another device saves an appointment.
 */

import { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  AppointmentStatus, dayLabel, groupByDay, shiftDay, shortDayLabel, todayInJerusalem, weekDays, weekdayOf,
  type Appointment, type DayGroup, type Worker,
} from '@garage/shared';
import { AppointmentCard } from '../../components/appointments/AppointmentCard';
import { ScheduleView, WEEKDAY_KEYS } from '../../components/appointments/appointmentParts';
import { useGarageWorkers } from '../../components/appointments/useGarageWorkers';
import { Button, Chip } from '../../components/ui';
import { C, s } from '../../lib/theme';
import { useAppointments } from '../../lib/useAppointments';
import { useIsTablet } from '../../lib/useDeviceType';

const DAYS_IN_WEEK = 7;

export default function ScheduleRoute() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isTablet: boolean = useIsTablet();
  const workers: Worker[] = useGarageWorkers();

  const today: string = todayInJerusalem();
  const [view, setView] = useState<ScheduleView>(ScheduleView.Day);
  const [day, setDay] = useState<string>(today);
  const [isShowingCancelled, setIsShowingCancelled] = useState<boolean>(false);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const days: string[] = useMemo(
    (): string[] => (view === ScheduleView.Week ? weekDays(day) : [day]),
    [day, view],
  );
  const { appointments, hasFailed, reload } = useAppointments(days[0], days[days.length - 1]);

  const workersById: ReadonlyMap<string, Worker> = useMemo(
    (): ReadonlyMap<string, Worker> => new Map(workers.map((worker: Worker): [string, Worker] => [worker.id, worker])),
    [workers],
  );
  const groups: DayGroup[] = useMemo((): DayGroup[] => {
    const shown: Appointment[] = (appointments ?? []).filter(
      (appointment: Appointment): boolean =>
        isShowingCancelled || appointment.status !== AppointmentStatus.Cancelled,
    );
    return groupByDay(shown, days);
  }, [appointments, days, isShowingCancelled]);

  const step: number = view === ScheduleView.Week ? DAYS_IN_WEEK : 1;
  const rangeLabel: string = view === ScheduleView.Day
    ? `${t(WEEKDAY_KEYS[weekdayOf(day)])} ${dayLabel(day)}`
    : `${shortDayLabel(days[0])} - ${dayLabel(days[days.length - 1])}`;
  /** The button at the foot books on the day in view. In a week that holds today, it books today. */
  const newDay: string = view === ScheduleView.Week && days.includes(today) ? today : days[0];

  const refresh = async (): Promise<void> => {
    setIsRefreshing(true);
    await reload();
    setIsRefreshing(false);
  };
  const openAppointment = (appointment: Appointment): void => {
    router.push(`/appointments/${appointment.id}`);
  };
  const openDay = (picked: string): void => {
    setDay(picked);
    setView(ScheduleView.Day);
  };

  const renderGroup = (group: DayGroup, isColumn: boolean) => (
    <View key={group.day} style={isColumn ? { flex: 1, gap: 6 } : { gap: 8 }}>
      {view === ScheduleView.Week && (
        <DayHead
          day={group.day}
          isToday={group.day === today}
          isColumn={isColumn}
          onPress={(): void => openDay(group.day)}
        />
      )}
      {group.appointments.map((appointment: Appointment) => (
        <AppointmentCard
          key={appointment.id}
          appointment={appointment}
          worker={workersById.get(appointment.workerId ?? '')}
          isCompact={isColumn}
          onPress={(): void => openAppointment(appointment)}
        />
      ))}
      {group.appointments.length === 0 && (
        <Text style={[s.dim, { textAlign: 'center', paddingVertical: view === ScheduleView.Day ? 40 : 6 }]}>
          {t('appointments.emptyDay')}
        </Text>
      )}
    </View>
  );

  const isWeekInColumns: boolean = isTablet && view === ScheduleView.Week;

  return (
    <View style={s.screen}>
      <View style={[s.rowBetween, { backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.line, paddingVertical: 6, paddingHorizontal: 8 }]}>
        {/**
          * The screen is right to left.
          * Thus the arrow on the right goes back in time.
          */}
        <PagerArrow
          glyph="›"
          label={t(view === ScheduleView.Week ? 'appointments.nav.previousWeek' : 'appointments.nav.previousDay')}
          onPress={(): void => setDay(shiftDay(day, -step))}
        />
        {/**
          * A range of dates reads from left to right, as a date does.
          * The name of a day in Hebrew reads from right to left.
          */}
        <Text
          style={{
            fontSize: 17,
            fontWeight: '800',
            color: C.ink,
            writingDirection: view === ScheduleView.Week ? 'ltr' : 'rtl',
          }}
        >
          {rangeLabel}
        </Text>
        <PagerArrow
          glyph="‹"
          label={t(view === ScheduleView.Week ? 'appointments.nav.nextWeek' : 'appointments.nav.nextDay')}
          onPress={(): void => setDay(shiftDay(day, step))}
        />
      </View>

      <View style={[s.row, { gap: 6, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 4, flexWrap: 'wrap' }]}>
        <Chip label={t('appointments.view.day')} active={view === ScheduleView.Day} onPress={(): void => setView(ScheduleView.Day)} />
        <Chip label={t('appointments.view.week')} active={view === ScheduleView.Week} onPress={(): void => setView(ScheduleView.Week)} />
        <Chip label={t('appointments.nav.today')} active={false} onPress={(): void => setDay(today)} />
        <Chip
          label={t('appointments.showCancelled')}
          active={isShowingCancelled}
          onPress={(): void => setIsShowingCancelled((previous: boolean): boolean => !previous)}
        />
      </View>

      {appointments === null && !hasFailed ? (
        <View style={s.centred}><ActivityIndicator color={C.ink} /></View>
      ) : (
        <ScrollView
          contentContainerStyle={{ padding: 16, paddingTop: 8, gap: 12, flexGrow: 1 }}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={(): void => void refresh()} />}
        >
          {hasFailed && <Text style={[s.body, { color: C.danger, textAlign: 'center' }]}>{t('appointments.loadFailed')}</Text>}
          {isWeekInColumns ? (
            <View style={{ flexDirection: 'row-reverse', gap: 8, alignItems: 'flex-start' }}>
              {groups.map((group: DayGroup) => renderGroup(group, true))}
            </View>
          ) : (
            groups.map((group: DayGroup) => renderGroup(group, false))
          )}
        </ScrollView>
      )}

      <View style={{ padding: 12, paddingBottom: 12 + insets.bottom, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card }}>
        <Button
          label={t('appointments.new')}
          onPress={(): void => router.push({ pathname: '/appointments/new', params: { day: newDay } })}
        />
      </View>
    </View>
  );
}

function PagerArrow({ glyph, label, onPress }: { glyph: string; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={8}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ width: 48, height: 40, alignItems: 'center', justifyContent: 'center' }}
    >
      <Text style={{ fontSize: 24, color: C.ink }}>{glyph}</Text>
    </Pressable>
  );
}

/** The head of one day of the week. A press opens that day alone. */
function DayHead({ day, isToday, isColumn, onPress }: {
  day: string;
  isToday: boolean;
  isColumn: boolean;
  onPress: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={{
        flexDirection: isColumn ? 'column' : 'row-reverse',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 2,
        paddingVertical: 6,
        paddingHorizontal: 8,
        borderRadius: 8,
        backgroundColor: isToday ? C.tint : 'transparent',
      }}
    >
      <Text style={[s.dim, { fontWeight: '700', color: isToday ? C.ink : C.dim }]}>{t(WEEKDAY_KEYS[weekdayOf(day)])}</Text>
      <Text style={[s.dim, { fontWeight: '700', color: isToday ? C.ink : C.dim }]}>{shortDayLabel(day)}</Text>
    </Pressable>
  );
}
