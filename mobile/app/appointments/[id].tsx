/**
 * One appointment on the phone: its details and the steps that are open from
 * its state.
 *
 * The edit is a state of this screen and not a route of its own, as on the
 * expense screen. Thus a person who leaves the edit lands on the details.
 */

import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, Text, View } from 'react-native';
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  AppointmentStatus, appointmentEnd, appointmentReminder, appointmentToForm, cancelAppointment, dayLabel,
  garageLetterhead, garageName, getAppointment, setAppointmentStatus, subscribeToAppointments, toJerusalem,
  waLink, waNumber, weekdayOf,
  type Appointment, type Worker,
} from '@garage/shared';
import { StatusBadge } from '../../components/appointments/AppointmentCard';
import { AppointmentForm } from '../../components/appointments/AppointmentForm';
import { WEEKDAY_KEYS } from '../../components/appointments/appointmentParts';
import { useGarageWorkers } from '../../components/appointments/useGarageWorkers';
import { Row } from '../../components/expenses/formParts';
import { Button, TextPrompt } from '../../components/ui';
import { C, s } from '../../lib/theme';

/** The appointment on the screen. Undefined while it loads, and null when it is not on file. */
type LoadedAppointment = Appointment | null | undefined;

interface AppointmentScreenState {
  appointment: LoadedAppointment;
  /** True while a write is on its way. The buttons do not take a second press. */
  isBusy: boolean;
  isAskingReason: boolean;
  closeReason: () => void;
  reload: () => Promise<void>;
  setStatus: (status: AppointmentStatus) => void;
  askToCancel: () => void;
  cancelWith: (reason?: string) => void;
  openNewTicket: () => void;
  remind: () => void;
}

/**
 * The appointment and the writes that change its state.
 * The screen reads again after each write and when another device saves.
 */
function useAppointmentScreen(id: string): AppointmentScreenState {
  const { t } = useTranslation();
  const router = useRouter();
  const [appointment, setAppointment] = useState<LoadedAppointment>(undefined);
  const [isBusy, setIsBusy] = useState<boolean>(false);
  const [isAskingReason, setIsAskingReason] = useState<boolean>(false);

  const reload = useCallback(async (): Promise<void> => {
    const found: Appointment | null = await getAppointment(id).catch((): null => null);
    setAppointment(found);
  }, [id]);

  useFocusEffect(useCallback((): void => {
    void reload();
  }, [reload]));

  useEffect((): (() => void) => subscribeToAppointments((): void => {
    void reload();
  }), [reload]);

  const run = async (write: () => Promise<unknown>): Promise<boolean> => {
    setIsBusy(true);
    try {
      await write();
      await reload();
      return true;
    } catch {
      Alert.alert(t('common.error'), t('appointments.saveFailed'));
      return false;
    } finally {
      setIsBusy(false);
    }
  };

  const setStatus = (status: AppointmentStatus): void => {
    void run((): Promise<Appointment> => setAppointmentStatus(id, status));
  };

  const cancelWith = (reason?: string): void => {
    setIsAskingReason(false);
    void run((): Promise<Appointment> => cancelAppointment(id, reason));
  };

  /**
   * The reason is optional, and the text question of the phone does not take
   * an empty answer. Thus the first question offers a cancel with no reason.
   */
  const askToCancel = (): void => {
    Alert.alert(t('appointments.cancel.title'), t('appointments.cancel.body'), [
      { text: t('appointments.cancel.keep'), style: 'cancel' },
      { text: t('appointments.cancel.addReason'), onPress: (): void => setIsAskingReason(true) },
      { text: t('appointments.cancel.withoutReason'), style: 'destructive', onPress: (): void => cancelWith() },
    ]);
  };

  /**
   * A ticket is opened when the customer is in the garage.
   * Thus the appointment becomes arrived before the ticket form opens.
   */
  const openNewTicket = async (): Promise<void> => {
    const isArrived: boolean = appointment?.status === AppointmentStatus.Arrived;
    const isMarked: boolean = isArrived
      || await run((): Promise<Appointment> => setAppointmentStatus(id, AppointmentStatus.Arrived));

    if (isMarked) {
      router.push({ pathname: '/new', params: { appointmentId: id } });
    }
  };

  const remind = (): void => {
    const number: string | null = waNumber(appointment?.customerPhone ?? '');
    if (!appointment || !number) {
      Alert.alert(t('ticket.whatsapp.noPhoneTitle'), t('appointments.actions.noPhone'));
      return;
    }

    /**
     * The text comes from the shared package and is not translated here.
     * It goes to a customer, so the language of the app does not change it.
     */
    const text: string = appointmentReminder({
      appointment,
      garageName: garageName(),
      address: garageLetterhead().address,
    });

    Linking.openURL(waLink(number, text)).catch((): void => {
      Alert.alert(t('common.error'), t('ticket.whatsapp.openFailed'));
    });
  };

  return {
    appointment,
    isBusy,
    isAskingReason,
    closeReason: (): void => setIsAskingReason(false),
    reload,
    setStatus,
    askToCancel,
    cancelWith,
    openNewTicket: (): void => void openNewTicket(),
    remind,
  };
}

