/* Postgres-changes subscriptions, scoped to the caller's garage.

   A subscription with no filter is a subscription to the whole table, every
   garage's rows. RLS still keeps other garages' rows off the wire, but only
   after the Realtime server has checked each change against each subscriber,
   so the work grew with garages × open screens. A `garage_id=eq.<id>` filter
   lets the server drop another garage's change before any of that.

   DELETE is the exception, and it is Supabase's, not ours: a delete carries
   only the old row's primary key, so a filter cannot be evaluated against it
   and RLS cannot be either. A subscriber to DELETE gets every garage's deletes
   (the key only, no data). Where a screen does not need deletes, leave them
   out of `events` and they are not sent at all. See subscribeToTickets. */

import type { RealtimeChannel } from '@supabase/supabase-js';
import { getClient } from './client';

export type ChangeEvent = 'INSERT' | 'UPDATE' | 'DELETE';

export interface Watch {
  table: string;
  /** Defaults to every event. */
  events?: readonly ChangeEvent[];
  /** A Realtime filter such as `ticket_key=eq.GAR-12`. Defaults to the caller's garage. */
  filter?: string;
}

/* The caller's garage, once per signed-in user.

   Keyed by user id, so a sign-out followed by someone else's sign-in asks
   again instead of reusing the last answer. Unlike the photo-upload path in
   db.ts, a stale value here could not widen anything: the filter only narrows
   what RLS already allows, so the worst a wrong one does is hide events. */
const garageByUser = new Map<string, Promise<string | null>>();

const callerGarageId = async (): Promise<string | null> => {
  const { data } = await getClient().auth.getSession();
  const uid = data.session?.user.id;
  if (!uid) return null;
  let p = garageByUser.get(uid);
  if (!p) {
    p = Promise.resolve(getClient().rpc('current_garage_id')).then(({ data: g, error }) => {
      if (error || !g) { garageByUser.delete(uid); return null; }
      return g as string;
    });
    garageByUser.set(uid, p);
  }
  return p;
};

/* Each subscriber gets its own channel name. Supabase reuses a channel by its
   topic, and adding `.on(...)` to an already-subscribed channel throws, so two
   components watching the same table must not share a channel name. */
let channelSeq = 0;

/** Calls `onChange` on any change matching `watches`. Returns the unsubscribe. */
export const watchChanges = (name: string, watches: readonly Watch[], onChange: () => void) => {
  let channel: RealtimeChannel | null = null;
  let closed = false;

  void callerGarageId()
    .catch(() => null)
    .then((garageId) => {
      if (closed) return;
      let ch = getClient().channel(`garage-${name}-${++channelSeq}`);
      for (const w of watches) {
        /* No garage (the lookup failed): subscribe unfiltered, as before this
           existed, rather than show a screen that never updates. */
        const filter = w.filter ?? (garageId ? `garage_id=eq.${garageId}` : undefined);
        for (const event of w.events ?? ['*' as const]) {
          ch = ch.on(
            'postgres_changes' as any,
            { event, schema: 'public', table: w.table, ...(filter ? { filter } : {}) } as any,
            onChange,
          );
        }
      }
      channel = ch.subscribe();
    });

  return () => {
    closed = true;
    if (channel) void getClient().removeChannel(channel);
  };
};
