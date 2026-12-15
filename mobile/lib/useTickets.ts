/* Tickets, backed by Supabase, with optimistic writes.

   saveTicket paints the change immediately, then pushes it. Realtime brings in
   edits made anywhere else (the web board, another phone) - but never while one
   of our own writes is still in flight, or it would flicker back to the old row. */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isConfigured } from './supabase';
import { cancelTicket as cancelTicketInDatabase, createTicket, listTickets, subscribeToTickets, updateTicket } from '@garage/shared';
import type { Ticket } from '@garage/shared';

/**
 * Supabase gives a plain object with a message, not an Error.
 * Thus this function reads the message from both forms.
 */
function messageOf(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }

  return String(error);
}

/** The result of a save. A failed save gives the reason from the database. */
export type SaveResult = { isSaved: true } | { isSaved: false; message: string };

export function useTickets() {
  const [tickets, setTickets] = useState<Ticket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const writing = useRef(0);   // >0 while our own writes are in flight
  const pending = useRef(false); // a realtime change arrived mid-write, deferred not dropped

  const refetch = useCallback(async () => {
    const rows = await listTickets();
    setTickets(rows);
  }, []);

  // One resync point after a write settles: pull a concurrent change that
  // arrived mid-write (or an error that made our optimistic state a lie).
  const settleWrite = useCallback(async () => {
    writing.current--;
    if (writing.current === 0 && pending.current) {
      pending.current = false;
      await refetch().catch(() => {});
    }
  }, [refetch]);

  useEffect(() => {
    if (!isConfigured) { setLoading(false); return; }   // the list screen shows setup instructions

    let alive = true;

    refetch()
      .catch((e) => alive && setError(e.message ?? String(e)))
      .finally(() => alive && setLoading(false));

    const unsubscribe = subscribeToTickets(() => {
      // Defer, don't drop: a change arriving mid-write must still be applied once
      // our own write settles, or this phone diverges from the board.
      if (writing.current > 0) { pending.current = true; return; }
      void refetch().catch(() => {});
    });

    return () => { alive = false; unsubscribe(); };
  }, [refetch]);

  /**
   * Optimistically save one ticket. `worksChanged` skips rewriting works/parts when only fields moved.
   * The editor must know when the save fails. Otherwise it drops the edits as if they were saved.
   * Thus the function gives the result, and it does not throw.
   */
  const saveTicket = useCallback(async (next: Ticket, worksChanged: boolean): Promise<SaveResult> => {
    setError(null);
    setTickets((prev) => prev.map((t) => (t.k === next.k ? next : t)));   // paint first

    writing.current++;
    try {
      await updateTicket(next, worksChanged);                            // save second
      return { isSaved: true };
    } catch (error: unknown) {
      const message: string = messageOf(error);
      setError(message);
      pending.current = true;   // resync in settleWrite once our writes are done
      return { isSaved: false, message };
    } finally {
      await settleWrite();
    }
  }, [settleWrite]);

  /* Create a ticket. Unlike saveTicket, the row is NOT painted first: the server
     assigns the real GAR-/W- numbers (createTicket returns them), and a made-up
     key painted in the meantime would either collide or flash and get replaced.
     So we write, then resync to pull the row back with its true key. Returns the
     assigned key so the caller can open the fresh ticket. */
  const addTicket = useCallback(async (draft: Ticket): Promise<string> => {
    setError(null);
    writing.current++;
    try {
      const { key } = await createTicket(draft);
      await refetch().catch(() => {});   // bring the server row (real key, job, works) into the list
      return key;
    } catch (e: any) {
      setError(e.message ?? String(e));
      throw e;
    } finally {
      await settleWrite();
    }
  }, [refetch, settleWrite]);

  /**
   * A work order is never deleted. The database refuses a delete.
   * Thus the phone cancels a ticket, as the web does.
   *
   * The write is not optimistic, because the database can refuse it.
   * For example, a ticket with an issued invoice cannot be cancelled.
   * The function throws the refusal, and the caller shows the reason.
   */
  const cancelTicket = useCallback(async (key: string, reason: string): Promise<void> => {
    writing.current++;

    try {
      const frozenTicket: Ticket = await cancelTicketInDatabase(key, reason);
      setTickets((previous) => previous.map((ticket) => (ticket.k === key ? frozenTicket : ticket)));
    } finally {
      await settleWrite();
    }
  }, [settleWrite]);

  /**
   * Puts a paid ticket back on the board for the rest of the day.
   * The database stamps the time with its own clock.
   * Thus we read the list again after the write, and do not paint a local time.
   * The function throws when the database refuses the write.
   */
  const restoreFromArchive = useCallback(async (ticket: Ticket): Promise<void> => {
    writing.current++;

    try {
      await updateTicket({ ...ticket, restoredAt: new Date().toISOString(), boardHidden: false }, false);
      await refetch();
    } finally {
      await settleWrite();
    }
  }, [refetch, settleWrite]);

  return { tickets, loading, error, refetch, saveTicket, addTicket, cancelTicket, restoreFromArchive };
}
