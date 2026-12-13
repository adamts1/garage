/* The photos tab: two ways to add one, a grid of what is there, and a
   full-screen viewer. All the work happens in useTicketPhotos — this decides
   only what it looks like. */

/**
 * A body-shop ticket keeps its photos in two groups: the damage and the repair.
 * The tab shows one group at a time, and the camera adds to the group that is open.
 * A mechanics ticket has one group and shows the tab as before the groups existed.
 */

import { useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { PHOTO_STAGES, PhotoStage, photosInGroup, type TicketKind, type TicketPhoto } from '@garage/shared';
import { C, s } from '../../../lib/theme';
import { Button, Chip, SectionHead } from '../../ui';
import { PhotoSource, type TicketPhotos, type WaitingPhoto } from '../useTicketPhotos';

/** Three to a row, with the gap taken out of the width. */
const TILE_WIDTH = '31.9%';

/**
 * The text key of each group.
 * The keys are written in full, so the translation key test finds them.
 */
const STAGE_LABEL_KEYS: Record<PhotoStage, string> = {
  [PhotoStage.Damage]: 'ticket.photos.stage.damage',
  [PhotoStage.Repair]: 'ticket.photos.stage.repair',
};

export function PhotosTab({ photos: store, kind }: { photos: TicketPhotos; kind?: TicketKind }) {
  const { t } = useTranslation();
  const { waiting, loading, uploading, hasStages, limit, remainingIn, add, confirmRemove } = store;
  const [viewing, setViewing] = useState<TicketPhoto | null>(null);
  /** The group that is open. A ticket with one group keeps the damage stage, which is the default of a photo. */
  const [stage, setStage] = useState<PhotoStage>(PhotoStage.Damage);

  /** The photos of the open group. A ticket with one group shows all its photos. */
  const photos: TicketPhoto[] = photosInGroup(store.photos, kind, stage);
  const pending: WaitingPhoto[] = hasStages
    ? waiting.filter((photo: WaitingPhoto): boolean => photo.stage === stage)
    : waiting;

  const full = remainingIn(stage) === 0;

  return (
    <>
      <SectionHead title={t('ticket.tabs.photos')} count={store.photos.length} />

      {hasStages ? (
        <View style={{ flexDirection: 'row-reverse', gap: 8 }}>
          {PHOTO_STAGES.map((group: PhotoStage) => (
            <Chip
              key={group}
              label={t('ticket.photos.stageChip', {
                title: t(STAGE_LABEL_KEYS[group]),
                count: photosInGroup(store.photos, kind, group).length,
                limit,
              })}
              active={stage === group}
              onPress={(): void => setStage(group)}
            />
          ))}
        </View>
      ) : null}

      {/* Disabled rather than hidden. A button that vanishes leaves the mechanic
          wondering where the camera went; one that is greyed out with the rule
          written under it answers that before it is asked. */}
      {/**
        * The buttons stay free while photos upload. The worker takes the next
        * photo, and it joins the queue. Only a full group disables them.
        */}
      <View style={[s.row, { gap: 10 }]}>
        <Button
          label={t('ticket.photos.camera')}
          onPress={() => void add(PhotoSource.Camera, stage)}
          variant="outline"
          disabled={full}
          style={{ flex: 1 }}
        />
        <Button
          label={t('ticket.photos.library')}
          onPress={() => void add(PhotoSource.Library, stage)}
          variant="outline"
          disabled={full}
          style={{ flex: 1 }}
        />
      </View>

      <Text style={[s.dim, { textAlign: 'center' }]}>
        {hasStages
          ? t('ticket.photos.stageLimitHint', { count: limit })
          : t('ticket.photos.limitHint', { count: limit })}
      </Text>

      {uploading && (
        <View style={[s.row, { justifyContent: 'center', gap: 8, paddingVertical: 4 }]}>
          <Text style={s.dim}>{t('ticket.photos.uploading')}</Text>
          <ActivityIndicator color={C.ink} />
        </View>
      )}

      {loading ? (
        <ActivityIndicator color={C.ink} style={{ marginTop: 20 }} />
      ) : photos.length === 0 && pending.length === 0 ? (
        <View style={[s.card, { alignItems: 'center', paddingVertical: 28 }]}>
          <Text style={s.dim}>{hasStages ? t('ticket.photos.emptyStage') : t('ticket.photos.empty')}</Text>
        </View>
      ) : (
        <>
          <View style={{ flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8 }}>
            {photos.map((p) => (
              <Pressable
                key={p.id}
                onPress={() => setViewing(p)}
                onLongPress={() => confirmRemove(p)} // long-press to delete, as everywhere else on the card
                style={{ width: TILE_WIDTH, aspectRatio: 1 }}
                accessibilityRole="imagebutton"
              >
                <Image
                  source={{ uri: p.url }}
                  style={{ width: '100%', height: '100%', borderRadius: 10, backgroundColor: C.line }}
                />
              </Pressable>
            ))}

            {/* Still going up: the file straight off the camera, dimmed, with a
                spinner over it. It is the same picture the mechanic just took,
                so the tile is right even before the server has it. */}
            {pending.map(({ uri }: WaitingPhoto) => (
              <View key={uri} style={{ width: TILE_WIDTH, aspectRatio: 1 }}>
                <Image
                  source={{ uri }}
                  style={{
                    width: '100%', height: '100%', borderRadius: 10,
                    backgroundColor: C.line, opacity: 0.45,
                  }}
                />
                <View
                  style={{
                    position: 'absolute',
                    top: 0, right: 0, bottom: 0, left: 0,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <ActivityIndicator color={C.ink} />
                </View>
              </View>
            ))}
          </View>
          <Text style={[s.dim, { textAlign: 'center' }]}>{t('ticket.photos.deleteHint')}</Text>
        </>
      )}

      <PhotoViewer
        photo={viewing}
        onClose={() => setViewing(null)}
        onDelete={(p) => confirmRemove(p, () => setViewing(null))}
      />
    </>
  );
}

function PhotoViewer({
  photo,
  onClose,
  onDelete,
}: {
  photo: TicketPhoto | null;
  onClose: () => void;
  onDelete: (photo: TicketPhoto) => void;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();

  return (
    <Modal visible={Boolean(photo)} transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: '#000' }}>
        <Pressable style={{ flex: 1 }} onPress={onClose}>
          {photo && <Image source={{ uri: photo.url }} style={{ flex: 1 }} resizeMode="contain" />}
        </Pressable>
        <View
          style={[
            s.rowBetween,
            { paddingHorizontal: 18, paddingTop: 12, paddingBottom: insets.bottom + 12 },
          ]}
        >
          <Pressable onPress={onClose} hitSlop={12} accessibilityRole="button">
            <Text style={{ color: C.onInk, fontSize: 15, fontWeight: '700' }}>
              {t('common.close')}
            </Text>
          </Pressable>
          <Text style={{ color: C.onOverlay, fontSize: 12 }}>{photo?.createdAt}</Text>
          <Pressable
            onPress={() => photo && onDelete(photo)}
            hitSlop={12}
            accessibilityRole="button"
          >
            <Text style={{ color: C.danger, fontSize: 15, fontWeight: '700' }}>
              {t('common.delete')}
            </Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}
