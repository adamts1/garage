/* The home screen. One list, two layouts:

   - Phone: the list fills the screen; a card pushes the editor route and "+"
     pushes the create route (app/ticket/[key].tsx, app/new.tsx).
   - Tablet: master–detail. The list is a fixed-width left pane; the right pane
     shows the selected ticket or the new-ticket form inline, so the list stays
     in view.

   The editor and the create form are the same components either way — only how
   they are reached differs. */

import { useCallback, useRef, useState } from 'react';
import type { ReactElement } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import SetupNotice from '../components/SetupNotice';
import TicketCreate from '../components/tickets/TicketCreate';
import TicketEditor from '../components/tickets/TicketEditor';
import TicketList from '../components/tickets/TicketList';
import type { LeaveGuard } from '../components/tickets/leaveGuard';
import { isConfigured } from '../lib/supabase';
import { C, s } from '../lib/theme';
import { useTicketsStore } from '../lib/TicketsProvider';
import { useIsTablet } from '../lib/useDeviceType';

/** The width the list keeps on a tablet, leaving the rest to the detail pane. */
const LIST_PANE_WIDTH = 340;

export default function Home() {
  const { t } = useTranslation();
  const isTablet = useIsTablet();
  const { loading } = useTicketsStore();

  if (!isConfigured) return <SetupNotice />;

  if (loading) {
    return (
      <View style={[s.screen, s.centred]}>
        <ActivityIndicator size="large" color={C.ink} />
        <Text style={[s.dim, { marginTop: 12 }]}>{t('tickets.loading')}</Text>
      </View>
    );
  }

  return isTablet ? <TabletHome /> : <PhoneHome />;
}

/* ---------------- phone: the list fills the screen, everything else is a route ---------------- */

function PhoneHome() {
  const router = useRouter();
  return (
    <TicketList onSelect={(key) => router.push(`/ticket/${key}`)} onNew={() => router.push('/new')} />
  );
}

/* ---------------- tablet: the list beside a detail pane ---------------- */

/** What the right pane shows. */
enum PaneMode {
  Ticket = 'ticket',
  New = 'new',
}

type Selection = { mode: PaneMode.Ticket; key: string } | { mode: PaneMode.New } | null;

function isSameSelection(current: Selection, next: Selection): boolean {
  if (current === null || next === null) {
    return current === next;
  }

  if (current.mode === PaneMode.Ticket && next.mode === PaneMode.Ticket) {
    return current.key === next.key;
  }

  return current.mode === next.mode;
}

function TabletHome(): ReactElement {
  const [selection, setSelection] = useState<Selection>(null);
  const selectedKey = selection?.mode === PaneMode.Ticket ? selection.key : null;

  /**
   * The open pane puts its guard here.
   * A switch replaces the pane, and the pane loses the edits that are not saved.
   * Thus a tap on the list asks the guard first.
   */
  const leaveGuard = useRef<LeaveGuard | null>(null);

  const registerLeaveGuard = useCallback((guard: LeaveGuard | null): void => {
    leaveGuard.current = guard;
  }, []);

  /**
   * A tap on the card that is already open changes nothing.
   * Thus it does not ask about the edits.
   */
  const switchTo = (next: Selection): void => {
    if (isSameSelection(selection, next)) {
      return;
    }

    const guard: LeaveGuard | null = leaveGuard.current;

    if (guard === null) {
      setSelection(next);
      return;
    }

    guard((): void => setSelection(next));
  };

  const renderPane = (): ReactElement => {
    if (selection?.mode === PaneMode.New) {
      return (
        <TicketCreate
          embedded
          onClose={() => setSelection(null)}
          onCreated={(key) => setSelection({ mode: PaneMode.Ticket, key })}
          onOpenTicket={(key) => setSelection({ mode: PaneMode.Ticket, key })}
          onLeaveGuard={registerLeaveGuard}
        />
      );
    }

    if (selection?.mode === PaneMode.Ticket) {
      return (
        <TicketEditor
          key={selection.key} /* remount when the chosen ticket changes, so its draft resets */
          embedded
          ticketKey={selection.key}
          onClose={() => setSelection(null)}
          onLeaveGuard={registerLeaveGuard}
        />
      );
    }

    return <DetailPlaceholder />;
  };

  return (
    <View style={{ flex: 1, flexDirection: 'row-reverse', backgroundColor: C.bg }}>
      {/* the list — fixed width on the right (the RTL leading edge) */}
      <View style={{ width: LIST_PANE_WIDTH, borderLeftWidth: 1, borderLeftColor: C.line }}>
        <TicketList
          onSelect={(key) => switchTo({ mode: PaneMode.Ticket, key })}
          onNew={() => switchTo({ mode: PaneMode.New })}
          selectedKey={selectedKey}
        />
      </View>

      <View style={{ flex: 1 }}>
        {renderPane()}
      </View>
    </View>
  );
}

function DetailPlaceholder() {
  const { t } = useTranslation();
  return (
    <View style={[s.screen, s.centred, { padding: 24 }]}>
      <Text style={{ fontSize: 40, marginBottom: 12 }}>🚗</Text>
      <Text style={s.h2}>{t('tickets.detail.title')}</Text>
      <Text style={[s.dim, { marginTop: 6, textAlign: 'center' }]}>{t('tickets.detail.hint')}</Text>
    </View>
  );
}
