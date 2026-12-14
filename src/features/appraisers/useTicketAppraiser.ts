/**
 * This file holds the appraiser of one body-shop ticket: the choice, the sends and their writes.
 * The choice and a send save at once. They are not a part of the ticket draft,
 * because a link that goes out must not wait for the save button.
 */

import {
  appraiserMessage, appraiserShareUrl, appraiserWaLink, createAppraiserShare, garageName, getPublicAppUrl,
  listAppraiserShares, listAppraiserUses, revokeAppraiserShare, sendAppraiserEmail, setTicketAppraiser,
  ShareChannel, ShareRefusal, shareRefusalOf,
  type Appraiser, type AppraiserShare, type AppraiserUse, type SentAppraiserShare, type Ticket,
} from '@garage/shared';
import { useCallback, useEffect, useState } from 'react';
import { showError, showErrorKey, showSuccess, useAppDispatch, useConfirm } from '../../store';

/**
 * The text key of each refusal.
 * The keys are written in full, so the translation key test finds them.
 */
const REFUSAL_KEYS: Record<ShareRefusal, string> = {
  [ShareRefusal.NoDamagePhotos]: 'appraisers.ticket.noDamagePhotos',
  [ShareRefusal.InactiveAppraiser]: 'appraisers.ticket.inactiveNote',
  [ShareRefusal.NoEmail]: 'appraisers.send.noEmail',
  [ShareRefusal.DailyLimit]: 'appraisers.send.dailyLimit',
  [ShareRefusal.NotSent]: 'appraisers.send.emailFailed',
};

export interface TicketAppraiser {
  /** The id of the appraiser of the ticket, or null. */
  chosenId: string | null;
  /** The links of this ticket, newest first. */
  shares: AppraiserShare[];
  /** The newest sends of the business, for the "recently used" part of the picker. */
  uses: AppraiserUse[];
  /** True while a send is on its way. */
  isSending: boolean;
  choose: (appraiser: Appraiser) => Promise<boolean>;
  /** Resolves true when the link was made and WhatsApp opened. */
  sendWhatsApp: (appraiser: Appraiser) => Promise<boolean>;
  /** Resolves true when the server sent the mail. */
  sendEmail: (appraiser: Appraiser) => Promise<boolean>;
  /** Asks first. */
  revoke: (share: AppraiserShare, appraiserName: string) => Promise<void>;
}

function messageOf(share: SentAppraiserShare): string {
  return appraiserMessage({
    garageName: garageName(),
    car: share.car,
    damagePhotos: share.damagePhotos,
    link: appraiserShareUrl(share.code),
  });
}

export function useTicketAppraiser(ticket: Ticket): TicketAppraiser {
  const dispatch = useAppDispatch();
  const confirm = useConfirm();
  const [chosenId, setChosenId] = useState<string | null>(ticket.appraiserId ?? null);
  const [shares, setShares] = useState<AppraiserShare[]>([]);
  const [uses, setUses] = useState<AppraiserUse[]>([]);
  const [isSending, setIsSending] = useState<boolean>(false);

  /** Another device can change the appraiser. The ticket then comes again with the new value. */
  useEffect((): void => {
    setChosenId(ticket.appraiserId ?? null);
  }, [ticket.appraiserId]);

  const loadSends = useCallback((): void => {
    Promise.all([listAppraiserShares(ticket.k), listAppraiserUses()])
      .then(([ticketShares, businessUses]: [AppraiserShare[], AppraiserUse[]]): void => {
        setShares(ticketShares);
        setUses(businessUses);
      })
      .catch((error: unknown): void => {
        dispatch(showError(error));
      });
  }, [dispatch, ticket.k]);

  useEffect(loadSends, [loadSends]);

  const showSendError = useCallback(
    (error: unknown): void => {
      const refusal: ShareRefusal | null = shareRefusalOf(error);
      if (refusal !== null) {
        dispatch(showErrorKey(REFUSAL_KEYS[refusal]));
        return;
      }
      dispatch(showError(error));
    },
    [dispatch],
  );

  const choose = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      try {
        await setTicketAppraiser(ticket.k, appraiser.id);
        setChosenId(appraiser.id);
        return true;
      } catch (error) {
        dispatch(showError(error));
        return false;
      }
    },
    [dispatch, ticket.k],
  );

  const sendWhatsApp = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      if (getPublicAppUrl() === '') {
        dispatch(showErrorKey('appraisers.send.noPublicUrl'));
        return false;
      }
      if (appraiserWaLink(appraiser.phone, '') === null) {
        dispatch(showErrorKey('appraisers.send.noWhatsappNumber'));
        return false;
      }

      /**
       * The tab opens now, at the moment of the click, and gets its address
       * when the link is ready. A tab that opens after a wait is stopped by
       * the browser as a pop-up.
       */
      const tab: Window | null = window.open('', '_blank');
      if (tab === null) {
        dispatch(showErrorKey('appraisers.send.popupBlocked'));
        return false;
      }

      setIsSending(true);
      try {
        const share: SentAppraiserShare = await createAppraiserShare(ticket.k, appraiser.id, ShareChannel.WhatsApp);
        const link: string | null = appraiserWaLink(appraiser.phone, messageOf(share));

        /** The chat page must not reach back into this app. */
        tab.opener = null;
        tab.location.href = link ?? '';
        dispatch(showSuccess('appraisers.send.whatsappOpened'));
        return true;
      } catch (error) {
        tab.close();
        showSendError(error);
        return false;
      } finally {
        setIsSending(false);
        loadSends();
      }
    },
    [dispatch, loadSends, showSendError, ticket.k],
  );

  const sendEmail = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      setIsSending(true);
      try {
        const share: SentAppraiserShare = await sendAppraiserEmail(ticket.k, appraiser.id);
        dispatch(showSuccess('appraisers.send.emailSent', { to: share.sentTo }));
        return true;
      } catch (error) {
        showSendError(error);
        return false;
      } finally {
        setIsSending(false);
        loadSends();
      }
    },
    [dispatch, loadSends, showSendError, ticket.k],
  );

  const revoke = useCallback(
    async (share: AppraiserShare, appraiserName: string): Promise<void> => {
      const isConfirmed: boolean = await confirm({
        titleKey: 'appraisers.ticket.revokeTitle',
        bodyKey: 'appraisers.ticket.revokeBody',
        values: { name: appraiserName },
        danger: true,
      });
      if (!isConfirmed) {
        return;
      }

      try {
        await revokeAppraiserShare(share.id);
        dispatch(showSuccess('appraisers.ticket.revoked'));
      } catch (error) {
        dispatch(showError(error));
      } finally {
        loadSends();
      }
    },
    [confirm, dispatch, loadSends],
  );

  return { chosenId, shares, uses, isSending, choose, sendWhatsApp, sendEmail, revoke };
}
