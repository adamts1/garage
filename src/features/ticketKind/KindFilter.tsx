import { TICKET_KINDS, type TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ticketKind.module.css';
import { KIND_LABEL_KEYS } from './labels';

export interface KindFilterProps {
  /** The kind that the list shows. Null shows every kind. */
  value: TicketKind | null;
  onChange: (kind: TicketKind | null) => void;
}

/** The filter of a ticket list by kind: all, mechanics or body shop. */
export default function KindFilter({ value, onChange }: KindFilterProps): ReactNode {
  const { t } = useTranslation();

  return (
    <div className={styles.filter} role="group" aria-label={t('ticketKind.label')}>
      <button
        type="button"
        className={value === null ? styles.on : undefined}
        onClick={(): void => onChange(null)}
      >
        {t('ticketKind.all')}
      </button>
      {TICKET_KINDS.map((kind: TicketKind): ReactNode => (
        <button
          key={kind}
          type="button"
          className={value === kind ? styles.on : undefined}
          onClick={(): void => onChange(kind)}
        >
          {t(KIND_LABEL_KEYS[kind])}
        </button>
      ))}
    </div>
  );
}
