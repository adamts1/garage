/* The tablet shows one ticket pane beside the list. A tap on another card
   replaces the pane, and the pane loses what the person did not save.
   Thus the pane gives the tablet a guard, and the tablet asks it before each switch. */

import { useEffect, useRef } from 'react';
import type { MutableRefObject } from 'react';

/**
 * The pane asks the person what to do with edits that are not saved.
 * The pane calls `proceed` when the switch can go on.
 */
export type LeaveGuard = (proceed: () => void) => void;

/** The pane puts its guard in when it opens, and null when it closes. */
export type RegisterLeaveGuard = (guard: LeaveGuard | null) => void;

/**
 * Registers the guard of a pane for as long as the pane is open.
 * The pane writes its current guard into the returned reference on each render.
 * The guard reads the newest edits, because the tablet always calls through the reference.
 * Null in the reference means that nothing can be lost, and the switch goes on at once.
 */
export function useLeaveGuard(register: RegisterLeaveGuard | undefined): MutableRefObject<LeaveGuard | null> {
  const latestGuard = useRef<LeaveGuard | null>(null);

  useEffect((): (() => void) | undefined => {
    if (register === undefined) {
      return undefined;
    }

    register((proceed: () => void): void => {
      const guard: LeaveGuard | null = latestGuard.current;

      if (guard === null) {
        proceed();
        return;
      }

      guard(proceed);
    });

    return (): void => {
      register(null);
    };
  }, [register]);

  return latestGuard;
}
