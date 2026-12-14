import {
  PhotoStage, photosInGroup, ShareChannel, ShareState, shareStateOf,
  type Appraiser, type AppraiserShare, type Ticket, type TicketPhoto,
} from '@garage/shared';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { Pill, type PillTone } from '../../components/Pill';
import { IconDoc } from '../../icons';
import AppraiserPicker from './AppraiserPicker';
import SendToAppraiserModal from './SendToAppraiserModal';
import styles from './appraisers.module.css';
import { useAppraiserList, type AppraiserList } from './useAppraiserList';
import { useTicketAppraiser, type TicketAppraiser } from './useTicketAppraiser';

/**
 * The text keys of the link states and of the channels.
 * The keys are written in full, so the translation key test finds them.
 */
const STATE_KEYS: Record<ShareState, string> = {
  [ShareState.Valid]: 'appraisers.ticket.state.valid',
  [ShareState.Expired]: 'appraisers.ticket.state.expired',
  [ShareState.Revoked]: 'appraisers.ticket.state.revoked',
};

const STATE_TONES: Record<ShareState, PillTone> = {
  [ShareState.Valid]: 'ok',
  [ShareState.Expired]: 'neutral',
  [ShareState.Revoked]: 'danger',
};

const CHANNEL_KEYS: Record<ShareChannel, string> = {
  [ShareChannel.WhatsApp]: 'appraisers.ticket.channel.whatsapp',
  [ShareChannel.Email]: 'appraisers.ticket.channel.email',
};

/** What the screen does after the person selects an appraiser in the picker. */
enum AfterPick {
  /** Only the choice changes. */
  Stay = 'stay',
  /** The person pressed "send" with no appraiser. The channel question comes next. */
  Send = 'send',
}

