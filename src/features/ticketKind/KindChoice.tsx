import type { TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import styles from './ticketKind.module.css';
import { KIND_LABEL_KEYS } from './labels';

export interface KindChoiceProps {
  /** The kinds that the business can open. */
  kinds: readonly TicketKind[];
  onPick: (kind: TicketKind) => void;
  onCancel: () => void;
}

/**
 * The first step of a new ticket in a business with both modules.
 * The person selects the kind, and then the form of that kind opens.
 */
export default function KindChoice({ kinds, onPick, onCancel }: KindChoiceProps): ReactNode {
  const { t } = useTranslation();

  return (
    <div className={styles.choice}>
      <h2 className={styles.choiceTitle}>{t('ticketKind.pick')}</h2>
      <div className={styles.choiceList}>
        {kinds.map((kind: TicketKind): ReactNode => (
          <button
            key={kind}
            type="button"
            className={styles.choiceButton}
            data-kind={kind}
            onClick={(): void => onPick(kind)}
          >
            {t(KIND_LABEL_KEYS[kind])}
          </button>
        ))}
      </div>
      <Button onClick={onCancel}>{t('newTicket.backToBoard')} ←</Button>
    </div>
  );
}
