import type { ReactElement } from 'react';
import { Filter } from '../../components/FilterBar';
import type { DateRange } from './localDay';

interface DateRangeFiltersProps {
  range: DateRange;
  onChange: (range: DateRange) => void;
  /** The i18n key of the "from" label. It tells which date of a row the filter reads. */
  fromLabel: string;
  /** The i18n key of the "to" label. */
  toLabel: string;
}

/**
 * Two date fields for a report: from and to.
 * An empty field has no limit, thus the report shows all the dates until the user types one.
 */
export function DateRangeFilters({ range, onChange, fromLabel, toLabel }: DateRangeFiltersProps): ReactElement {
  return (
    <>
      <Filter label={fromLabel}>
        {(id) => (
          <input
            id={id}
            type="date"
            value={range.from}
            onChange={(event) => onChange({ ...range, from: event.target.value })}
          />
        )}
      </Filter>

      <Filter label={toLabel}>
        {(id) => (
          <input
            id={id}
            type="date"
            value={range.to}
            onChange={(event) => onChange({ ...range, to: event.target.value })}
          />
        )}
      </Filter>
    </>
  );
}