function timeText(isoTime: string): string {
  return new Date(isoTime).toLocaleString('he-IL', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function dateText(isoTime: string): string {
  return new Date(isoTime).toLocaleDateString('he-IL', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export interface AppraiserSectionProps {
  ticket: Ticket;
  /** The photos of the ticket. The link needs at least one damage photo. */
  photos: readonly TicketPhoto[];
  /**
   * False for a cancelled ticket. It shows its appraiser and its sends, and takes no new choice or send.
   * A link that is open can still be revoked, because a revoke only closes the access of the appraiser.
   */
  canEdit: boolean;
}

/**
 * The appraiser of a body-shop ticket on the web ticket page: the choice, the
 * "send to appraiser" button, and the list of the links that went out.
 */
export default function AppraiserSection({ ticket, photos, canEdit }: AppraiserSectionProps): ReactNode {
  const { t } = useTranslation();
  const list: AppraiserList = useAppraiserList();
  const appraiser: TicketAppraiser = useTicketAppraiser(ticket);
  const [afterPick, setAfterPick] = useState<AfterPick | null>(null);
  const [isChannelOpen, setIsChannelOpen] = useState<boolean>(false);

  const findAppraiser = (id: string | null): Appraiser | undefined =>
    list.appraisers.find((candidate: Appraiser): boolean => candidate.id === id);

  const chosen: Appraiser | undefined = findAppraiser(appraiser.chosenId);
  const damageCount: number = photosInGroup(photos, ticket.kind, PhotoStage.Damage).length;
  const hasDamagePhotos: boolean = damageCount > 0;
  /** An appraiser that was switched off stays on the ticket, but a new link needs an active appraiser. */
  const canSendToChosen: boolean = chosen !== undefined && chosen.isActive;

  const onSendPressed = (): void => {
    if (canSendToChosen) {
      setIsChannelOpen(true);
      return;
    }
    setAfterPick(AfterPick.Send);
  };

  const onPicked = async (picked: Appraiser): Promise<void> => {
    const shouldSend: boolean = afterPick === AfterPick.Send;
    setAfterPick(null);

    if ((await appraiser.choose(picked)) && shouldSend) {
      setIsChannelOpen(true);
    }
  };

  const send = async (channel: ShareChannel): Promise<void> => {
    if (chosen === undefined) {
      return;
    }

    const isSent: boolean = channel === ShareChannel.WhatsApp
      ? await appraiser.sendWhatsApp(chosen)
      : await appraiser.sendEmail(chosen);
    if (isSent) {
      setIsChannelOpen(false);
    }
  };

  return (
    <section className="card" id="tp-appraiser">
      <div className="tp-works-head">
        <h3 className="card-title"><IconDoc /> {t('appraisers.ticket.title')}</h3>
      </div>

      <div className={styles.chosen}>
        {chosen === undefined ? (
          <span className={styles.none}>{t('appraisers.ticket.none')}</span>
        ) : (
          <div className={styles.chosenText}>
            <span className={styles.chosenName}>
              {chosen.name}
              {!chosen.isActive && <Pill>{t('appraisers.inactive')}</Pill>}
            </span>
            <span className={styles.chosenDetail} dir="ltr">{chosen.phone}</span>
            {chosen.email !== null && <span className={styles.chosenDetail} dir="ltr">{chosen.email}</span>}
          </div>
        )}

        {canEdit && (
          <Button size="sm" onClick={(): void => setAfterPick(AfterPick.Stay)}>
            {t(chosen === undefined ? 'appraisers.ticket.choose' : 'appraisers.ticket.change')}
          </Button>
        )}
      </div>

      {chosen !== undefined && !chosen.isActive && canEdit && (
        <p className={styles.reason}>{t('appraisers.ticket.inactiveNote')}</p>
      )}

      {canEdit && (
        <>
          <Button
            variant="primary"
            className={styles.send}
            onClick={onSendPressed}
            disabled={!hasDamagePhotos}
            title={hasDamagePhotos ? undefined : t('appraisers.ticket.noDamagePhotos')}
          >
            {t('appraisers.ticket.send')}
          </Button>
          {!hasDamagePhotos && <p className={styles.reason}>{t('appraisers.ticket.noDamagePhotos')}</p>}
        </>
      )}

      {appraiser.shares.length > 0 && (
        <ul className={styles.sends} aria-label={t('appraisers.ticket.sends')}>
          {appraiser.shares.map((share: AppraiserShare): ReactNode => {
            const state: ShareState = shareStateOf(share, new Date());
            const name: string = findAppraiser(share.appraiserId)?.name ?? t('appraisers.ticket.unknownAppraiser');

            return (
              <li key={share.id} className={styles.sendRow}>
                <div className={styles.sendText}>
                  <span className={styles.sendName}>{name}</span>
                  <span className={styles.sendDetail}>
                    {t(CHANNEL_KEYS[share.channel])} · <span dir="ltr">{share.sentTo}</span> · <span dir="ltr">{timeText(share.createdAt)}</span>
                  </span>
                  {state === ShareState.Valid && (
                    <span className={styles.sendDetail}>
                      {t('appraisers.ticket.validUntil', { date: dateText(share.expiresAt) })}
                    </span>
                  )}
                </div>
                <Pill tone={STATE_TONES[state]}>{t(STATE_KEYS[state])}</Pill>
                {state === ShareState.Valid && (
                  <Button variant="ghostDanger" size="sm" onClick={(): void => { void appraiser.revoke(share, name); }}>
                    {t('appraisers.ticket.revoke')}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {afterPick !== null && (
        <AppraiserPicker
          list={list}
          uses={appraiser.uses}
          onPick={(picked: Appraiser): void => { void onPicked(picked); }}
          onClose={(): void => setAfterPick(null)}
        />
      )}

      {isChannelOpen && chosen !== undefined && (
        <SendToAppraiserModal
          appraiser={chosen}
          isSending={appraiser.isSending}
          onWhatsApp={(): void => { void send(ShareChannel.WhatsApp); }}
          onEmail={(): void => { void send(ShareChannel.Email); }}
          onClose={(): void => setIsChannelOpen(false)}
        />
      )}
    </section>
  );
}
