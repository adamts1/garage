/* The history of one car: its details, its owners and every visit.
   The print button prints the same document as the web (carHistoryHtml). */

import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  carHistoryHtml, getCar, isCancelled, listCarLegacyHistory, money,
  type Car, type CarOwner, type Ticket,
} from '@garage/shared';
import { Button } from '../../components/ui';
import { carVisits } from '../../components/history/carHistory';
import { printHtml } from '../../lib/print';
import { C, rtl, s } from '../../lib/theme';
import { useTicketsStore } from '../../lib/TicketsProvider';

interface LoadedCar {
  car: Car;
  owners: CarOwner[];
}

export default function CarHistoryRoute() {
  const { t } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { tickets } = useTicketsStore();

  /** Undefined while the car loads. Null when no car has this id. */
  const [loadedCar, setLoadedCar] = useState<LoadedCar | null | undefined>(undefined);
  const [legacyTickets, setLegacyTickets] = useState<Ticket[]>([]);
  const [isPrinting, setIsPrinting] = useState<boolean>(false);

  useEffect(() => {
    let isCurrent = true;

    getCar(id)
      .then((found) => {
        if (isCurrent) {
          setLoadedCar(found);
        }
      })
      .catch(() => {
        if (isCurrent) {
          setLoadedCar(null);
        }
      });

    /**
     * The cards of the previous system are not in the tickets store.
     * Thus this screen reads them by itself. If the read fails, the list shows only the garage tickets.
     */
    listCarLegacyHistory(id)
      .then((rows) => {
        if (isCurrent) {
          setLegacyTickets(rows);
        }
      })
      .catch(() => {});

    return () => {
      isCurrent = false;
    };
  }, [id]);

  const visits: Ticket[] = useMemo(() => carVisits(tickets, legacyTickets, id), [tickets, legacyTickets, id]);

  if (loadedCar === undefined) {
    return (
      <View style={[s.screen, s.centred]}>
        <ActivityIndicator color={C.ink} />
      </View>
    );
  }

  if (loadedCar === null) {
    return (
      <View style={[s.screen, s.centred]}>
        <Text style={s.h2}>{t('history.notFound')}</Text>
      </View>
    );
  }

  const { car, owners } = loadedCar;
  const make: string = [car.manufacturer, car.model].filter(Boolean).join(' ');

  const printHistory = async (): Promise<void> => {
    setIsPrinting(true);

    try {
      await printHtml(carHistoryHtml(car, owners, visits));
    } catch {
      Alert.alert(t('common.error'), t('history.printFailed'));
    } finally {
      setIsPrinting(false);
    }
  };

  /**
   * A card of the previous system is not in the tickets store, and the editor reads only the store.
   * Thus only a garage ticket opens.
   */
  const openVisit = (visit: Ticket): void => {
    if (!visit.legacy) {
      router.push(`/ticket/${visit.k}`);
    }
  };

  return (
    <View style={s.screen}>
      <Stack.Screen options={{ title: car.plate }} />

      <FlatList
        data={visits}
        keyExtractor={(visit) => visit.k}
        contentContainerStyle={{ padding: 12, gap: 10, paddingBottom: insets.bottom + 96 }}
        ListHeaderComponent={(
          <View style={{ gap: 10, marginBottom: 4 }}>
            <View style={[s.card, { gap: 8 }]}>
              <Fact label={t('history.fields.make')} value={make} />
              <Fact label={t('history.fields.year')} value={car.year} />
              <Fact label={t('history.fields.km')} value={car.km} />
              <Fact label={t('history.fields.vehicleCode')} value={car.vehicle_code} />
              <Fact
                label={t('history.fields.owners')}
                value={owners.map((owner) => owner.name).join(', ')}
              />
            </View>
            <Text style={[s.h2, { marginTop: 6 }]}>{t('history.visits', { count: visits.length })}</Text>
          </View>
        )}
        ListEmptyComponent={<Text style={[s.dim, { textAlign: 'center', marginTop: 24 }]}>{t('history.noVisits')}</Text>}
        renderItem={({ item }) => <VisitCard visit={item} onPress={() => openVisit(item)} />}
      />

      <View
        style={{
          position: 'absolute',
          bottom: 0,
          left: 0,
          right: 0,
          padding: 12,
          paddingBottom: insets.bottom + 10,
          backgroundColor: C.card,
          borderTopWidth: 1,
          borderTopColor: C.line,
        }}
      >
        <Button label={t('history.print')} onPress={() => void printHistory()} busy={isPrinting} />
      </View>
    </View>
  );
}

function Fact({ label, value }: { label: string; value: string | null | undefined }) {
  const { t } = useTranslation();

  return (
    <View style={s.rowBetween}>
      <Text style={s.dim}>{label}</Text>
      <Text style={[s.body, { fontWeight: '600', flexShrink: 1, marginStart: 12 }]}>{value || t('common.none')}</Text>
    </View>
  );
}

function VisitCard({ visit, onPress }: { visit: Ticket; onPress: () => void }) {
  const { t } = useTranslation();
  const isLegacy: boolean = Boolean(visit.legacy);
  const workNames: string = (visit.works ?? []).map((work) => work.name).filter(Boolean).join(' · ');
  const meta: string = [visit.k, visit.customer, visit.km ? t('history.kmValue', { km: visit.km }) : null]
    .filter(Boolean)
    .join(' · ');

  return (
    <Pressable
      onPress={onPress}
      disabled={isLegacy}
      accessibilityRole="button"
      style={({ pressed }) => [s.card, { gap: 5, opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={s.rowBetween}>
        <Text style={s.h2}>{visit.createdAt || t('common.none')}</Text>
        <Text style={{ fontSize: 15, fontWeight: '800', color: C.ink }}>
          {visit.amount ? money(visit.amount) : t('common.none')}
        </Text>
      </View>
      <Text style={s.dim} numberOfLines={1}>{meta}</Text>
      <Text style={[rtl, { fontSize: 14, color: C.slate }]} numberOfLines={2}>
        {workNames || visit.title || t('common.none')}
      </Text>
      <VisitTag visit={visit} />
    </Pressable>
  );
}

function VisitTag({ visit }: { visit: Ticket }) {
  const { t } = useTranslation();

  if (visit.legacy) {
    return <Text style={[s.dim, { fontWeight: '700' }]}>{t('history.legacyTag')}</Text>;
  }

  if (isCancelled(visit)) {
    const reason: string = visit.cancelReason ? ` · ${visit.cancelReason}` : '';
    return <Text style={{ ...rtl, fontSize: 13, fontWeight: '700', color: C.danger }}>{t('ticket.cancelled.tag')}{reason}</Text>;
  }

  return null;
}
