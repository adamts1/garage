import {
  APPOINTMENT_COLORS, APPOINTMENT_DURATIONS, AppointmentFormProblem, AppointmentStatus, appointmentReminder,
  assignableWorkers, describeCarMatch, describeCustomerMatch, garageLetterhead, garageName, toJerusalem, waLink,
  waNumber,
  type Appointment, type CarWithOwners, type CustomerWithVehicles, type PlateOwner, type Vehicle, type Worker,
} from '@garage/shared';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { DatePicker } from '../../components/DatePicker';
import { Field, SelectField, TextAreaField, TextField, type FieldIds } from '../../components/Field';
import { fieldStyles } from '../../components/Field/Field';
import Modal from '../../components/Modal/Modal';
import { Pill } from '../../components/Pill';
import { STATUS_LABEL_KEYS, STATUS_TONES } from '../../features/appointments';
import { IconWhatsapp } from '../../icons';
import styles from './AppointmentDrawer.module.css';
import { useAppointmentActions, type AppointmentActions } from './useAppointmentActions';
import { useAppointmentForm, type AppointmentFormState } from './useAppointmentForm';

/** The translation key of each problem of the form. */
const PROBLEM_KEYS: Record<AppointmentFormProblem, string> = {
  [AppointmentFormProblem.Name]: 'appointments.problems.name',
  [AppointmentFormProblem.Day]: 'appointments.problems.day',
  [AppointmentFormProblem.Time]: 'appointments.problems.time',
  [AppointmentFormProblem.Duration]: 'appointments.problems.duration',
};

export interface AppointmentDrawerProps {
  /** The appointment to show. Null for a new one. */
  appointment: Appointment | null;
  /** The day and the time of a new appointment. */
  initialDay: string;
  initialTime: string;
  workers: Worker[];
  onClose: () => void;
  /** Runs after each write, so the page reads the diary again. */
  onChanged: () => void;
  onOpenTicket: (key: string) => void;
}

interface SectionProps {
  state: AppointmentFormState;
  isReadOnly: boolean;
}

function problemText(state: AppointmentFormState, problem: AppointmentFormProblem, translate: (key: string) => string): string | undefined {
  return state.shownProblems.includes(problem) ? translate(PROBLEM_KEYS[problem]) : undefined;
}