function HeaderButton({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button">
      <Text style={{ color: C.onInk, fontSize: 16, fontWeight: '700' }}>{label}</Text>
    </Pressable>
  );
}

/** The time, the customer and the work of the appointment, as lines of text. */
function Details({ appointment, worker }: { appointment: Appointment; worker: Worker | undefined }) {
  const { t } = useTranslation();
  const start = toJerusalem(appointment.startsAt);
  const endTime: string = toJerusalem(appointmentEnd(appointment)).time;

  return (
    <>
      <View style={[s.card, { gap: 8 }]}>
        <View style={s.rowBetween}>
          <Text style={s.h2}>{`${t(WEEKDAY_KEYS[weekdayOf(start.day)])} ${dayLabel(start.day)}`}</Text>
          <StatusBadge status={appointment.status} />
        </View>
        <Text style={{ fontSize: 22, fontWeight: '800', color: C.ink, textAlign: 'right' }}>
          {`${start.time}-${endTime}`}
        </Text>
        <Text style={[s.dim, { textAlign: 'right' }]}>
          {t('appointments.minutes', { count: appointment.durationMinutes })}
        </Text>
        {appointment.cancelReason !== null && (
          <Text style={[s.body, { color: C.danger, textAlign: 'right' }]}>
            {t('appointments.cancel.reasonWas', { reason: appointment.cancelReason })}
          </Text>
        )}
      </View>

      <View style={[s.card, { gap: 10 }]}>
        <Row label={t('appointments.fields.name')} value={appointment.customerName} bold />
        <Row label={t('appointments.fields.phone')} value={appointment.customerPhone ?? t('common.none')} />
        <Row label={t('appointments.fields.plate')} value={appointment.plate ?? t('common.none')} />
        <Row label={t('appointments.fields.worker')} value={worker?.name ?? t('appointments.fields.noWorker')} />
      </View>

      {appointment.description !== null && (
        <TextCard label={t('appointments.fields.description')} text={appointment.description} />
      )}
      {appointment.notes !== null && (
        <TextCard label={t('appointments.fields.notes')} text={appointment.notes} />
      )}
    </>
  );
}

function TextCard({ label, text }: { label: string; text: string }) {
  return (
    <View style={[s.card, { gap: 6 }]}>
      <Text style={s.label}>{label}</Text>
      <Text style={[s.body, { textAlign: 'right' }]}>{text}</Text>
    </View>
  );
}

/**
 * The steps that are open from the state of the appointment.
 * An appointment with a ticket has one step only: open the ticket.
 * A cancelled appointment has no step.
 */
