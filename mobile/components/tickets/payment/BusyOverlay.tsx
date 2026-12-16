/**
 * A wait that blocks the screen: a document is on its way from the provider.
 * The wait is the longest thing the ticket screen does, and a disabled
 * button says nothing about it.
 */

import { ActivityIndicator, Modal, Text, View } from 'react-native';
import { C, s } from '../../../lib/theme';

export function BusyOverlay({ text }: { text: string | null }) {
  return (
    <Modal visible={text !== null} transparent animationType="fade">
      <View style={[s.centred, { backgroundColor: 'rgba(0,0,0,0.35)', padding: 28 }]}>
        <View style={[s.card, { alignItems: 'center', gap: 12, minWidth: 220 }]}>
          <ActivityIndicator color={C.ink} />
          <Text style={[s.body, { textAlign: 'center' }]}>{text ?? ''}</Text>
        </View>
      </View>
    </Modal>
  );
}
