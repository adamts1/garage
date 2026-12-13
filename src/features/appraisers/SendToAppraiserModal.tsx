import type { Appraiser } from '@garage/shared';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal } from '../../components/Modal';
import { IconMail, IconWhatsapp } from '../../icons';
import styles from './appraisers.module.css';

export interface SendToAppraiserModalProps {
  appraiser: Appraiser;
  /** True while a send is on its way. The two buttons then wait. */
  isSending: boolean;
  onWhatsApp: () => void;
  onEmail: () => void;
  onClose: () => void;
}

/**
 * The person selects how the link goes to the appraiser: WhatsApp or email.
 * The email button is disabled, with the reason, when the appraiser has no email.
 */
export default function SendToAppraiserModal({
  appraiser, isSending, onWhatsApp, onEmail, onClose,
}: SendToAppraiserModalProps): ReactNode {
  const { t } = useTranslation();
  const hasEmail: boolean = appraiser.email !== null;

  return (
    <Modal title="appraisers.send.title" onClose={onClose} size="sm">
      <p className={styles.sendTo}>{t('appraisers.send.to', { name: appraiser.name })}</p>

      <div className={styles.channels}>
        <button type="button" className="btn whatsapp block" onClick={onWhatsApp} disabled={isSending}>
          <IconWhatsapp /> {t('appraisers.send.whatsapp')}
        </button>

        <button
          type="button"
          className="btn ghost block"
          onClick={onEmail}
          disabled={isSending || !hasEmail}
          title={hasEmail ? undefined : t('appraisers.send.noEmail')}
        >
          <IconMail /> {t('appraisers.send.email')}
        </button>
      </div>

      {!hasEmail && <p className={styles.reason}>{t('appraisers.send.noEmail')}</p>}
      {isSending && <p className={styles.reason} role="status">{t('appraisers.send.sending')}</p>}
    </Modal>
  );
}
