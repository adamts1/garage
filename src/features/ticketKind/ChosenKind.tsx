import type { TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ticketKind.module.css';
import { KIND_LABEL_KEYS } from './labels';

/**
 * The kind that the person selected for the new ticket, at the top of the form.
 * A press goes back to the question. The typed values stay on the form.
 */
export default function ChosenKind({ kind, onChange }: { kind: TicketKind; onChange: () => void }): ReactNode {
  const { t } = useTranslation();

  return (
    <button type="button" className={styles.chosen} onClick={onChange}>
      {t(KIND_LABEL_KEYS[kind])}
      <span>{t('ticketKind.change')}</span>
    </button>
  );
}
