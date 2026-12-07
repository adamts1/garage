/* Car history: find a car by its plate.
   The search runs in the database (search_cars), so a car that has no open
   ticket is also found. A tap opens the history of that car. */

import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { searchCars, type CarWithOwners } from '@garage/shared';
import { C, rtl, s } from '../../lib/theme';

/**
 * One or two characters match too many cars to be useful.
 * Thus the search starts at the third character.
 */
const MIN_QUERY_LENGTH = 3;
const SEARCH_DELAY_MS = 300;
const RESULT_PAGE_SIZE = 30;

enum SearchState {
  Idle = 'idle',
  Searching = 'searching',
  Done = 'done',
  Failed = 'failed',
}

export default function HistorySearchRoute() {
  const { t } = useTranslation();
  const router = useRouter();
  const [query, setQuery] = useState<string>('');
  const [cars, setCars] = useState<CarWithOwners[]>([]);
  const [searchState, setSearchState] = useState<SearchState>(SearchState.Idle);

  useEffect(() => {
    const wanted: string = query.trim();

    if (wanted.length < MIN_QUERY_LENGTH) {
      setCars([]);
      setSearchState(SearchState.Idle);
      return undefined;
    }

    /**
     * Each key press changes the query.
     * Thus the search waits a short time, and an old answer never replaces a new one.
     */
    let isCurrent = true;
    setSearchState(SearchState.Searching);

    const timer = setTimeout(() => {
      searchCars({ query: wanted, page: 1, pageSize: RESULT_PAGE_SIZE })
        .then((page) => {
          if (isCurrent) {
            setCars(page.rows);
            setSearchState(SearchState.Done);
          }
        })
        .catch(() => {
          if (isCurrent) {
            setSearchState(SearchState.Failed);
          }
        });
    }, SEARCH_DELAY_MS);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [query]);

  return (
    <View style={s.screen}>
      <View style={{ padding: 12, backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.line }}>
        <TextInput
          style={s.input}
          value={query}
          onChangeText={setQuery}
          placeholder={t('history.searchPlaceholder')}
          placeholderTextColor={C.dim}
          autoFocus
          autoCorrect={false}
          autoCapitalize="characters"
          accessibilityLabel={t('history.searchPlaceholder')}
        />
      </View>

      <FlatList
        data={cars}
        keyExtractor={(car) => car.id}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 12, gap: 10 }}
        ListEmptyComponent={<SearchMessage state={searchState} />}
        renderItem={({ item }) => (
          <CarCard car={item} onPress={() => router.push(`/history/${item.id}`)} />
        )}
      />
    </View>
  );
}

function SearchMessage({ state }: { state: SearchState }) {
  const { t } = useTranslation();

  if (state === SearchState.Searching) {
    return <ActivityIndicator color={C.ink} style={{ marginTop: 40 }} />;
  }

  const messageKeys: Record<SearchState, string> = {
    [SearchState.Idle]: 'history.searchHint',
    [SearchState.Searching]: 'history.searchHint',
    [SearchState.Done]: 'history.noMatch',
    [SearchState.Failed]: 'history.searchFailed',
  };

  return <Text style={[s.dim, { textAlign: 'center', marginTop: 40 }]}>{t(messageKeys[state])}</Text>;
}

function CarCard({ car, onPress }: { car: CarWithOwners; onPress: () => void }) {
  const { t } = useTranslation();
  const make: string = [car.manufacturer, car.model, car.year].filter(Boolean).join(' ');
  const owners: string = car.owners.map((owner) => owner.name).join(', ');

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => [s.card, s.rowBetween, { opacity: pressed ? 0.7 : 1 }]}
    >
      <View style={{ alignItems: 'flex-end', gap: 6, flex: 1 }}>
        <View style={{ backgroundColor: C.sand, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 8 }}>
          <Text style={{ fontSize: 20, fontWeight: '800', color: C.ink, letterSpacing: 1 }}>{car.plate}</Text>
        </View>
        <Text style={[rtl, { fontSize: 15, fontWeight: '600', color: C.slate }]}>
          {make || t('history.unnamedCar')}
        </Text>
        {!!owners && <Text style={s.dim} numberOfLines={1}>{owners}</Text>}
      </View>
      <Text style={{ fontSize: 26, color: C.mist }}>‹</Text>
    </Pressable>
  );
}
