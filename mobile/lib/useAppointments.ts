import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { daysRange, listAppointments, subscribeToAppointments, type Appointment } from '@garage/shared';

export interface AppointmentsOfRange {
  /** Null while the first answer for the current range is on its way. */
  appointments: Appointment[] | null;
  hasFailed: boolean;
  reload: () => Promise<void>;
}

/**
 * The appointments of a run of days, kept live.
 *
 * The hook reads again each time the screen comes back into view, because a
 * person can change an appointment on the next screen. It reads again also
 * when another device saves.
 */
export function useAppointments(firstDay: string, lastDay: string): AppointmentsOfRange {
  const [appointments, setAppointments] = useState<Appointment[] | null>(null);
  const [hasFailed, setHasFailed] = useState<boolean>(false);

  const reload = useCallback(async (): Promise<void> => {
    const range = daysRange(firstDay, lastDay);

    try {
      setHasFailed(false);
      setAppointments(await listAppointments(range.from, range.to));
    } catch {
      setHasFailed(true);
    }
  }, [firstDay, lastDay]);

  /** A different range shows a spinner until its rows arrive. */
  useEffect((): void => {
    setAppointments(null);
  }, [firstDay, lastDay]);

  useFocusEffect(useCallback((): void => {
    void reload();
  }, [reload]));

  useEffect((): (() => void) => subscribeToAppointments((): void => {
    void reload();
  }), [reload]);

  return { appointments, hasFailed, reload };
}
