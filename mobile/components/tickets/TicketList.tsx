/* The ticket list — search box, status chips, and the cards.

   Extracted from the index screen so both layouts can use it: on a phone it
   fills the screen and selecting a card pushes the editor; on a tablet it is the
   left pane and selecting a card just updates which ticket the right pane shows
   (highlighted via selectedKey). The "+ new ticket" button lives here so it is
   present in both. */

import { useMemo, useState } from 'react';
import { FlatList, Linking, Pressable, RefreshControl, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  COLUMNS, garageModules, isArchived, isCancelled, matchesKind, showsTicketKind, ticketNumber,
  type Status, type Ticket, type TicketKind,
} from '@garage/shared';
import { useTicketsStore } from '../../lib/TicketsProvider';
import { C, rtl, s } from '../../lib/theme';
import { TodayStrip } from '../appointments/TodayStrip';
import { Chip, ChipRow } from '../ui';
import { KindBadge, KindFilter } from './kind';

/** 'archive' and 'hidden' are views, not statuses — the board's chips only cover
 *  live work. */
type Filter = Status | 'all' | 'archive' | 'hidden';

export default function TicketList({
  onSelect,
  onNew,
  selectedKey,
}: {
  onSelect: (key: string) => void;
  onNew: () => void;
  /** Highlights the open ticket in the tablet two-pane; undefined on phone. */
  selectedKey?: string | null;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { tickets, error, refetch } = useTicketsStore();

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<Filter>('all');
  /** The kind that the list shows. Null shows every kind. */
  const [kind, setKind] = useState<TicketKind | null>(null);
  /**
   * A business with one module sees the list as before, with no badge and no filter.
   * A business that turned a module off keeps them while tickets of that kind exist.
   */
  const showKind = useMemo((): boolean => showsTicketKind(garageModules(), tickets), [tickets]);
  const [refreshing, setRefreshing] = useState(false);

  /* Paid tickets that have aged past the cutoff leave the list, the way they
     leave the web board — same isArchived, so the two products agree on what is
     still open work. Derived on every render, not stored: a ticket archives
     itself as it ages and comes straight back if it is moved out of 'שולם'. The
     archive is not lost, only behind its own chip. */
  /* Taken off the web board by hand (boardHidden) — the same tickets leave the
     list here, and wait behind their own chip, which is also where they are
     found to be put back. An archived ticket stays in the archive whether or
     not it was hidden: that is the older and more final of the two. */
  const { active, archived, hidden } = useMemo(() => {
    const now = new Date();
    const open = tickets.filter((x) => !isArchived(x, now));
    return {
      active: open.filter((x) => !x.boardHidden),
      archived: tickets.filter((x) => isArchived(x, now)),
      hidden: open.filter((x) => x.boardHidden),
    };
  }, [tickets]);

  const pool = status === 'archive' ? archived : status === 'hidden' ? hidden : active;

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return pool.filter((x) => {
      if (status !== 'all' && status !== 'archive' && status !== 'hidden' && x.st !== status) return false;
      if (!matchesKind(x.kind, kind)) return false;
      if (!q) return true;
      return [x.k, x.title, x.plate, x.car, x.customer].some((f) =>
        (f ?? '').toLowerCase().includes(q),
      );
    });
  }, [kind, pool, query, status]);

  const onRefresh = async () => {
    setRefreshing(true);
    await refetch().catch(() => {});
    setRefreshing(false);
  };

  const emptyMessage =
    status === 'archive'
      ? t('tickets.archiveEmpty')
      : status === 'hidden'
        ? t('tickets.hiddenEmpty')
      : tickets.length
        ? t('tickets.noMatch')
        : t('tickets.empty');

  return (
    <View style={s.screen}>
      <View
        style={{
          padding: 12,
          gap: 10,
          backgroundColor: C.card,
          borderBottomWidth: 1,
          borderBottomColor: C.line,
        }}
      >
        <View style={[s.row, { gap: 10 }]}>
          <TextInput
            style={[s.input, { flex: 1 }]}
            value={query}
            onChangeText={setQuery}
            placeholder={t('tickets.searchPlaceholder')}
            placeholderTextColor={C.dim}
          />
          <Pressable
            onPress={onNew}
            hitSlop={6}
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              backgroundColor: C.ink,
              alignItems: 'center',
              justifyContent: 'center',
            }}
            accessibilityRole="button"
            accessibilityLabel={t('tickets.new')}
          >
            <Text style={{ color: C.onInk, fontSize: 26, fontWeight: '700', marginTop: -2 }}>+</Text>
          </Pressable>
        </View>

        <ChipRow>
          <Chip
            label={t('tickets.chip', { title: t('tickets.all'), n: active.length })}
            active={status === 'all'}
            onPress={() => setStatus('all')}
          />
          {COLUMNS.map((col) => (
            <Chip
              key={col.id}
              label={t('tickets.chip', {
                title: col.title,
                n: active.filter((x) => x.st === col.id).length,
              })}
              dot={col.dot}
              active={status === col.id}
              onPress={() => setStatus(col.id)}
            />
          ))}
          <Chip
            label={t('tickets.chip', { title: t('tickets.archive'), n: archived.length })}
            dot={C.mist}
            active={status === 'archive'}
            onPress={() => setStatus('archive')}
          />
          <Chip
            label={t('tickets.chip', { title: t('tickets.hidden'), n: hidden.length })}
            dot={C.mist}
            active={status === 'hidden'}
            onPress={() => setStatus('hidden')}
          />
        </ChipRow>

        {showKind ? <KindFilter value={kind} onChange={setKind} /> : null}

        <TodayStrip />
      </View>

      {status === 'archive' ? (
        <Text style={[s.dim, { textAlign: 'center', paddingTop: 10, paddingHorizontal: 12 }]}>
          {t('tickets.archiveHint')}
        </Text>
      ) : status === 'hidden' ? (
        <Text style={[s.dim, { textAlign: 'center', paddingTop: 10, paddingHorizontal: 12 }]}>
          {t('tickets.hiddenHint')}
        </Text>
      ) : null}

      {error ? (
        <View style={{ backgroundColor: C.dangerBg, padding: 10 }}>
          <Text style={[rtl, { color: C.danger, fontSize: 13 }]}>
            {t('tickets.error', { message: error })}
          </Text>
        </View>
      ) : null}

      <FlatList
        data={visible}
        keyExtractor={(x) => x.k}
        contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: insets.bottom + 24 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={C.ink} />
        }
        ListEmptyComponent={
          <Text style={[s.dim, { textAlign: 'center', marginTop: 40 }]}>{emptyMessage}</Text>
        }
        renderItem={({ item }) => (
          <TicketCard
            ticket={item}
            showKind={showKind}
            selected={item.k === selectedKey}
            onPress={() => onSelect(item.k)}
          />
        )}
      />
    </View>
  );
}

