/**
 * The appraiser of a body-shop ticket on the phone: the choice, the
 * "send to appraiser" button, and the list of the links that went out.
 * The card sits under the photos, because the link shows the damage photos.
 */

import { useState } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  ShareChannel, ShareState, shareStateOf, type Appraiser, type AppraiserShare,
} from '@garage/shared';
import { C, s } from '../../../lib/theme';
import { Button } from '../../ui';
import { AppraiserPickerSheet } from './AppraiserPickerSheet';
import { SendToAppraiserSheet } from './SendToAppraiserSheet';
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

const STATE_COLORS: Record<ShareState, string> = {
  [ShareState.Valid]: C.ok,
  [ShareState.Expired]: C.dim,
  [ShareState.Revoked]: C.danger,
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

export function AppraiserCard({
  ticketKey,
  appraiserId,
  damagePhotos,
  canEdit,
}: {
  ticketKey: string;
  /** The appraiser that the database holds for the ticket, or null. */
  appraiserId: string | null;
  /** How many damage photos the ticket holds now. The link needs at least one. */
  damagePhotos: number;
  /**
   * False for a cancelled ticket. It shows its appraiser and its sends, and takes no new choice or send.
   * A link that is open can still be revoked, because a revoke only closes the access of the appraiser.
   */
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const appraiser: TicketAppraiser = useTicketAppraiser(ticketKey, appraiserId);
  const [afterPick, setAfterPick] = useState<AfterPick | null>(null);
  const [isChannelOpen, setIsChannelOpen] = useState<boolean>(false);

  const findAppraiser = (id: string | null): Appraiser | undefined =>
    appraiser.appraisers.find((candidate: Appraiser): boolean => candidate.id === id);

  const chosen: Appraiser | undefined = findAppraiser(appraiser.chosenId);
  const hasDamagePhotos: boolean = damagePhotos > 0;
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
    <View style={[s.card, { gap: 10 }]}>
      <View style={s.rowBetween}>
        <View style={{ flex: 1 }}>
          <Text style={s.label}>{t('appraisers.ticket.title')}</Text>
          {chosen === undefined ? (
            <Text style={s.body}>{t('appraisers.ticket.none')}</Text>
          ) : (
            <>
              <Text style={s.h2}>
                {chosen.isActive ? chosen.name : t('appraisers.ticket.inactiveName', { name: chosen.name })}
              </Text>
              <Text style={s.dim}>{chosen.phone}</Text>
            </>
          )}
        </View>
        {canEdit ? (
          <Button
            label={t(chosen === undefined ? 'appraisers.ticket.choose' : 'appraisers.ticket.change')}
            onPress={(): void => setAfterPick(AfterPick.Stay)}
            variant="secondary"
            size="sm"
          />
        ) : null}
      </View>

      {canEdit && chosen !== undefined && !chosen.isActive ? (
        <Text style={s.dim}>{t('appraisers.ticket.inactiveNote')}</Text>
      ) : null}

      {canEdit ? (
        <Button label={t('appraisers.ticket.send')} onPress={onSendPressed} disabled={!hasDamagePhotos} />
      ) : null}
      {canEdit && !hasDamagePhotos ? (
        <Text style={[s.dim, { textAlign: 'center' }]}>{t('appraisers.ticket.noDamagePhotos')}</Text>
      ) : null}

      {appraiser.shares.map((share: AppraiserShare) => {
        const state: ShareState = shareStateOf(share, new Date());
        const name: string = findAppraiser(share.appraiserId)?.name ?? t('appraisers.ticket.unknownAppraiser');

        return (
          <View
            key={share.id}
            style={[s.rowBetween, { borderTopWidth: 1, borderTopColor: C.line, paddingTop: 10 }]}
          >
            <View style={{ flex: 1 }}>
              <Text style={s.body}>{name}</Text>
              <Text style={s.dim}>
                {t('appraisers.ticket.sendLine', {
                  channel: t(CHANNEL_KEYS[share.channel]),
                  time: timeText(share.createdAt),
                })}
              </Text>
              <Text style={[s.dim, { color: STATE_COLORS[state] }]}>
                {state === ShareState.Valid
                  ? t('appraisers.ticket.validUntil', { date: dateText(share.expiresAt) })
                  : t(STATE_KEYS[state])}
              </Text>
            </View>
            {state === ShareState.Valid ? (
              <Button
                label={t('appraisers.ticket.revoke')}
                onPress={(): void => appraiser.confirmRevoke(share, name)}
                variant="link"
                size="sm"
                color={C.danger}
              />
            ) : null}
          </View>
        );
      })}

      <AppraiserPickerSheet
        visible={afterPick !== null}
        appraiser={appraiser}
        onPick={(picked: Appraiser): void => { void onPicked(picked); }}
        onClose={(): void => setAfterPick(null)}
      />

      <SendToAppraiserSheet
        appraiser={isChannelOpen && chosen !== undefined ? chosen : null}
        isSending={appraiser.isSending}
        onWhatsApp={(): void => { void send(ShareChannel.WhatsApp); }}
        onEmail={(): void => { void send(ShareChannel.Email); }}
        onClose={(): void => setIsChannelOpen(false)}
      />
    </View>
  );
}
