/**
 * The person selects how the link goes to the appraiser: WhatsApp or email.
 * The email button is disabled, with the reason, when the appraiser has no email.
 * The email goes out from the server. No mail app opens on the phone.
 */

import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { Appraiser } from '@garage/shared';
import { C, s } from '../../../lib/theme';
import { Button, Sheet } from '../../ui';

export function SendToAppraiserSheet({
  appraiser,
  isSending,
  onWhatsApp,
  onEmail,
  onClose,
}: {
  /** Null while the sheet is closed. */
  appraiser: Appraiser | null;
  /** True while a send is on its way. The two buttons then wait. */
  isSending: boolean;
  onWhatsApp: () => void;
  onEmail: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const hasEmail: boolean = appraiser !== null && appraiser.email !== null;

  return (
    <Sheet visible={appraiser !== null} onClose={onClose} title={t('appraisers.send.title')}>
      <View style={{ padding: 12, gap: 12 }}>
        <Text style={s.body}>{t('appraisers.send.to', { name: appraiser?.name ?? '' })}</Text>

        <Button label={t('appraisers.send.whatsapp')} onPress={onWhatsApp} color={C.whatsapp} busy={isSending} />
        <Button
          label={t('appraisers.send.email')}
          onPress={onEmail}
          variant="outline"
          disabled={!hasEmail}
          busy={isSending && hasEmail}
        />

        {hasEmail ? null : <Text style={[s.dim, { textAlign: 'center' }]}>{t('appraisers.send.noEmail')}</Text>}
      </View>
    </Sheet>
  );
}
