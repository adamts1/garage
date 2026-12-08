import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  APPOINTMENT_COLORS, APPOINTMENT_DURATIONS, AppointmentFormProblem, assignableWorkers, describeCarMatch,
  describeCustomerMatch, isDay, shiftDay, toJerusalem, weekdayOf,
  type Appointment, type AppointmentFormValues, type CarWithOwners, type CustomerWithVehicles, type PlateOwner,
  type Vehicle, type Worker,
} from '@garage/shared';
import { KEYBOARD_BEHAVIOR } from '../../lib/keyboard';
import { C, s } from '../../lib/theme';
import { Banner, Input, parseDate, showDate } from '../expenses/formParts';
import { Button, ChipGroup, Field, type ChipOption } from '../ui';
import { PROBLEM_KEYS, WEEKDAY_KEYS, parseTime } from './appointmentParts';
import { TimeChips } from './TimeChips';
import { useAppointmentForm, type AppointmentFormState } from './useAppointmentForm';

/** The id of the chip that stands for no worker. */
const NO_WORKER = '';

export interface AppointmentFormProps {
  initial: AppointmentFormValues;
  /** The appointment to save over. Null for a new one. */
  appointmentId: string | null;
  workers: Worker[];
  onSaved: (appointment: Appointment) => void;
}

interface SectionProps {
  state: AppointmentFormState;
}

function ProblemText({ state, problem }: SectionProps & { problem: AppointmentFormProblem }) {
  const { t } = useTranslation();

  if (!state.shownProblems.includes(problem)) {
    return null;
  }

  return <Text style={[s.dim, { color: C.danger, marginTop: 4 }]}>{t(PROBLEM_KEYS[problem])}</Text>;
}

/**
 * The day, the time and the duration.
 * The phone has no date picker and no time picker. Thus each of the three is
 * a text field with one-press choices beside it.
 */
function TimeSection({ state }: SectionProps) {
  const { t } = useTranslation();
  const { form, setValue } = state;
  const [dayText, setDayText] = useState<string>(showDate(form.day));
  const [timeText, setTimeText] = useState<string>(form.time);
  const [durationText, setDurationText] = useState<string>(String(form.durationMinutes));
  const hasDay: boolean = isDay(form.day);

  const typeDay = (typed: string): void => {
    setDayText(typed);
    setValue('day', parseDate(typed));
  };
  const stepDay = (delta: number): void => {
    const next: string = shiftDay(hasDay ? form.day : toJerusalem(new Date()).day, delta);
    setDayText(showDate(next));
    setValue('day', next);
  };
  const typeTime = (typed: string): void => {
    setTimeText(typed);
    setValue('time', parseTime(typed));
  };
  const pickTime = (time: string): void => {
    setTimeText(time);
    setValue('time', time);
  };
  const typeDuration = (typed: string): void => {
    setDurationText(typed);
    setValue('durationMinutes', typed.trim() === '' ? Number.NaN : Number(typed));
  };
  const pickDuration = (id: string): void => {
    setDurationText(id);
    setValue('durationMinutes', Number(id));
  };

  const durationOptions: ChipOption[] = APPOINTMENT_DURATIONS.map((minutes: number): ChipOption => ({
    id: String(minutes),
    label: t('appointments.minutes', { count: minutes }),
  }));

  return (
    <View style={[s.card, { gap: 12 }]}>
      <Field label={t('appointments.fields.day')}>
        <View style={[s.row, { gap: 8 }]}>
          <DayStep label={t('appointments.nav.previousDay')} glyph="›" onPress={(): void => stepDay(-1)} />
          <Input
            style={{ flex: 1, textAlign: 'center' }}
            value={dayText}
            keyboardType="numbers-and-punctuation"
            placeholder={t('appointments.fields.dayPlaceholder')}
            onChangeText={typeDay}
            accessibilityLabel={t('appointments.fields.day')}
          />
          <DayStep label={t('appointments.nav.nextDay')} glyph="‹" onPress={(): void => stepDay(1)} />
        </View>
        {hasDay && <Text style={[s.dim, { textAlign: 'center', marginTop: 4 }]}>{t(WEEKDAY_KEYS[weekdayOf(form.day)])}</Text>}
        <ProblemText state={state} problem={AppointmentFormProblem.Day} />
      </Field>

      <Field label={t('appointments.fields.time')}>
        <View style={{ gap: 8 }}>
          <Input
            style={{ textAlign: 'center' }}
            value={timeText}
            keyboardType="numbers-and-punctuation"
            placeholder={t('appointments.fields.timePlaceholder')}
            onChangeText={typeTime}
            accessibilityLabel={t('appointments.fields.time')}
          />
          <TimeChips value={form.time} onPick={pickTime} />
        </View>
        <ProblemText state={state} problem={AppointmentFormProblem.Time} />
      </Field>

      <Field label={t('appointments.fields.duration')}>
        <View style={[s.row, { gap: 8, alignItems: 'center' }]}>
          <Input
            style={{ width: 72, textAlign: 'center' }}
            value={durationText}
            keyboardType="number-pad"
            onChangeText={typeDuration}
            accessibilityLabel={t('appointments.fields.duration')}
          />
          <View style={{ flex: 1 }}>
            <ChipGroup options={durationOptions} value={String(form.durationMinutes)} onChange={pickDuration} />
          </View>
        </View>
        <ProblemText state={state} problem={AppointmentFormProblem.Duration} />
      </Field>
    </View>
  );
}

