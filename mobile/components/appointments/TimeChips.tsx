import { DIARY_END_HOUR, DIARY_START_HOUR, halfHourTimes } from '@garage/shared';
import { Chip, ChipRow } from '../ui';

const TIMES: string[] = halfHourTimes(DIARY_START_HOUR, DIARY_END_HOUR);

/**
 * The half hours of the working day as one row to pick from.
 * The phone has no time picker, so one press here stands in for it.
 */
export function TimeChips({ value, onPick }: { value: string; onPick: (time: string) => void }) {
  return (
    <ChipRow>
      {TIMES.map((time: string) => (
        <Chip key={time} label={time} active={time === value} onPress={(): void => onPick(time)} />
      ))}
    </ChipRow>
  );
}
