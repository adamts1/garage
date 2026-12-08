import {
  AppointmentStatus, cancelAppointment, setAppointmentStatus, ticketPrefill,
  type Appointment, type Worker,
} from '@garage/shared';
import { useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { NewTicketState } from '../NewTicket';
import { showError, showSuccess, useAppDispatch, usePrompt } from '../../store';

export interface AppointmentActions {
  /** True while a write is on its way. The buttons do not take a second press. */
  isBusy: boolean;
  setStatus: (appointment: Appointment, status: AppointmentStatus) => Promise<void>;
  cancel: (appointment: Appointment) => Promise<void>;
  /** Marks the customer as arrived and moves to a new ticket with the values of the appointment. */
  openNewTicket: (appointment: Appointment) => Promise<void>;
}

/** The translation key of the message after each change of status. */
const STATUS_TOAST_KEYS: Record<AppointmentStatus, string> = {
  [AppointmentStatus.Scheduled]: 'appointments.toast.scheduled',
  [AppointmentStatus.Arrived]: 'appointments.toast.arrived',
  [AppointmentStatus.NoShow]: 'appointments.toast.noShow',
  [AppointmentStatus.Cancelled]: 'appointments.toast.cancelled',
};

/**
 * The writes that change the state of a saved appointment.
 * onChanged runs after each one, so the page reads the diary again.
 */
export function useAppointmentActions(workers: readonly Worker[], onChanged: () => void): AppointmentActions {
  const dispatch = useAppDispatch();
  const navigate = useNavigate();
  const prompt = usePrompt();
  const [isBusy, setIsBusy] = useState<boolean>(false);

  const run = useCallback(async (write: () => Promise<void>): Promise<boolean> => {
    setIsBusy(true);
    try {
      await write();
      onChanged();
      return true;
    } catch (error) {
      dispatch(showError(error));
      return false;
    } finally {
      setIsBusy(false);
    }
  }, [dispatch, onChanged]);

  const setStatus = useCallback(async (appointment: Appointment, status: AppointmentStatus): Promise<void> => {
    const isDone: boolean = await run(async (): Promise<void> => {
      await setAppointmentStatus(appointment.id, status);
    });
    if (isDone) {
      dispatch(showSuccess(STATUS_TOAST_KEYS[status]));
    }
  }, [dispatch, run]);

  const cancel = useCallback(async (appointment: Appointment): Promise<void> => {
    /** The reason is optional. Null means that the person closed the question. */
    const reason: string | null = await prompt({
      titleKey: 'appointments.cancel.title',
      labelKey: 'appointments.cancel.reason',
    });
    if (reason === null) {
      return;
    }

    const isDone: boolean = await run(async (): Promise<void> => {
      await cancelAppointment(appointment.id, reason);
    });
    if (isDone) {
      dispatch(showSuccess(STATUS_TOAST_KEYS[AppointmentStatus.Cancelled]));
    }
  }, [dispatch, prompt, run]);

  const openNewTicket = useCallback(async (appointment: Appointment): Promise<void> => {
    if (appointment.status !== AppointmentStatus.Arrived) {
      const isMarked: boolean = await run(async (): Promise<void> => {
        await setAppointmentStatus(appointment.id, AppointmentStatus.Arrived);
      });
      if (!isMarked) {
        return;
      }
    }

    const state: NewTicketState = { prefill: ticketPrefill(appointment, workers) };
    void navigate('/tickets/new', { state });
  }, [navigate, run, workers]);

  return { isBusy, setStatus, cancel, openNewTicket };
}
