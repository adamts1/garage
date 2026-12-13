import { TICKET_KINDS, type TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Chip, ChipRow } from '../../ui';
import { KIND_LABEL_KEYS } from './labels';

export interface KindFilterProps {
  /** The kind that the list shows. Null shows every kind. */
  value: TicketKind | null;
  onChange: (kind: TicketKind | null) => void;
}

/** The filter of the ticket list by kind: all, mechanics or body shop. */
export function KindFilter({ value, onChange }: KindFilterProps): ReactNode {
  const { t } = useTranslation();

  return (
    <ChipRow>
      <Chip
        label={`${t('ticketKind.label')}: ${t('ticketKind.all')}`}
        active={value === null}
        onPress={(): void => onChange(null)}
      />
      {TICKET_KINDS.map((kind: TicketKind): ReactNode => (
        <Chip
          key={kind}
          label={t(KIND_LABEL_KEYS[kind])}
          active={value === kind}
          onPress={(): void => onChange(kind)}
        />
      ))}
    </ChipRow>
  );
}
