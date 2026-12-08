/** A new appointment. The diary sends the day that it shows. */

import { useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import {
  isDay, newAppointmentForm, nextHalfHour, type AppointmentFormValues, type Worker,
} from '@garage/shared';
import { AppointmentForm } from '../../components/appointments/AppointmentForm';
import { useGarageWorkers } from '../../components/appointments/useGarageWorkers';

/** A new appointment on a day that is not today starts here until a person picks a time. */
const DEFAULT_NEW_TIME = '08:00';

function startForm(dayParam: string | undefined): AppointmentFormValues {
  const next = nextHalfHour();
  const day: string = dayParam !== undefined && isDay(dayParam) ? dayParam : next.day;

  return newAppointmentForm(day, day === next.day ? next.time : DEFAULT_NEW_TIME);
}

export default function NewAppointmentRoute() {
  const router = useRouter();
  const params = useLocalSearchParams<{ day?: string }>();
  const workers: Worker[] = useGarageWorkers();
  const [initial] = useState<AppointmentFormValues>((): AppointmentFormValues => startForm(params.day));

  return (
    <AppointmentForm
      initial={initial}
      appointmentId={null}
      workers={workers}
      onSaved={(): void => router.back()}
    />
  );
}