/** The day, the time and the duration. */
function TimeSection({ state, isReadOnly }: SectionProps) {
  const { t } = useTranslation();
  const { form, setValue } = state;
  const dayProblem: string | undefined = problemText(state, AppointmentFormProblem.Day, t);
  const durationProblem: string | undefined = problemText(state, AppointmentFormProblem.Duration, t);
  const durationClass: string = [fieldStyles.control, styles.durationInput, durationProblem ? fieldStyles.invalid : '']
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <div className={styles.row2}>
        <Field
          dense
          label="appointments.fields.day"
          required
          disabled={isReadOnly}
          error={dayProblem}
        >
          {(field: FieldIds) => (
            <DatePicker
              id={field.id}
              value={form.day}
              label={t('appointments.fields.day')}
              disabled={isReadOnly}
              isInvalid={dayProblem !== undefined}
              describedBy={field.controlProps['aria-describedby']}
              isFullWidth
              onChange={(day: string): void => setValue('day', day)}
            />
          )}
        </Field>
        <TextField
          dense
          type="time"
          label="appointments.fields.time"
          required
          disabled={isReadOnly}
          value={form.time}
          error={problemText(state, AppointmentFormProblem.Time, t)}
          onChange={(event): void => setValue('time', event.target.value)}
        />
      </div>

      {/**
        * The number and the chips are one field under one label.
        * Thus the chips stand on the line of the number and do not go under it.
        */}
      <Field dense label="appointments.fields.duration" required disabled={isReadOnly} error={durationProblem}>
        {(field: FieldIds) => (
          <div className={styles.durationRow}>
            <input
              {...field.controlProps}
              type="number"
              min={5}
              step={5}
              inputMode="numeric"
              className={durationClass}
              value={Number.isNaN(form.durationMinutes) ? '' : form.durationMinutes}
              onChange={(event): void => setValue('durationMinutes', event.target.valueAsNumber)}
            />
            {!isReadOnly && (
              <div className={styles.chips}>
                {APPOINTMENT_DURATIONS.map((minutes: number) => (
                  <button
                    key={minutes}
                    type="button"
                    className={`${styles.chip}${form.durationMinutes === minutes ? ` ${styles.chipOn}` : ''}`}
                    onClick={(): void => setValue('durationMinutes', minutes)}
                  >
                    {t('appointments.minutes', { count: minutes })}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </Field>
    </>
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

interface Suggestion {
  id: string;
  title: string;
  detail: string;
}

function customerSuggestion(customer: CustomerWithVehicles): Suggestion {
  return { id: customer.id, title: customer.name, detail: describeCustomerMatch(customer) };
}

function carSuggestion(car: CarWithOwners): Suggestion {
  return { id: car.id, title: car.plate, detail: describeCarMatch(car) };
}

/**
 * The records on file that match a field, under the field.
 * A press on a row must not take the focus from the field. Thus the row stops the mouse down.
 */
function SuggestionList({ suggestions, onPick }: { suggestions: Suggestion[]; onPick: (id: string) => void }) {
  if (suggestions.length === 0) {
    return null;
  }

  return (
    <ul className={styles.suggestions}>
      {suggestions.map((suggestion: Suggestion) => (
        <li key={suggestion.id}>
          <button
            type="button"
            onMouseDown={(event): void => event.preventDefault()}
            onClick={(): void => onPick(suggestion.id)}
          >
            <b>{suggestion.title}</b>
            {suggestion.detail !== '' && <span>{suggestion.detail}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/**
 * The name, the phone and the plate.
 * The name and the plate search the records on file while a person types in them.
 */
function CustomerSection({ state, isReadOnly }: SectionProps) {
  const { t } = useTranslation();
  const { form, setValue } = state;
  const [openField, setOpenField] = useState<SearchField | null>(null);

  const nameSuggestions: Suggestion[] = openField === SearchField.Name
    ? state.nameMatches.map(customerSuggestion)
    : [];
  const plateSuggestions: Suggestion[] = openField === SearchField.Plate
    ? state.plateMatches.map(carSuggestion)
    : [];

  const pickCustomerById = (id: string): void => {
    const customer: CustomerWithVehicles | undefined = state.nameMatches.find(
      (candidate: CustomerWithVehicles): boolean => candidate.id === id,
    );
    if (customer) {
      state.pickCustomer(customer);
    }
  };
  const pickCarById = (id: string): void => {
    const car: CarWithOwners | undefined = state.plateMatches.find(
      (candidate: CarWithOwners): boolean => candidate.id === id,
    );
    if (car) {
      state.pickCar(car);
    }
  };

  return (
    <>
      <div className={styles.row2}>
        <div className={styles.searchWrap}>
          <TextField
            dense
            label="appointments.fields.name"
            required
            disabled={isReadOnly}
            autoComplete="off"
            value={form.customerName}
            error={problemText(state, AppointmentFormProblem.Name, t)}
            onChange={(event): void => setValue('customerName', event.target.value)}
            onFocus={(): void => setOpenField(SearchField.Name)}
            onBlur={(): void => setOpenField(null)}
          />
          <SuggestionList suggestions={nameSuggestions} onPick={pickCustomerById} />
        </div>
        <TextField
          dense
          type="tel"
          label="appointments.fields.phone"
          disabled={isReadOnly}
          value={form.customerPhone}
          onChange={(event): void => setValue('customerPhone', event.target.value)}
        />
      </div>

      <div className={styles.searchWrap}>
        <TextField
          dense
          label="appointments.fields.plate"
          disabled={isReadOnly}
          autoComplete="off"
          value={form.plate}
          hint={form.carId ? 'appointments.knownCar' : undefined}
          onChange={(event): void => setValue('plate', event.target.value)}
          onFocus={(): void => setOpenField(SearchField.Plate)}
          onBlur={(): void => {
            setOpenField(null);
            state.fillKnownPlate();
          }}
        />
        <SuggestionList suggestions={plateSuggestions} onPick={pickCarById} />
      </div>

      {state.vehicleChoices.length > 0 && (
        <div className={styles.choices}>
          <span>{t('appointments.pickVehicle')}</span>
          {state.vehicleChoices.map((vehicle: Vehicle) => (
            <button key={vehicle.id} type="button" className={styles.chip} onClick={(): void => state.pickVehicle(vehicle)}>
              {[vehicle.plate, vehicle.manufacturer, vehicle.model].filter(Boolean).join(' · ')}
            </button>
          ))}
        </div>
      )}

      {state.ownerChoices.length > 0 && (
        <div className={styles.choices}>
          <span>{t('appointments.pickOwner')}</span>
          {state.ownerChoices.map((owner: PlateOwner) => (
            <button key={owner.customer.id} type="button" className={styles.chip} onClick={(): void => state.pickOwner(owner)}>
              {[owner.customer.name, owner.customer.phone].filter(Boolean).join(' · ')}
            </button>
          ))}
        </div>
      )}
    </>
  );
}

/**
 * The colour of the appointment in the diary, as squares to press.
 * A person picks a look and not a code, so the squares have no text.
 */
function ColorSection({ state, isReadOnly }: SectionProps) {
  const { t } = useTranslation();
  const { form, setValue } = state;

  return (
    <div className={styles.colorField}>
      <span className={styles.colorLabel}>{t('appointments.fields.color')}</span>
      <div className={styles.colors} role="radiogroup" aria-label={t('appointments.fields.color')}>
        {APPOINTMENT_COLORS.map((color: string) => (
          <button
            key={color}
            type="button"
            role="radio"
            aria-checked={color === form.color}
            aria-label={color}
            disabled={isReadOnly}
            className={`${styles.colorDot}${color === form.color ? ` ${styles.colorOn}` : ''}`}
            style={{ background: color }}
            onClick={(): void => setValue('color', color)}
          />
        ))}
      </div>
    </div>
  );
}

/** The warning about another appointment of the same worker. It does not stop the save. */
function OverlapWarning({ overlaps }: { overlaps: Appointment[] }) {
  const { t } = useTranslation();

  if (overlaps.length === 0) {
    return null;
  }

  return (
    <div className={styles.warning} role="status">
      <b>{t('appointments.overlap.title')}</b>
      {overlaps.map((other: Appointment) => (
        <span key={other.id}>
          {t('appointments.overlap.line', { time: toJerusalem(other.startsAt).time, name: other.customerName })}
        </span>
      ))}
    </div>
  );
}

interface StatusPanelProps {
  appointment: Appointment;
  actions: AppointmentActions;
  onOpenTicket: (key: string) => void;
}

function ReminderButton({ appointment }: { appointment: Appointment }) {
  const { t } = useTranslation();
  const number: string | null = waNumber(appointment.customerPhone);

  if (!number) {
    return (
      <button type="button" className="btn ghost" disabled title={t('appointments.actions.noPhone')}>
        <IconWhatsapp /> {t('appointments.actions.remind')}
      </button>
    );
  }

  const text: string = appointmentReminder({
    appointment,
    garageName: garageName(),
    address: garageLetterhead().address,
  });

  return (
    <a className="btn whatsapp" href={waLink(number, text)} target="_blank" rel="noreferrer">
      <IconWhatsapp /> {t('appointments.actions.remind')}
    </a>
  );
}

/**
 * The state of a saved appointment and the steps that are open from that state.
 * An appointment with a ticket has one step only: open the ticket.
 */
function StatusPanel({ appointment, actions, onOpenTicket }: StatusPanelProps) {
  const { t } = useTranslation();
  const { status, ticketKey } = appointment;
  const isCancelled: boolean = status === AppointmentStatus.Cancelled;
  const hasTicket: boolean = ticketKey !== null;
  const canArrive: boolean = !hasTicket && (status === AppointmentStatus.Scheduled || status === AppointmentStatus.NoShow);
  const canMiss: boolean = !hasTicket && (status === AppointmentStatus.Scheduled || status === AppointmentStatus.Arrived);
  const canGoBack: boolean = !hasTicket && (status === AppointmentStatus.Arrived || status === AppointmentStatus.NoShow);

  return (
    <div className={styles.statusPanel}>
      <div className={styles.statusLine}>
        <Pill tone={STATUS_TONES[status]}>{t(STATUS_LABEL_KEYS[status])}</Pill>
        {isCancelled && appointment.cancelReason && (
          <span>{t('appointments.cancel.reasonWas', { reason: appointment.cancelReason })}</span>
        )}
      </div>

      {!isCancelled && (
        <div className={styles.statusActions}>
          {ticketKey !== null && (
            <Button variant="primary" onClick={(): void => onOpenTicket(ticketKey)}>
              {t('appointments.actions.openTicket', { key: ticketKey })}
            </Button>
          )}
          {!hasTicket && (
            <Button variant="primary" disabled={actions.isBusy} onClick={(): void => void actions.openNewTicket(appointment)}>
              {t(status === AppointmentStatus.Arrived ? 'appointments.actions.newTicket' : 'appointments.actions.arriveNewTicket')}
            </Button>
          )}
          {canArrive && (
            <Button disabled={actions.isBusy} onClick={(): void => void actions.setStatus(appointment, AppointmentStatus.Arrived)}>
              {t('appointments.actions.arrived')}
            </Button>
          )}
          {canMiss && (
            <Button disabled={actions.isBusy} onClick={(): void => void actions.setStatus(appointment, AppointmentStatus.NoShow)}>
              {t('appointments.actions.noShow')}
            </Button>
          )}
          {canGoBack && (
            <Button disabled={actions.isBusy} onClick={(): void => void actions.setStatus(appointment, AppointmentStatus.Scheduled)}>
              {t('appointments.actions.backToScheduled')}
            </Button>
          )}
          {status === AppointmentStatus.Scheduled && <ReminderButton appointment={appointment} />}
        </div>
      )}
    </div>
  );
}

/**
 * One appointment in a side drawer: a new one, or a saved one with its state.
 * The page owns the drawer, because a save can fail and the form must then stay open.
 */
export default function AppointmentDrawer({
  appointment, initialDay, initialTime, workers, onClose, onChanged, onOpenTicket,
}: AppointmentDrawerProps) {
  const { t } = useTranslation();
  const state: AppointmentFormState = useAppointmentForm({ appointment, initialDay, initialTime });
  const actions: AppointmentActions = useAppointmentActions(workers, onChanged);
  const isReadOnly: boolean = appointment?.status === AppointmentStatus.Cancelled;
  const { form, setValue } = state;

  const save = async (): Promise<void> => {
    const saved: Appointment | null = await state.save();
    if (saved) {
      onChanged();
      onClose();
    }
  };

  return (
    <Modal
      title={appointment ? 'appointments.drawer.editTitle' : 'appointments.drawer.newTitle'}
      variant="drawer"
      onClose={onClose}
      actions={
        <>
          {!isReadOnly && (
            <Button variant="primary" disabled={state.isSaving} onClick={(): void => void save()}>
              {t(state.isSaving ? 'appointments.drawer.saving' : 'common.save')}
            </Button>
          )}
          <Button onClick={onClose}>{t(isReadOnly ? 'common.close' : 'common.cancel')}</Button>
          {appointment && !isReadOnly && (
            <Button variant="ghostDanger" disabled={actions.isBusy} onClick={(): void => void actions.cancel(appointment)}>
              {t('appointments.actions.cancel')}
            </Button>
          )}
        </>
      }
    >
      <div className={styles.body}>
        {appointment && <StatusPanel appointment={appointment} actions={actions} onOpenTicket={onOpenTicket} />}

        <TimeSection state={state} isReadOnly={isReadOnly} />
        <CustomerSection state={state} isReadOnly={isReadOnly} />

        <TextAreaField
          dense
          rows={2}
          label="appointments.fields.description"
          disabled={isReadOnly}
          value={form.description}
          onChange={(event): void => setValue('description', event.target.value)}
        />

        <SelectField
          dense
          label="appointments.fields.worker"
          disabled={isReadOnly}
          value={form.workerId ?? ''}
          onChange={(event): void => setValue('workerId', event.target.value || null)}
        >
          <option value="">{t('appointments.fields.noWorker')}</option>
          {assignableWorkers(workers).map((worker: Worker) => (
            <option key={worker.id} value={worker.id}>{worker.name}</option>
          ))}
        </SelectField>

        {!isReadOnly && <OverlapWarning overlaps={state.overlaps} />}

        <ColorSection state={state} isReadOnly={isReadOnly} />

        <TextAreaField
          dense
          rows={2}
          label="appointments.fields.notes"
          disabled={isReadOnly}
          value={form.notes}
          onChange={(event): void => setValue('notes', event.target.value)}
        />
      </div>
    </Modal>
  );
}
