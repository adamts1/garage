import { AppointmentStatus } from '@garage/shared';
import { C } from '../../lib/theme';

export interface StatusColors {
  background: string;
  text: string;
}

/** The colours of the status badge. */
export const STATUS_COLORS: Record<AppointmentStatus, StatusColors> = {
  [AppointmentStatus.Scheduled]: { background: C.tint, text: C.slate },
  [AppointmentStatus.Arrived]: { background: C.okBg, text: C.okText },
  [AppointmentStatus.NoShow]: { background: C.warnBg, text: C.warnText },
  [AppointmentStatus.Cancelled]: { background: C.dangerBg, text: C.danger },
};
