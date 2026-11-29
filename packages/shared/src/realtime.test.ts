/* What the realtime subscriptions ask the server for.

   The point of realtime.ts is that a garage hears only its own changes. A
   subscription that quietly lost its filter would still work, every screen
   would still update, and the cost would be back with nothing to notice it
   by. So this asserts what is subscribed, against a stub client. */

import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { setSupabaseClient } from './client';
import { subscribeToTable, subscribeToTickets, updateTicket } from './db';
import { subscribeToInvoices } from './invoices';
import type { Ticket } from './types';

type Sub = { event: string; table: string; filter?: string };

const stub = (opts: { uid?: string; garage?: string | null } = {}) => {
  const subs: Sub[] = [];
  const removed: unknown[] = [];
  const updates: string[] = [];
  const rpcs: string[] = [];
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: opts.uid === undefined ? { user: { id: 'u1' } } : { user: { id: opts.uid } } },
      }),
    },
    rpc: async (name: string) => {
      rpcs.push(name);
      if (name === 'current_garage_id') {
        return { data: opts.garage === undefined ? 'g1' : opts.garage, error: null };
      }
      return { data: null, error: null };
    },
    channel: () => {
      const ch: any = {
        on: (_kind: string, spec: Sub) => { subs.push(spec); return ch; },
        subscribe: () => ch,
      };
      return ch;
    },
    removeChannel: async (ch: unknown) => { removed.push(ch); },
    from: (table: string) => {
      const chain: any = {
        update: () => { updates.push(table); return chain; },
        eq: () => chain,
        then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(ok),
        select: () => chain,
        single: () => Promise.resolve({ data: { id: 't1' }, error: null }),
      };
      return chain;
    },
  };
  setSupabaseClient(client as unknown as SupabaseClient);
  return { subs, removed, updates, rpcs };
};

const settle = () => new Promise((r) => setTimeout(r, 0));

describe('realtime subscriptions', () => {
  it("filter every table on the board to the caller's garage", async () => {
    const { subs } = stub({ uid: 'board-user' });
    subscribeToTickets(() => {});
    await settle();
    expect(subs.length).toBeGreaterThan(0);
    for (const s of subs) expect(s.filter).toBe('garage_id=eq.g1');
  });

  /* A delete cannot be filtered, so listening to one is listening to every
     garage's. The board hears works and parts through their re-insert. */
  it('do not ask the board for deletes', async () => {
    const { subs } = stub({ uid: 'board-user-2' });
    subscribeToTickets(() => {});
    await settle();
    expect(subs.map((s) => s.event)).not.toContain('DELETE');
    expect(subs.map((s) => s.event)).not.toContain('*');
    expect(new Set(subs.map((s) => s.table))).toEqual(new Set(['tickets', 'works', 'work_items']));
  });

  it('narrow to one record when asked', async () => {
    const { subs } = stub({ uid: 'u-record' });
    subscribeToTable('customers', () => {}, 'id=eq.c9');
    await settle();
    expect(subs).toEqual([{ event: '*', schema: 'public', table: 'customers', filter: 'id=eq.c9' }]);
  });

  it("narrow a ticket screen's documents to that ticket", async () => {
    const { subs } = stub({ uid: 'u-docs' });
    subscribeToInvoices(() => {}, 'GAR-12');
    await settle();
    expect(subs[0].filter).toBe('ticket_key=eq.GAR-12');
  });

  it('ask for the garage once per user, not once per screen', async () => {
    const { rpcs } = stub({ uid: 'u-once' });
    subscribeToTable('items', () => {});
    subscribeToTable('vehicles', () => {});
    await settle();
    subscribeToTable('customers', () => {});
    await settle();
    expect(rpcs.filter((n) => n === 'current_garage_id')).toHaveLength(1);
  });

  /* Failing to learn the garage must not leave a screen that never updates. */
  it('fall back to an unfiltered subscription when there is no garage', async () => {
    const { subs } = stub({ uid: 'u-none', garage: null });
    subscribeToTable('items', () => {});
    await settle();
    expect(subs[0].filter).toBeUndefined();
  });

  it('subscribe to nothing when closed before the garage arrives', async () => {
    const { subs } = stub({ uid: 'u-closed' });
    const off = subscribeToTable('items', () => {});
    off();
    await settle();
    expect(subs).toEqual([]);
  });
});

describe('emptying a ticket of works', () => {
  const ticket = { k: 'GAR-12', st: 'open', works: [] } as unknown as Ticket;

  /* Nothing is re-inserted, so without a second touch of the ticket the
     boards, which ignore deletes, would never hear of it. */
  it('touches the ticket after the works are gone', async () => {
    const { updates, rpcs } = stub();
    await updateTicket(ticket, true);
    expect(rpcs).toContain('save_ticket_works');
    expect(updates.filter((t) => t === 'tickets')).toHaveLength(2);
  });

  it('does not touch it twice when works remain', async () => {
    const { updates } = stub();
    await updateTicket({ ...ticket, works: [{ uid: 'w1', name: 'x', labor: 0, items: [] }] } as unknown as Ticket, true);
    expect(updates.filter((t) => t === 'tickets')).toHaveLength(1);
  });
});
