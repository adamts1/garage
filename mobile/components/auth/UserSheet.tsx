/* The account bottom sheet, opened from the header menu. Shows who is signed in
   and offers sign-out. It replaced a header button next to the back arrow —
   sign-out is now one deliberate step behind the menu rather than a mistap. */

import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Alert, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  avatarRefOf, errorMessage, getCurrentGarage, listWorkers, loadAvatarUrls, removeWorkerAvatar, signedInAs, signOut,
  uploadWorkerAvatar, type AvatarFile, type AvatarRef, type Worker,
} from '@garage/shared';
import { useAuth } from '../../lib/useAuth';
import { C, s } from '../../lib/theme';
import { CalendarIcon, HistoryIcon, PowerIcon, ReceiptIcon } from '../ui';
import { AvatarSource, pickAvatarPicture, squareAvatar } from './avatarUpload';

export function UserSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const auth = useAuth();
  const router = useRouter();

  /* The staff list, only to turn the account into a person: the sheet showed
     "dani@garage.co.il" where every other screen in the app calls them דני כהן.
     Fetched when the sheet opens rather than held by the app — it is one row's
     worth of answer, wanted about once a shift. An empty list is fine; the
     fallback below is the address, which is what this showed before. */
  const [workers, setWorkers] = useState<Worker[]>([]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    listWorkers()
      .then((team) => { if (live) setWorkers(team); })
      .catch(() => {});
    return () => { live = false; };
  }, [open]);

  const email = auth.session?.user?.email ?? '';
  const garage = auth.garages[0]?.name ?? '';
  const me = signedInAs(workers);
  const title = me?.name || email || t('auth.user');
  const initial = (me?.initials || email.trim()[0] || '👤').toUpperCase();
  const myWorker: Worker | null = me?.worker ?? null;

  /* The photo of the signed-in person. One signed link, read when the sheet
     opens with a photo on the row, and again after a change. */
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [isAvatarBusy, setAvatarBusy] = useState(false);
  const avatarRef: AvatarRef | null = myWorker ? avatarRefOf(myWorker) : null;
  const avatarKey: string = avatarRef ? `${avatarRef.path}#${avatarRef.updatedAt ?? ''}` : '';
  useEffect(() => {
    if (!avatarRef) {
      setAvatarUrl(null);
      return;
    }
    let live = true;
    loadAvatarUrls([avatarRef])
      .then((urls) => { if (live) setAvatarUrl(urls.get(avatarRef.path) ?? null); })
      .catch(() => { if (live) setAvatarUrl(null); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- avatarKey stands for avatarRef
  }, [avatarKey]);

  const reloadWorkers = (): void => {
    listWorkers()
      .then(setWorkers)
      .catch(() => {});
  };

  const changeAvatar = async (source: AvatarSource): Promise<void> => {
    const garageId: string | undefined = getCurrentGarage()?.id;
    if (!myWorker || !garageId) {
      return;
    }
    const asset = await pickAvatarPicture(source);
    if (!asset) {
      return;
    }
    setAvatarBusy(true);
    try {
      const file: AvatarFile = await squareAvatar(asset);
      await uploadWorkerAvatar(myWorker, garageId, file);
      reloadWorkers();
    } catch (error) {
      Alert.alert(t('auth.avatar.failed'), errorMessage(error));
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeAvatar = async (): Promise<void> => {
    const garageId: string | undefined = getCurrentGarage()?.id;
    if (!myWorker || !garageId) {
      return;
    }
    setAvatarBusy(true);
    try {
      await removeWorkerAvatar(myWorker, garageId);
      reloadWorkers();
    } catch (error) {
      Alert.alert(t('auth.avatar.failed'), errorMessage(error));
    } finally {
      setAvatarBusy(false);
    }
  };

  /**
   * A tap on the face offers the camera, the library and, when there is a
   * photo, its removal. The system alert is the action sheet of this app.
   */
  const askAvatar = (): void => {
    if (!myWorker) {
      Alert.alert(t('auth.avatar.title'), t('auth.avatar.noWorker'));
      return;
    }
    const buttons = [
      { text: t('auth.avatar.camera'), onPress: (): void => { void changeAvatar(AvatarSource.Camera); } },
      { text: t('auth.avatar.library'), onPress: (): void => { void changeAvatar(AvatarSource.Library); } },
    ];
    if (myWorker.avatarPath) {
      buttons.push({
        text: t('auth.avatar.remove'),
        onPress: (): void => {
          Alert.alert(t('auth.avatar.remove'), t('auth.avatar.removeConfirm'), [
            { text: t('common.cancel'), style: 'cancel' },
            { text: t('auth.avatar.remove'), style: 'destructive', onPress: (): void => { void removeAvatar(); } },
          ]);
        },
      });
    }
    Alert.alert(t('auth.avatar.title'), undefined, [
      ...buttons,
      { text: t('common.cancel'), style: 'cancel' },
    ]);
  };

  const doSignOut = () => {
    onClose();
    void signOut();
  };

  return (
    <Modal visible={open} transparent animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, justifyContent: 'flex-end' }}>
        <Pressable
          style={StyleSheet.absoluteFill}
          onPress={onClose}
          accessibilityLabel={t('common.close')}
        />

        <View
          style={{
            backgroundColor: C.card,
            borderTopLeftRadius: 20,
            borderTopRightRadius: 20,
            paddingTop: 10,
            paddingBottom: insets.bottom + 12,
          }}
        >
          {/* grabber */}
          <View
            style={{
              alignSelf: 'center',
              width: 40,
              height: 4,
              borderRadius: 2,
              backgroundColor: C.line,
              marginBottom: 8,
            }}
          />

          <View style={[s.row, { gap: 12, paddingHorizontal: 20, paddingVertical: 12 }]}>
            <Pressable
              onPress={askAvatar}
              disabled={isAvatarBusy}
              accessibilityRole="button"
              accessibilityLabel={t('auth.avatar.title')}
              style={{
                width: 44,
                height: 44,
                borderRadius: 22,
                backgroundColor: me?.color ?? C.ink,
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                opacity: isAvatarBusy ? 0.6 : 1,
              }}
            >
              {avatarUrl ? (
                <Image source={{ uri: avatarUrl }} style={{ width: 44, height: 44 }} />
              ) : (
                <Text style={{ color: C.onInk, fontSize: 18, fontWeight: '700' }}>{initial}</Text>
              )}
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text
                style={{ fontSize: 15, fontWeight: '700', color: C.ink, textAlign: 'right' }}
                numberOfLines={1}
              >
                {title}
              </Text>
              {/* The address stays, under the name: a nickname two people answer
                  to is not what you check when you want to know whose session
                  this is. Dropped when it IS the title, so it is not printed
                  twice. */}
              {!!email && email !== title && (
                <Text
                  style={{ fontSize: 12.5, color: C.dim, textAlign: 'right', marginTop: 2 }}
                  numberOfLines={1}
                >
                  {email}
                </Text>
              )}
              {!!garage && (
                <Text
                  style={{ fontSize: 12.5, color: C.dim, textAlign: 'right', marginTop: 2 }}
                  numberOfLines={1}
                >
                  {garage}
                </Text>
              )}
            </View>
          </View>

          <View style={{ height: 1, backgroundColor: C.line, marginVertical: 4 }} />

          <MenuRow
            icon={<CalendarIcon />}
            label={t('nav.schedule')}
            onPress={(): void => {
              onClose();
              router.push('/appointments');
            }}
          />

          <MenuRow
            icon={<HistoryIcon />}
            label={t('nav.history')}
            onPress={() => {
              onClose();
              router.push('/history');
            }}
          />

          <MenuRow
            icon={<ReceiptIcon />}
            label={t('nav.expenses')}
            onPress={() => {
              onClose();
              router.push('/expenses');
            }}
          />

          <View style={{ height: 1, backgroundColor: C.line, marginVertical: 4 }} />

          <Pressable
            onPress={doSignOut}
            style={({ pressed }) => ({
              flexDirection: 'row-reverse',
              alignItems: 'center',
              gap: 12,
              paddingHorizontal: 20,
              paddingVertical: 15,
              backgroundColor: pressed ? C.dangerPress : 'transparent',
            })}
            accessibilityRole="button"
          >
            <View style={{ width: 44, alignItems: 'center' }}>
              <PowerIcon />
            </View>
            <Text style={{ fontSize: 15, fontWeight: '600', color: C.danger, textAlign: 'right' }}>
              {t('auth.signOut')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

/** One screen in the menu: an icon and a name. */
function MenuRow({ icon, label, onPress }: { icon: React.ReactNode; label: string; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row-reverse',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: 20,
        paddingVertical: 15,
        backgroundColor: pressed ? C.tint : 'transparent',
      })}
      accessibilityRole="button"
    >
      <View style={{ width: 44, alignItems: 'center' }}>{icon}</View>
      <Text style={{ fontSize: 15, fontWeight: '600', color: C.ink, textAlign: 'right' }}>{label}</Text>
    </Pressable>
  );
}
