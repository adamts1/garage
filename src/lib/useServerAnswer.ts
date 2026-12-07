import { useEffect, useState } from 'react';
import { isConfigured } from './supabase';
import { useDebouncedValue } from './useDebouncedValue';

/** A query sent once typing pauses, its answer kept only if it is still the
 *  question: a slow reply to "ab" must not land after the one to "abc". */
export function useServerAnswer<T>(key: string, ask: (key: string) => Promise<T>, empty: T): T {
  const settled = useDebouncedValue(key);
  const [answer, setAnswer] = useState<{ key: string; value: T }>({ key: '', value: empty });
  useEffect(() => {
    if (!isConfigured || !settled) return;
    let alive = true;
    ask(settled).then((value) => { if (alive) setAnswer({ key: settled, value }); }).catch(() => {});
    return () => { alive = false; };
    // `ask` is a module-level function at every call site.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled]);
  return key && answer.key === key ? answer.value : empty;
}
