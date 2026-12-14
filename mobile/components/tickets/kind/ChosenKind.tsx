import type { TicketKind } from '@garage/shared';
import type { ReactNode } from 'react';
import { Pressable, Text } from 'react-native';
import { useTranslation } from 'react-i18next';
import { C } from '../../../lib/theme';
import { KIND_LABEL_KEYS } from './labels';

/**
 * The kind that the person selected for the new ticket, under the title of the form.
 * A press goes back to the question. The typed values stay on the form.
 */
export function ChosenKind({ kind, onChange }: { kind: TicketKind; onChange: () => void }): ReactNode {
  const { t } = useTranslation();

  return (
    <Pressable
      onPress={onChange}
      hitSlop={8}
      accessibilityRole="button"
      style={{
        flexDirection: 'row-reverse',
        alignSelf: 'center',
        alignItems: 'center',
        gap: 8,
        marginBottom: 10,
        paddingHorizontal: 12,
        paddingVertical: 5,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: C.line,
        backgroundColor: C.tint,
      }}
    >
      <Text style={{ fontSize: 14, fontWeight: '700', color: C.ink }}>{t(KIND_LABEL_KEYS[kind])}</Text>
      <Text style={{ fontSize: 13, fontWeight: '600', color: C.slate, textDecorationLine: 'underline' }}>
        {t('ticketKind.change')}
      </Text>
    </Pressable>
  );
}
