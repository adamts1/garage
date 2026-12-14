import { ticketKindOf, type Ticket } from '@garage/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ticketKind.module.css';
import { KIND_LABEL_KEYS } from './labels';

/**
 * A small label with the kind of a ticket.
 * Only a business with both modules shows it. In a business with one module
 * every ticket has the same kind, and the label is noise.
 */
export default function KindBadge({ ticket }: { ticket: Ticket }): ReactNode {
  const { t } = useTranslation();
  const kind = ticketKindOf(ticket.kind);

  return (
    <span className={styles.badge} data-kind={kind}>
      {t(KIND_LABEL_KEYS[kind])}
    </span>
  );
}