function DayStep({ label, glyph, onPress }: { label: string; glyph: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={{ width: 44, height: 42, alignItems: 'center', justifyContent: 'center', borderRadius: 10, borderWidth: 1, borderColor: C.line, backgroundColor: C.card }}
    >
      <Text style={{ fontSize: 22, color: C.ink }}>{glyph}</Text>
    </Pressable>
  );
}

/** One row to pick from, under the search or under the plate. */
function ChoiceRow({ title, detail, onPress }: { title: string; detail: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        paddingVertical: 10,
        paddingHorizontal: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: C.line,
        backgroundColor: pressed ? C.tint : C.card,
      })}
    >
      <Text style={[s.body, { fontWeight: '700' }]} numberOfLines={1}>{title}</Text>
      {detail !== '' && <Text style={s.dim} numberOfLines={1}>{detail}</Text>}
    </Pressable>
  );
}

/**
 * The field that shows its list of records on file.
 * The values are not saved. They only tell which list is open.
 */
enum SearchField {
  Name = 'name',
  Plate = 'plate',
}

/**
 * The list closes a moment after the field loses the focus.
 * Thus a press on a row of the list arrives before the list goes.
 */
const LIST_CLOSE_DELAY_MS = 150;

/** Which list of records is open, from the focus of the two fields. */
function useOpenSearchField(): { openField: SearchField | null; open: (field: SearchField) => void; closeSoon: () => void } {
  const [openField, setOpenField] = useState<SearchField | null>(null);

  const open = (field: SearchField): void => setOpenField(field);
  const closeSoon = (): void => {
    setTimeout((): void => setOpenField(null), LIST_CLOSE_DELAY_MS);
  };

  return { openField, open, closeSoon };
}

/**
 * The name, the phone and the plate.
 * The name and the plate search the records on file while a person types in them.
 */
function CustomerSection({ state }: SectionProps) {
  const { t } = useTranslation();
  const { form, setValue } = state;
  const { openField, open, closeSoon } = useOpenSearchField();
  const nameMatches: CustomerWithVehicles[] = openField === SearchField.Name ? state.nameMatches : [];
  const plateMatches: CarWithOwners[] = openField === SearchField.Plate ? state.plateMatches : [];

  return (
    <View style={[s.card, { gap: 12 }]}>
      <Field label={t('appointments.fields.name')}>
        <Input
          value={form.customerName}
          autoCorrect={false}
          onChangeText={(text: string): void => setValue('customerName', text)}
          onFocus={(): void => open(SearchField.Name)}
          onBlur={closeSoon}
        />
        <ProblemText state={state} problem={AppointmentFormProblem.Name} />
      </Field>
      {nameMatches.map((customer: CustomerWithVehicles) => (
        <ChoiceRow
          key={customer.id}
          title={customer.name}
          detail={describeCustomerMatch(customer)}
          onPress={(): void => state.pickCustomer(customer)}
        />
      ))}

      <Field label={t('appointments.fields.phone')}>
        <Input
          value={form.customerPhone}
          keyboardType="phone-pad"
          onChangeText={(text: string): void => setValue('customerPhone', text)}
        />
      </Field>

      <Field label={t('appointments.fields.plate')}>
        <Input
          value={form.plate}
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
          onChangeText={(text: string): void => setValue('plate', text)}
          onFocus={(): void => open(SearchField.Plate)}
          onBlur={closeSoon}
          onEndEditing={state.fillKnownPlate}
        />
        {form.carId !== null && <Text style={[s.dim, { marginTop: 4 }]}>{t('appointments.knownCar')}</Text>}
      </Field>
      {plateMatches.map((car: CarWithOwners) => (
        <ChoiceRow
          key={car.id}
          title={car.plate}
          detail={describeCarMatch(car)}
          onPress={(): void => state.pickCar(car)}
        />
      ))}

      {state.vehicleChoices.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={s.label}>{t('appointments.pickVehicle')}</Text>
          {state.vehicleChoices.map((vehicle: Vehicle) => (
            <ChoiceRow
              key={vehicle.id}
              title={vehicle.plate}
              detail={[vehicle.manufacturer, vehicle.model].filter(Boolean).join(' ')}
              onPress={(): void => state.pickVehicle(vehicle)}
            />
          ))}
        </View>
      )}

      {state.ownerChoices.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={s.label}>{t('appointments.pickOwner')}</Text>
          {state.ownerChoices.map((owner: PlateOwner) => (
            <ChoiceRow
              key={owner.customer.id}
              title={owner.customer.name}
              detail={owner.customer.phone ?? ''}
              onPress={(): void => state.pickOwner(owner)}
            />
          ))}
        </View>
      )}
    </View>
  );
}