function Actions({ appointment, screen }: { appointment: Appointment; screen: AppointmentScreenState }) {
  const { t } = useTranslation();
  const router = useRouter();
  const { status, ticketKey } = appointment;

  if (status === AppointmentStatus.Cancelled) {
    return null;
  }

  if (ticketKey !== null) {
    return (
      <Button
        label={t('appointments.actions.openTicket', { key: ticketKey })}
        onPress={(): void => router.push(`/ticket/${ticketKey}`)}
      />
    );
  }

  const isArrived: boolean = status === AppointmentStatus.Arrived;
  const isScheduled: boolean = status === AppointmentStatus.Scheduled;

  return (
    <>
      <Button
        label={t(isArrived ? 'appointments.actions.newTicket' : 'appointments.actions.arriveNewTicket')}
        busy={screen.isBusy}
        onPress={screen.openNewTicket}
      />
      {isScheduled && (
        <Button
          variant="outline"
          color={C.whatsapp}
          label={t('appointments.actions.remind')}
          disabled={screen.isBusy}
          onPress={screen.remind}
        />
      )}
      <View style={[s.row, { gap: 8 }]}>
        {!isArrived && (
          <Button
            variant="secondary"
            style={{ flex: 1 }}
            label={t('appointments.actions.arrived')}
            disabled={screen.isBusy}
            onPress={(): void => screen.setStatus(AppointmentStatus.Arrived)}
          />
        )}
        {status !== AppointmentStatus.NoShow && (
          <Button
            variant="secondary"
            style={{ flex: 1 }}
            label={t('appointments.actions.noShow')}
            disabled={screen.isBusy}
            onPress={(): void => screen.setStatus(AppointmentStatus.NoShow)}
          />
        )}
        {!isScheduled && (
          <Button
            variant="secondary"
            style={{ flex: 1 }}
            label={t('appointments.actions.backToScheduled')}
            disabled={screen.isBusy}
            onPress={(): void => screen.setStatus(AppointmentStatus.Scheduled)}
          />
        )}
      </View>
      <Button
        variant="outline"
        color={C.danger}
        label={t('appointments.actions.cancel')}
        disabled={screen.isBusy}
        onPress={screen.askToCancel}
      />
    </>
  );
}

function Message({ children }: { children: React.ReactNode }) {
  return (
    <View style={s.screen}>
      <View style={s.centred}>{children}</View>
    </View>
  );
}

export default function AppointmentRoute() {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const workers: Worker[] = useGarageWorkers();
  const screen: AppointmentScreenState = useAppointmentScreen(id);
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const { appointment } = screen;

  if (appointment === undefined) {
    return <Message><ActivityIndicator color={C.ink} /></Message>;
  }
  if (appointment === null) {
    return <Message><Text style={s.h2}>{t('appointments.notFound')}</Text></Message>;
  }

  const isCancelled: boolean = appointment.status === AppointmentStatus.Cancelled;
  const worker: Worker | undefined = workers.find(
    (candidate: Worker): boolean => candidate.id === appointment.workerId,
  );

  if (isEditing && !isCancelled) {
    return (
      <View style={s.screen}>
        {/**
          * The edit is a state of this screen. Thus the back button of the stack
          * and the back gesture are off, and the button in their place goes back
          * to the details.
          */}
        <Stack.Screen
          options={{
            title: t('appointments.editTitle'),
            headerBackVisible: false,
            gestureEnabled: false,
            headerRight: undefined,
            headerLeft: () => <HeaderButton label={t('common.cancel')} onPress={(): void => setIsEditing(false)} />,
          }}
        />
        <AppointmentForm
          initial={appointmentToForm(appointment)}
          appointmentId={appointment.id}
          workers={workers}
          onSaved={(): void => {
            setIsEditing(false);
            void screen.reload();
          }}
        />
      </View>
    );
  }

  return (
    <View style={s.screen}>
      <Stack.Screen
        options={{
          title: appointment.customerName,
          headerBackVisible: true,
          gestureEnabled: true,
          headerLeft: undefined,
          headerRight: isCancelled
            ? undefined
            : () => <HeaderButton label={t('appointments.edit')} onPress={(): void => setIsEditing(true)} />,
        }}
      />
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }}>
        <Details appointment={appointment} worker={worker} />
      </ScrollView>

      {!isCancelled && (
        <View style={{ padding: 12, paddingBottom: 12 + insets.bottom, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card, gap: 8 }}>
          <Actions appointment={appointment} screen={screen} />
        </View>
      )}

      <TextPrompt
        visible={screen.isAskingReason}
        title={t('appointments.cancel.title')}
        placeholder={t('appointments.cancel.reason')}
        onCancel={screen.closeReason}
        onSubmit={(reason: string): void => screen.cancelWith(reason)}
      />
    </View>
  );
}
