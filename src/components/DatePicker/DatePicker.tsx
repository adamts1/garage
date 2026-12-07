import {
  dayLabel, isDay, monthOf, monthWeeks, shiftMonth, todayInJerusalem,
} from '@garage/shared';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronSide, IconCalendar, IconChevron } from '../../icons';
import styles from './DatePicker.module.css';

/** The translation key of each month. The index is the month number minus one. */
const MONTH_KEYS: readonly string[] = [
  'datePicker.months.0', 'datePicker.months.1', 'datePicker.months.2', 'datePicker.months.3',
  'datePicker.months.4', 'datePicker.months.5', 'datePicker.months.6', 'datePicker.months.7',
  'datePicker.months.8', 'datePicker.months.9', 'datePicker.months.10', 'datePicker.months.11',
];

/** The translation key of the short name of each day of the week, from Sunday. */
const WEEKDAY_KEYS: readonly string[] = [
  'datePicker.weekdays.0', 'datePicker.weekdays.1', 'datePicker.weekdays.2', 'datePicker.weekdays.3',
  'datePicker.weekdays.4', 'datePicker.weekdays.5', 'datePicker.weekdays.6',
];

export interface DatePickerProps {
  /** The picked day as YYYY-MM-DD. Empty, or not a day, when no day is picked. */
  value: string;
  onChange: (day: string) => void;
  /** The name of the field as final text. It names the calendar for a screen reader. */
  label: string;
  /** The id that a label element points at. Without it, the button takes its name from the label text. */
  id?: string;
  disabled?: boolean;
  isInvalid?: boolean;
  describedBy?: string;
  /** True when the button fills the width of its place, as a form field does. */
  isFullWidth?: boolean;
}

function classNames(...names: (string | false)[]): string {
  return names.filter(Boolean).join(' ');
}

/** The month number of YYYY-MM, from 0. */
function monthIndexOf(month: string): number {
  return Number(month.slice(5)) - 1;
}

/**
 * Closes the calendar on a press outside it and on the Escape key.
 * The listeners are on the document only while the calendar is open.
 */
function useCloseOnLeave(isOpen: boolean, wrapper: RefObject<HTMLDivElement | null>, close: () => void): void {
  useEffect((): (() => void) | undefined => {
    if (!isOpen) {
      return undefined;
    }

    const closeOnPress = (event: MouseEvent): void => {
      if (event.target instanceof Node && !wrapper.current?.contains(event.target)) {
        close();
      }
    };
    const closeOnEscape = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        close();
      }
    };

    document.addEventListener('mousedown', closeOnPress);
    document.addEventListener('keydown', closeOnEscape);
    return (): void => {
      document.removeEventListener('mousedown', closeOnPress);
      document.removeEventListener('keydown', closeOnEscape);
    };
  }, [close, isOpen, wrapper]);
}

interface MonthHeadProps {
  month: string;
  onShift: (delta: number) => void;
}

/**
 * The name of the month between two arrows.
 * The page is right to left. Thus the button on the right goes back in time.
 */
function MonthHead({ month, onShift }: MonthHeadProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.head}>
      <button
        type="button"
        className={styles.arrow}
        aria-label={t('datePicker.previousMonth')}
        onClick={(): void => onShift(-1)}
      >
        <IconChevron side={ChevronSide.Right} />
      </button>
      <b aria-live="polite">{t(MONTH_KEYS[monthIndexOf(month)])} {month.slice(0, 4)}</b>
      <button
        type="button"
        className={styles.arrow}
        aria-label={t('datePicker.nextMonth')}
        onClick={(): void => onShift(1)}
      >
        <IconChevron side={ChevronSide.Left} />
      </button>
    </div>
  );
}

interface MonthGridProps {
  month: string;
  value: string;
  today: string;
  onPick: (day: string) => void;
}

/** The days of the month in rows of one week. Sunday is on the right. */
function MonthGrid({ month, value, today, onPick }: MonthGridProps) {
  const { t } = useTranslation();

  return (
    <div className={styles.grid}>
      {WEEKDAY_KEYS.map((key: string) => (
        <span key={key} className={styles.weekday} aria-hidden="true">{t(key)}</span>
      ))}

      {monthWeeks(month).flat().map((day: string) => (
        <button
          key={day}
          type="button"
          aria-label={dayLabel(day)}
          aria-pressed={day === value}
          className={classNames(
            styles.day,
            monthOf(day) !== month && styles.outside,
            day === today && styles.today,
            day === value && styles.picked,
          )}
          onClick={(): void => onPick(day)}
        >
          {Number(day.slice(8))}
        </button>
      ))}
    </div>
  );
}

/**
 * A field that picks one day from a calendar.
 *
 * The calendar of the browser is in the language of the browser and starts
 * the week where the browser decides. This one is in the language of the app,
 * starts the week on Sunday and runs from right to left.
 */
export default function DatePicker({
  value, onChange, label, id, disabled = false, isInvalid = false, describedBy, isFullWidth = false,
}: DatePickerProps) {
  const { t } = useTranslation();
  const today: string = todayInJerusalem();
  const hasValue: boolean = isDay(value);
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [month, setMonth] = useState<string>(monthOf(hasValue ? value : today));
  const wrapper = useRef<HTMLDivElement | null>(null);

  const close = useCallback((): void => setIsOpen(false), []);
  useCloseOnLeave(isOpen, wrapper, close);

  /** The calendar opens on the month of the picked day, not on the month that was open last. */
  const toggle = (): void => {
    setMonth(monthOf(hasValue ? value : today));
    setIsOpen((previous: boolean): boolean => !previous);
  };
  const pick = (day: string): void => {
    onChange(day);
    setIsOpen(false);
  };

  return (
    <div ref={wrapper} className={classNames(styles.wrap, isFullWidth && styles.fullWidth)}>
      <button
        type="button"
        id={id}
        className={classNames(styles.trigger, isInvalid && styles.invalid)}
        disabled={disabled}
        aria-label={id ? undefined : label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        aria-invalid={isInvalid || undefined}
        aria-describedby={describedBy}
        onClick={toggle}
      >
        <span dir="ltr">{hasValue ? dayLabel(value) : t('datePicker.empty')}</span>
        <IconCalendar />
      </button>

      {isOpen && (
        <div className={styles.popover} role="dialog" aria-label={label}>
          <MonthHead month={month} onShift={(delta: number): void => setMonth(shiftMonth(month, delta))} />
          <MonthGrid month={month} value={value} today={today} onPick={pick} />
          <div className={styles.foot}>
            <button type="button" className={styles.todayButton} onClick={(): void => pick(today)}>
              {t('datePicker.today')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
