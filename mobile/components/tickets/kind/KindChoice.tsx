import type { TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { C } from '../../../lib/theme';
import { KIND_LABEL_KEYS } from './labels';

export interface KindChoiceProps {
  /** The kinds that the business can open. */
  kinds: readonly TicketKind[];
  onPick: (kind: TicketKind) => void;
}

/**
 * The first step of a new ticket in a business with both modules.
 * The person selects the kind, and then the form of that kind opens.
 */
export function KindChoice({ kinds, onPick }: KindChoiceProps): ReactNode {
  const { t } = useTranslation();

  return (
    <View
      style={{
        flex: 1,
        justifyContent: 'center',
        padding: 24,
        gap: 16,
      }}
    >
      <Text style={{ fontSize: 22, fontWeight: '800', color: C.ink, textAlign: 'center' }}>
        {t('ticketKind.pick')}
      </Text>
      {kinds.map((kind: TicketKind): ReactNode => (
        <Pressable
          key={kind}
          onPress={(): void => onPick(kind)}
          accessibilityRole="button"
          style={({ pressed }: { pressed: boolean }) => ({
            paddingVertical: 30,
            borderRadius: 16,
            borderWidth: 1,
            borderColor: C.line,
            backgroundColor: pressed ? C.tint : C.card,
            alignItems: 'center',
          })}
        >
          <Text style={{ fontSize: 22, fontWeight: '800', color: C.ink }}>{t(KIND_LABEL_KEYS[kind])}</Text>
        </Pressable>
      ))}
    </View>
  );
}
