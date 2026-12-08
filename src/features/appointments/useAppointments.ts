import { daysRange, listAppointments, subscribeToAppointments, type Appointment } from '@garage/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { isConfigured } from '../../lib/supabase';
import { useBurstReload } from '../../lib/useServerPage';
import { showError, useAppDispatch } from '../../store';

export interface AppointmentsOfRange {
  appointments: Appointment[];
  /** False until the first answer for the current range arrives. */
  isLoaded: boolean;
  reload: () => Promise<void>;
}

/**
 * The appointments of a run of days, kept live.
 * The diary page and the strip on the board use the same hook.
 */
export function useAppointments(firstDay: string, lastDay: string): AppointmentsOfRange {
  const dispatch = useAppDispatch();
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [isLoaded, setIsLoaded] = useState<boolean>(false);
  const requestNumber = useRef<number>(0);

  const reload = useCallback(async (): Promise<void> => {
    if (!isConfigured) {
      setIsLoaded(true);
      return;
    }

    /**
     * An answer for an older range can arrive after the answer for a newer one.
     * Only the answer to the last request is kept.
     */
    const ownNumber: number = ++requestNumber.current;
    const range = daysRange(firstDay, lastDay);

    try {
      const rows: Appointment[] = await listAppointments(range.from, range.to);
      if (ownNumber === requestNumber.current) {
        setAppointments(rows);
        setIsLoaded(true);
      }
    } catch (error) {
      if (ownNumber === requestNumber.current) {
        dispatch(showError(error));
        setIsLoaded(true);
      }
    }
  }, [dispatch, firstDay, lastDay]);

  useEffect((): void => {
    setIsLoaded(false);
    void reload();
  }, [reload]);

  useBurstReload(subscribeToAppointments, reload);

  return { appointments, isLoaded, reload };
}