/** One ticket in the list: the plate, big, what the car is, and whose it is. */
function TicketCard({
  ticket,
  onPress,
  selected,
  showKind,
}: {
  ticket: Ticket;
  onPress: () => void;
  selected?: boolean;
  /** True in a business that has tickets of the two kinds. */
  showKind: boolean;
}) {
  const { t } = useTranslation();

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [
        s.card,
        s.rowBetween,
        {
          opacity: pressed ? 0.7 : 1,
          paddingVertical: 18,
          borderColor: selected ? C.ink : C.line,
          borderWidth: selected ? 2 : 1,
          backgroundColor: selected ? C.tint : C.card,
        },
      ]}
    >
      <View style={{ alignItems: 'flex-end', gap: 8 }}>
        {/**
          * The ticket number is next to the plate. People ask for a car by
          * its ticket number, and the web board shows the same number.
          */}
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: C.mist }}>
            #{ticketNumber(ticket.k)}
          </Text>
          {/* the vehicle number, shown like a license plate */}
          <View
            style={{
              backgroundColor: C.sand,
              paddingHorizontal: 14,
              paddingVertical: 7,
              borderRadius: 8,
            }}
          >
            <Text style={{ fontSize: 24, fontWeight: '800', color: C.ink, letterSpacing: 1 }}>
              {ticket.plate || t('common.none')}
            </Text>
          </View>
        </View>
        <Text style={[rtl, { fontSize: 17, fontWeight: '600', color: C.slate }]}>
          {ticket.car || t('tickets.unnamedCar')}
        </Text>
        {!!ticket.customer && (
          <Text style={[rtl, { fontSize: 15, fontWeight: '600', color: C.slate }]}>
            {ticket.customer}
          </Text>
        )}
        {/* Dials straight from the list — the call to say the car is ready is
            the reason most people open a ticket at all. Its own Pressable, so
            the tap rings the customer instead of opening the ticket. */}
        {!!ticket.phone && (
          <Pressable
            onPress={() => void Linking.openURL(`tel:${ticket.phone}`)}
            accessibilityRole="link"
            accessibilityLabel={t('tickets.callCustomer', { phone: ticket.phone })}
            hitSlop={8}
          >
            {({ pressed }) => (
              <Text
                style={{
                  fontSize: 16, fontWeight: '700', color: C.ink,
                  textDecorationLine: 'underline', opacity: pressed ? 0.6 : 1,
                }}
              >
                {ticket.phone}
              </Text>
            )}
          </Pressable>
        )}
        {showKind && ticket.kind !== undefined ? <KindBadge kind={ticket.kind} /> : null}
        {isCancelled(ticket) && (
          <Text style={{ fontSize: 14, fontWeight: '700', color: C.danger }}>{t('ticket.cancelled.tag')}</Text>
        )}
      </View>

      <Text style={{ fontSize: 28, color: C.mist }}>‹</Text>
    </Pressable>
  );
}
