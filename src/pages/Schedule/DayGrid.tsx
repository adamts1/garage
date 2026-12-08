import {
  dayHourRange, layoutDay, timeOfMinutes,
  type Appointment, type DayBlock, type HourRange, type Worker,
} from '@garage/shared';
import type { CSSProperties, MouseEvent } from 'react';
import AppointmentCard from './AppointmentCard';
import styles from './SchedulePage.module.css';

/** The height of one hour on the axis, in pixels. */
const HOUR_HEIGHT = 68;
const MINUTES_IN_HOUR = 60;
/** A press on the axis starts a new appointment on the half hour under the pointer. */
const SLOT_MINUTES = 30;

export interface DayGridProps {
  appointments: Appointment[];
  workersById: ReadonlyMap<string, Worker>;
  onOpen: (id: string) => void;
  /** A press on an empty place of the axis. The time is on the clock of Israel. */
  onNewAt: (time: string) => void;
}

function hoursOf(range: HourRange): number[] {
  return Array.from(
    { length: range.endHour - range.startHour },
    (_unused: unknown, index: number): number => range.startHour + index,
  );
}

function toPixels(minutes: number): number {
  return (minutes / MINUTES_IN_HOUR) * HOUR_HEIGHT;
}

/** The place of a block: down by its start, tall by its length, and one share of the width. */
function blockStyle(block: DayBlock, range: HourRange): CSSProperties {
  const widthPercent: number = 100 / block.columns;

  return {
    top: toPixels(block.startMinute - range.startHour * MINUTES_IN_HOUR),
    height: toPixels(block.endMinute - block.startMinute),
    insetInlineStart: `${block.column * widthPercent}%`,
    width: `${widthPercent}%`,
  };
}

/** One day on an hour axis. Appointments that share time stand side by side. */
export default function DayGrid({ appointments, workersById, onOpen, onNewAt }: DayGridProps) {
  const blocks: DayBlock[] = layoutDay(appointments);
  const range: HourRange = dayHourRange(blocks);
  const hours: number[] = hoursOf(range);

  const startNewAt = (event: MouseEvent<HTMLDivElement>): void => {
    const offset: number = event.clientY - event.currentTarget.getBoundingClientRect().top;
    const minutes: number = range.startHour * MINUTES_IN_HOUR + (offset / HOUR_HEIGHT) * MINUTES_IN_HOUR;
    onNewAt(timeOfMinutes(Math.floor(minutes / SLOT_MINUTES) * SLOT_MINUTES));
  };

  return (
    <div className={styles.day}>
      <div className={styles.hours} aria-hidden="true">
        {hours.map((hour: number) => (
          <div key={hour} className={styles.hourLabel} style={{ height: HOUR_HEIGHT }}>
            {timeOfMinutes(hour * MINUTES_IN_HOUR)}
          </div>
        ))}
      </div>

      <div className={styles.track} style={{ height: hours.length * HOUR_HEIGHT }} onClick={startNewAt}>
        {hours.map((hour: number, index: number) => (
          <div key={hour} className={styles.hourLine} style={{ top: index * HOUR_HEIGHT }} />
        ))}

        {blocks.map((block: DayBlock) => (
          <AppointmentCard
            key={block.appointment.id}
            appointment={block.appointment}
            worker={workersById.get(block.appointment.workerId ?? '')}
            onOpen={onOpen}
            className={styles.block}
            style={blockStyle(block, range)}
          />
        ))}
      </div>
    </div>
  );
}
