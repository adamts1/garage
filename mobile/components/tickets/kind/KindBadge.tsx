import { TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { C } from '../../../lib/theme';
import { KIND_LABEL_KEYS } from './labels';

/**
 * The kind of a ticket as a small label on its card.
 * A list shows it only in a business that has tickets of the two kinds.
 */
export function KindBadge({ kind }: { kind: TicketKind }): ReactNode {
  const { t } = useTranslation();
  const isBodyShop: boolean = kind === TicketKind.BodyShop;

  return (
    <View
      style={{
        paddingHorizontal: 9,
        paddingVertical: 3,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: C.line,
        backgroundColor: isBodyShop ? C.sand : C.tint,
      }}
    >
      <Text style={{ fontSize: 12, fontWeight: '700', color: C.slate }}>{t(KIND_LABEL_KEYS[kind])}</Text>
    </View>
  );
}
