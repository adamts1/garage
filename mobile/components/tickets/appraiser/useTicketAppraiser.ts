/**
 * This file holds the appraiser of one body-shop ticket on the phone:
 * the list of appraisers, the choice, the sends and their writes.
 * The choice and a send save at once. They are not a part of the ticket draft.
 */

import { useCallback, useEffect, useState } from 'react';
import { Alert, Linking } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  appraiserMessage, appraiserShareUrl, appraiserWaLink, createAppraiser, createAppraiserShare, garageName,
  isDuplicateAppraiserPhone, listAppraisers, listAppraiserShares, listAppraiserUses, revokeAppraiserShare,
  sendAppraiserEmail, setAppraiserActive, setTicketAppraiser, ShareChannel, ShareRefusal, shareRefusalOf,
  type Appraiser, type AppraiserInput, type AppraiserShare, type AppraiserUse, type SentAppraiserShare,
} from '@garage/shared';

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
  /** All the appraisers of the business, also the ones that are not active. */
  appraisers: Appraiser[];
  /** The id of the appraiser of the ticket, or null. */
  chosenId: string | null;
  /** The links of this ticket, newest first. */
  shares: AppraiserShare[];
  /** The newest sends of the business, for the "recently used" part of the picker. */
  uses: AppraiserUse[];
  isLoading: boolean;
  /** True while a send is on its way. */
  isSending: boolean;
  choose: (appraiser: Appraiser) => Promise<boolean>;
  /** Resolves the new appraiser, or null when the save failed. */
  add: (input: AppraiserInput) => Promise<Appraiser | null>;
  /** Switches an appraiser on again. Resolves true when it went through. */
  activate: (appraiser: Appraiser) => Promise<boolean>;
  /** Resolves true when the link was made and WhatsApp opened. */
  sendWhatsApp: (appraiser: Appraiser) => Promise<boolean>;
  /** Resolves true when the server sent the mail. */
  sendEmail: (appraiser: Appraiser) => Promise<boolean>;
  /** Asks first. */
  confirmRevoke: (share: AppraiserShare, appraiserName: string) => void;
}

function textOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  if (typeof error === 'object' && error !== null && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }

  return String(error);
}

function messageOf(share: SentAppraiserShare): string {
  return appraiserMessage({
    garageName: garageName(),
    car: share.car,
    damagePhotos: share.damagePhotos,
    link: appraiserShareUrl(share.code),
  });
}

export function useTicketAppraiser(ticketKey: string, storedAppraiserId: string | null): TicketAppraiser {
  const { t } = useTranslation();
  const [appraisers, setAppraisers] = useState<Appraiser[]>([]);
  const [chosenId, setChosenId] = useState<string | null>(storedAppraiserId);
  const [shares, setShares] = useState<AppraiserShare[]>([]);
  const [uses, setUses] = useState<AppraiserUse[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSending, setIsSending] = useState<boolean>(false);

  /** Another device can change the appraiser. The ticket then comes again with the new value. */
  useEffect((): void => {
    setChosenId(storedAppraiserId);
  }, [storedAppraiserId]);

  const showError = useCallback(
    (error: unknown): void => {
      const refusal: ShareRefusal | null = shareRefusalOf(error);
      Alert.alert(t('common.error'), refusal === null ? textOf(error) : t(REFUSAL_KEYS[refusal]));
    },
    [t],
  );

  const loadAppraisers = useCallback(async (): Promise<void> => {
    setAppraisers(await listAppraisers());
  }, []);

  const loadSends = useCallback(async (): Promise<void> => {
    const [ticketShares, businessUses]: [AppraiserShare[], AppraiserUse[]] = await Promise.all([
      listAppraiserShares(ticketKey),
      listAppraiserUses(),
    ]);
    setShares(ticketShares);
    setUses(businessUses);
  }, [ticketKey]);

  useEffect((): (() => void) => {
    let isAlive = true;

    Promise.all([loadAppraisers(), loadSends()])
      .catch(showError)
      .finally((): void => {
        if (isAlive) {
          setIsLoading(false);
        }
      });

    return (): void => {
      isAlive = false;
    };
  }, [loadAppraisers, loadSends, showError]);

  const choose = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      try {
        await setTicketAppraiser(ticketKey, appraiser.id);
        setChosenId(appraiser.id);
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    },
    [showError, ticketKey],
  );

  const add = useCallback(
    async (input: AppraiserInput): Promise<Appraiser | null> => {
      try {
        const appraiser: Appraiser = await createAppraiser(input);
        await loadAppraisers();
        return appraiser;
      } catch (error) {
        /** The database keeps one appraiser for one phone. This case has its own text. */
        if (isDuplicateAppraiserPhone(error)) {
          Alert.alert(t('common.error'), t('appraisers.errors.phoneTaken'));
          return null;
        }
        showError(error);
        return null;
      }
    },
    [loadAppraisers, showError, t],
  );

  const activate = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      try {
        await setAppraiserActive(appraiser.id, true);
        await loadAppraisers();
        return true;
      } catch (error) {
        showError(error);
        return false;
      }
    },
    [loadAppraisers, showError],
  );

  /** The list of sends is read again after each send, also after one that failed half way. */
  const reloadSends = useCallback((): void => {
    loadSends().catch(showError);
  }, [loadSends, showError]);

  const sendWhatsApp = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      if (appraiserWaLink(appraiser.phone, '') === null) {
        Alert.alert(t('common.error'), t('appraisers.send.noWhatsappNumber'));
        return false;
      }

      setIsSending(true);
      try {
        const share: SentAppraiserShare = await createAppraiserShare(ticketKey, appraiser.id, ShareChannel.WhatsApp);
        const link: string | null = appraiserWaLink(appraiser.phone, messageOf(share));
        if (link === null) {
          return false;
        }

        await Linking.openURL(link);
        return true;
      } catch (error) {
        showError(error);
        return false;
      } finally {
        setIsSending(false);
        reloadSends();
      }
    },
    [reloadSends, showError, t, ticketKey],
  );

  const sendEmail = useCallback(
    async (appraiser: Appraiser): Promise<boolean> => {
      setIsSending(true);
      try {
        const share: SentAppraiserShare = await sendAppraiserEmail(ticketKey, appraiser.id);
        Alert.alert(t('appraisers.send.emailSentTitle'), t('appraisers.send.emailSent', { to: share.sentTo }));
        return true;
      } catch (error) {
        showError(error);
        return false;
      } finally {
        setIsSending(false);
        reloadSends();
      }
    },
    [reloadSends, showError, t, ticketKey],
  );

  const revoke = useCallback(
    async (share: AppraiserShare): Promise<void> => {
      try {
        await revokeAppraiserShare(share.id);
      } catch (error) {
        showError(error);
      } finally {
        reloadSends();
      }
    },
    [reloadSends, showError],
  );

  const confirmRevoke = useCallback(
    (share: AppraiserShare, appraiserName: string): void => {
      Alert.alert(t('appraisers.ticket.revokeTitle'), t('appraisers.ticket.revokeBody', { name: appraiserName }), [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('appraisers.ticket.revoke'),
          style: 'destructive',
          onPress: (): void => { void revoke(share); },
        },
      ]);
    },
    [revoke, t],
  );

  return {
    appraisers, chosenId, shares, uses, isLoading, isSending,
    choose, add, activate, sendWhatsApp, sendEmail, confirmRevoke,
  };
}
