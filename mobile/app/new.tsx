/* The phone route for creating a ticket. The form lives in
   components/tickets/TicketCreate so the tablet two-pane can embed it beside the
   list; here it is a full screen. On save we replace this screen with the freshly
   created ticket rather than stacking on top of it. */

import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { getAppointment, listWorkers, ticketPrefill, type Appointment, type TicketPrefill, type Worker } from '@garage/shared';
import { prefillToTicketForm } from '../components/appointments/appointmentParts';
import TicketCreate, { type TicketOrigin } from '../components/tickets/TicketCreate';
import { C, s } from '../lib/theme';

/** The origin of the ticket. Undefined while the appointment loads, and null for a ticket that opens empty. */
type LoadedOrigin = TicketOrigin | null | undefined;

async function readOrigin(appointmentId: string): Promise<TicketOrigin | null> {
  const [appointment, workers]: [Appointment | null, Worker[]] = await Promise.all([
    getAppointment(appointmentId),
    listWorkers(),
  ]);
  if (!appointment) {
    return null;
  }

  const prefill: TicketPrefill = ticketPrefill(appointment, workers);
  return {
    appointmentId: prefill.appointmentId,
    initialForm: prefillToTicketForm(prefill),
    workerCode: prefill.workerCode,
  };
}

/**
 * The diary sends the id of an appointment, and the form starts with its values.
 * An appointment that cannot be read does not stop the work: the form opens empty.
 */
function useTicketOrigin(appointmentId: string | undefined): LoadedOrigin {
  const [origin, setOrigin] = useState<LoadedOrigin>(appointmentId ? undefined : null);

  useEffect((): (() => void) => {
    let isCurrent = true;

    if (appointmentId) {
      void readOrigin(appointmentId)
        .catch((): null => null)
        .then((found: TicketOrigin | null): void => {
          if (isCurrent) {
            setOrigin(found);
          }
        });
    }

    return (): void => {
      isCurrent = false;
    };
  }, [appointmentId]);

  return origin;
}

export default function NewTicketRoute() {
  const router = useRouter();
  const { appointmentId } = useLocalSearchParams<{ appointmentId?: string }>();
  const origin: LoadedOrigin = useTicketOrigin(appointmentId);

  if (origin === undefined) {
    return (
      <View style={s.screen}>
        <View style={s.centred}><ActivityIndicator color={C.ink} /></View>
      </View>
    );
  }

  return (
    <TicketCreate
      origin={origin ?? undefined}
      onClose={() => router.back()}
      onCreated={(key) => router.replace(`/ticket/${key}`)}
      onOpenTicket={(key) => router.replace(`/ticket/${key}`)}
    />
  );
}