const SWATCH_SIZE = 36;

/**
 * The colour of the appointment in the diary, as squares to press.
 * The picked square has a ring around it, so the pick shows on each colour.
 */
function ColorSwatches({ state }: SectionProps) {
  const { form, setValue } = state;

  return (
    <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
      {APPOINTMENT_COLORS.map((color: string) => {
        const isPicked: boolean = color === form.color;

        return (
          <Pressable
            key={color}
            onPress={(): void => setValue('color', color)}
            hitSlop={4}
            accessibilityRole="radio"
            accessibilityState={{ selected: isPicked }}
            accessibilityLabel={color}
            style={{
              width: SWATCH_SIZE,
              height: SWATCH_SIZE,
              padding: 3,
              borderRadius: 10,
              borderWidth: 2,
              borderColor: isPicked ? C.ink : 'transparent',
            }}
          >
            <View style={{ flex: 1, borderRadius: 6, backgroundColor: color }} />
          </Pressable>
        );
      })}
    </View>
  );
}

/** The description, the worker, the colour, the overlap warning and the notes. */
function WorkSection({ state, workers }: SectionProps & { workers: Worker[] }) {
  const { t } = useTranslation();
  const { form, setValue } = state;

  const workerOptions: ChipOption[] = [
    { id: NO_WORKER, label: t('appointments.fields.noWorker'), color: C.unassigned },
    ...assignableWorkers(workers).map((worker: Worker): ChipOption => ({
      id: worker.id,
      label: worker.name,
      color: worker.color,
    })),
  ];

  return (
    <View style={[s.card, { gap: 12 }]}>
      <Field label={t('appointments.fields.description')}>
        <Input
          style={{ minHeight: 64 }}
          multiline
          value={form.description}
          onChangeText={(text: string): void => setValue('description', text)}
        />
      </Field>

      <Field label={t('appointments.fields.worker')}>
        <ChipGroup
          options={workerOptions}
          value={form.workerId ?? NO_WORKER}
          onChange={(id: string): void => setValue('workerId', id === NO_WORKER ? null : id)}
        />
      </Field>

      <Field label={t('appointments.fields.color')}>
        <ColorSwatches state={state} />
      </Field>

      {state.overlaps.length > 0 && (
        <Banner tone="warn" title={t('appointments.overlap.title')}>
          {state.overlaps.map((other: Appointment) => (
            <Text key={other.id} style={[s.body, { fontSize: 13, color: C.warnText }]}>
              {t('appointments.overlap.line', { time: toJerusalem(other.startsAt).time, name: other.customerName })}
            </Text>
          ))}
        </Banner>
      )}

      <Field label={t('appointments.fields.notes')}>
        <Input
          style={{ minHeight: 64 }}
          multiline
          value={form.notes}
          onChangeText={(text: string): void => setValue('notes', text)}
        />
      </Field>
    </View>
  );
}

/**
 * The form of one appointment: a new one, or a saved one in edit.
 * An overlap of the same worker is a warning only. The save is still open.
 */
export function AppointmentForm({ initial, appointmentId, workers, onSaved }: AppointmentFormProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const state: AppointmentFormState = useAppointmentForm(initial, appointmentId);

  const save = async (): Promise<void> => {
    try {
      const saved: Appointment | null = await state.save();
      if (saved) {
        onSaved(saved);
      }
    } catch {
      Alert.alert(t('common.error'), t('appointments.saveFailed'));
    }
  };

  return (
    <KeyboardAvoidingView style={s.screen} behavior={KEYBOARD_BEHAVIOR}>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 12 }} keyboardShouldPersistTaps="handled">
        <TimeSection state={state} />
        <CustomerSection state={state} />
        <WorkSection state={state} workers={workers} />
      </ScrollView>

      <View style={{ padding: 12, paddingBottom: 12 + insets.bottom, borderTopWidth: 1, borderTopColor: C.line, backgroundColor: C.card }}>
        <Button label={t('common.save')} onPress={(): void => void save()} busy={state.isSaving} />
      </View>
    </KeyboardAvoidingView>
  );
}
