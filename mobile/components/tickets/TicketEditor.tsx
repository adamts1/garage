/* The ticket editor.

   Two callers share it: the phone route (a full screen, reached by push) and the
   tablet's master–detail right pane (embedded beside the list). The only things
   that differ are where the ticket key comes from and what "back" means, so both
   arrive as props rather than being read from the router.

   What is left here is orchestration — the draft, the tab bar, saving, the
   WhatsApp send and the printout. Each tab renders itself (tabs/), the photos
   manage themselves (useTicketPhotos), and both things a customer receives are
   built by @garage/shared: waMessage for the message and workOrderHtml for the
   sheet. The web sends and prints the same two. */

import * as Print from 'expo-print';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import {
  hasAppraiser, hasPhotosFirst, isArchived, isCancelled, listWorkers, PhotoStage, photosInGroup, PRINT_PAGE_PX,
  ticketIsBilled, waLink, waMessage, waNumber, withStoredAppraiser, workOrderHtml, worksSummary,
} from '@garage/shared';
import type { BillDocType, Status, Ticket, TicketWork, Worker } from '@garage/shared';
import { KEYBOARD_BEHAVIOR } from '../../lib/keyboard';
import { useTicketsStore } from '../../lib/TicketsProvider';
import type { SaveResult } from '../../lib/useTickets';
import { C, s } from '../../lib/theme';
import { Button, TextPrompt } from '../ui';
import { AppraiserCard } from './appraiser';
import { useLeaveGuard, type RegisterLeaveGuard } from './leaveGuard';
import { firstTab, orderedTabs, type Tab, type TabItem } from './ticketTabs';
import { ChecklistTab } from './tabs/ChecklistTab';
import { DetailsTab } from './tabs/DetailsTab';
import { NotesTab } from './tabs/NotesTab';
import { PhotosTab } from './tabs/PhotosTab';
import { BillingCard, BusyOverlay, PaymentSheet, useTicketPayment, type PaymentContext } from './payment';
import { useTicketPhotos } from './useTicketPhotos';
import { WorksSection } from './WorksSection';

/* iOS rejects when the print sheet is dismissed without anything being sent to
   a printer — "Printing did not complete". That is somebody changing their
   mind, not a failure, and an alert for it would be the app telling them off
   for closing a dialog. Android resolves in the same case.

   Matched on the message because that is all the module exposes: the native
   exception types do not survive the bridge as codes. */
const isPrintCancelled = (e: unknown): boolean =>
  /did not complete|cancel/i.test(e instanceof Error ? e.message : String(e));

/**
 * The database answers in English when it refuses a cancellation.
 * This pattern finds the one refusal that the user can fix: an issued invoice.
 */
const ISSUED_INVOICE_REFUSAL = /issued invoice/i;

const messageOf = (error: unknown): string => {
  if (error instanceof Error) {
    return error.message;
  }

  if (typeof error === 'object' && error !== null && 'message' in error) {
    return String(error.message);
  }

  return String(error);
};

export default function TicketEditor({
  ticketKey,
  onClose,
  embedded = false,
  onLeaveGuard,
}: {
  ticketKey: string;
  onClose: () => void;
  /** Rendered inside the tablet pane (below the index header) rather than full-screen. */
  embedded?: boolean;
  /** The tablet gives this, so that it can ask the editor before it shows another ticket. */
  onLeaveGuard?: RegisterLeaveGuard;
}) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const { tickets, loading, saveTicket, cancelTicket, restoreFromArchive } = useTicketsStore();
  const ticket = tickets.find((x) => x.k === ticketKey);

  const photos = useTicketPhotos(ticketKey, ticket?.kind);
  const workers = useGarageWorkers();
  /**
   * The money of the ticket: the documents, and the acts that take money or
   * issue a document. Offered only at a garage that issues documents, and never for a card.
   */
  const payment = useTicketPayment(ticket);

  const [draft, setDraft] = useState<Ticket | null>(null);
  const [saving, setSaving] = useState(false);
  /**
   * The tab that the person selected. Null until the person selects one.
   * The first tab depends on the kind of the ticket, and the ticket can load after the first render.
   */
  const [selectedTab, setTab] = useState<Tab | null>(null);
  const isPhotosFirst: boolean = hasPhotosFirst(ticket?.kind);
  const tab: Tab = selectedTab ?? firstTab(isPhotosFirst);
  /* Up here with the rest of the state, not down beside the function that uses
     it. Everything below the early returns for "still loading" and "no such
     ticket" runs on some renders and not others, so a hook declared there is
     called a different number of times from one render to the next — which is
     not a subtle bug, it is the screen refusing to open. */
  const [printing, setPrinting] = useState(false);
  const [isAskingCancelReason, setIsAskingCancelReason] = useState<boolean>(false);
  const [isCancelling, setIsCancelling] = useState<boolean>(false);
  const [isRestoring, setIsRestoring] = useState<boolean>(false);
  const leaveGuard = useLeaveGuard(onLeaveGuard);

  /**
   * A render that stops early has no draft, and thus nothing to lose.
   * The full render below puts the guard back.
   */
  leaveGuard.current = null;
  /* Billed on the web: the vehicle, works and parts are frozen from then on.
     Asked once per ticket opened, and again after each save in case the bill
     landed meanwhile. Unknown counts as not billed — the database still has
     the last word, and a failed check must not lock a ticket that is open. */
  const [billed, setBilled] = useState(false);
  useEffect(() => {
    let alive = true;
    setBilled(false);
    ticketIsBilled(ticketKey)
      .then((b) => { if (alive) setBilled(b); })
      .catch(() => {});
    return () => { alive = false; };
    /* Also when a bill lands from the payment flow of this screen: an open
       charge leaves the status as it was, and the lock has to follow the bill. */
  }, [ticketKey, ticket?.st, ticket?.paid, payment.invoice?.id]);

  /* The draft is keyed to the ticket: switching which ticket the pane shows
     (tablet) must drop the previous draft, or the new ticket would open showing
     the old one's edits. Resetting on ticketKey change also re-syncs after a
     realtime update lands while nothing is pending. */
  useEffect(() => {
    setDraft(null);
  }, [ticketKey]);

  // Load the ticket into an editable draft once it's known and nothing is pending.
  useEffect(() => {
    if (ticket && !draft) setDraft(ticket);
  }, [ticket, draft]);

  /**
   * The appraiser of the ticket saves at once, outside the draft.
   * The draft follows the stored value. Without this step the choice looks
   * like an edit that waits for the save button.
   */
  const storedAppraiserId: string | null = ticket?.appraiserId ?? null;
  useEffect((): void => {
    setDraft((current: Ticket | null): Ticket | null =>
      (current === null ? current : withStoredAppraiser(current, storedAppraiserId)));
  }, [storedAppraiserId]);

  const dirty = useMemo(
    () => Boolean(draft && ticket && JSON.stringify(draft) !== JSON.stringify(ticket)),
    [draft, ticket],
  );

  const worksChanged = useMemo(
    () =>
      Boolean(
        draft && ticket && JSON.stringify(draft.works ?? []) !== JSON.stringify(ticket.works ?? []),
      ),
    [draft, ticket],
  );

  if (loading || (!ticket && !draft)) {
    return (
      <View style={[s.screen, s.centred]}>
        {loading ? (
          <ActivityIndicator color={C.ink} />
        ) : (
          <Text style={s.dim}>{t('ticket.notFound', { key: ticketKey })}</Text>
        )}
      </View>
    );
  }
  if (!draft) return null;

  const set = <K extends keyof Ticket>(field: K, value: Ticket[K]) =>
    setDraft((d) => (d ? { ...d, [field]: value } : d));

  const setWorks = (works: TicketWork[]) => setDraft((d) => (d ? { ...d, works } : d));

  const works = draft.works ?? [];
  /* The final price is set on the web only; the phone counts it, and says so. */
  const sum = worksSummary(works, draft.finalPrice);
  const closed = draft.st === 'done' || draft.st === 'paid';
  /* Frozen by the database: any write to it is refused. The phone shows it,
     prints it, and offers nothing else — touches on the tab content are
     switched off rather than threading a read-only flag through every tab. */
  const cancelled = isCancelled(draft);
  /**
   * A cancelled ticket is also in the archive, but it stays there for good.
   * Only a paid ticket can come back.
   */
  const isInArchive: boolean = !cancelled && Boolean(ticket && isArchived(ticket));
  const notesCount = [draft.notes, draft.blocked].filter(Boolean).length;

  /* The checklist is a prefix: the schema stores `done` as a count, not a flag
     per subtask. Tapping row i means "the first i+1 are done"; tapping the last
     done row unticks back to i. */
  const toggleSubtask = (i: number) => set('done', draft.done === i + 1 ? i : i + 1);

  const changeStatus = (st: Status) =>
    setDraft((d) => {
      if (!d) return d;
      /* The phone never moves a ticket into שולם. The picker does not offer it
         (see DetailsTab), and this refuses it too: the money is taken on the
         web, where the invoice and the payment are, and a status that says paid
         without either is a claim nobody can back up. */
      if (st === 'paid') return d;
      // Landing in done ticks everything off — same rule as the web board.
      return { ...d, st, done: st === 'done' ? d.subtasks.length : d.done };
    });

  /**
   * Gives true when the database has the edits.
   * A failed save keeps the draft, so that the person can try again.
   */
  const saveDraft = async (over?: Partial<Ticket>): Promise<boolean> => {
    setSaving(true);
    const base: Ticket = { ...draft, ...over };
    // Keep the headline amount honest: if the ticket has works, it IS their total.
    const next: Ticket = works.length ? { ...base, amount: sum.total } : base;
    const result: SaveResult = await saveTicket(next, worksChanged);
    setSaving(false);

    if (!result.isSaved) {
      Alert.alert(t('ticket.saveFailed.title'), t('ticket.saveFailed.body', { message: result.message }));
      return false;
    }

    setDraft(null); // drop the draft so the screen re-syncs from the store
    return true;
  };

  /**
   * The payment flow writes its result on the ticket.
   * The draft is the base: it is what the flow saved a moment before, when
   * there were edits. The works are not written again: they did not change.
   */
  const saveClose = async (over: Partial<Ticket>): Promise<boolean> => {
    setSaving(true);
    const base: Ticket = { ...draft, ...over };
    const next: Ticket = works.length ? { ...base, amount: sum.total } : base;
    const result: SaveResult = await saveTicket(next, false);
    setSaving(false);

    if (!result.isSaved) {
      Alert.alert(t('ticket.saveFailed.title'), t('ticket.saveFailed.body', { message: result.message }));
      return false;
    }

    setDraft(null);
    return true;
  };

  const paymentContext: PaymentContext = {
    total: works.length ? sum.total : draft.amount,
    saveEdits: (): Promise<boolean> => (dirty ? saveDraft() : Promise.resolve(true)),
    saveClose,
    hasUnsavedEdits: dirty,
  };

  const payCustomer = (): void => {
    void payment.pay(paymentContext);
  };

  const issueDocument = (docType: BillDocType): void => {
    void payment.issue(docType, paymentContext);
  };

  const saveAndClose = async (over?: Partial<Ticket>): Promise<void> => {
    const isSaved: boolean = await saveDraft(over);

    if (isSaved) {
      onClose();
    }
  };

  const saveAndSwitch = async (proceed: () => void): Promise<void> => {
    const isSaved: boolean = await saveDraft();

    if (isSaved) {
      proceed();
    }
  };

  /**
   * The tablet calls this before it shows another ticket in this pane.
   * A save that is in progress already holds the edits, so the switch goes on.
   */
  const askBeforeSwitch = (proceed: () => void): void => {
    if (!dirty || saving) {
      proceed();
      return;
    }

    Alert.alert(t('ticket.switch.title'), t('ticket.switch.body', { plate: draft.plate || ticketKey }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('ticket.switch.discard'), style: 'destructive', onPress: proceed },
      { text: t('ticket.switch.save'), onPress: () => void saveAndSwitch(proceed) },
    ]);
  };

  leaveGuard.current = askBeforeSwitch;

  /* Off the board or back onto it. Saved at once, against the ticket as stored
     rather than the draft: it is a view choice, not an edit, and must not take
     half-typed changes to the database with it. The draft gets the same value,
     so a later save of those changes does not undo it. Same as the web. */
  const toggleBoardHidden = () => {
    if (!ticket) return;
    const boardHidden = !ticket.boardHidden;
    setDraft((d) => (d ? { ...d, boardHidden } : d));
    void saveTicket({ ...ticket, boardHidden }, false);
    Alert.alert(
      t(boardHidden ? 'ticket.board.hiddenTitle' : 'ticket.board.shownTitle'),
      boardHidden ? t('ticket.board.hiddenBody') : undefined,
    );
  };

  /**
   * A paid ticket goes to the archive on the day after the payment.
   * This puts it back in the list for the rest of today.
   * Tomorrow morning the ticket is in the archive again.
   */
  const restoreTicket = async (): Promise<void> => {
    if (!ticket) {
      return;
    }

    setIsRestoring(true);

    try {
      await restoreFromArchive(ticket);

      /**
       * The stored ticket has a new time stamp from the database.
       * Thus we drop the draft, and the screen loads the stored ticket again.
       */
      setDraft(null);
      Alert.alert(t('ticket.restore.doneTitle'), t('ticket.restore.doneBody'));
    } catch (error) {
      Alert.alert(t('common.error'), t('ticket.restore.failed', { message: messageOf(error) }));
    } finally {
      setIsRestoring(false);
    }
  };

  const cancelWithReason = async (reason: string): Promise<void> => {
    setIsCancelling(true);

    try {
      await cancelTicket(ticketKey, reason);
    } catch (error) {
      const message: string = messageOf(error);
      const body: string = ISSUED_INVOICE_REFUSAL.test(message)
        ? t('ticket.cancel.hasInvoice')
        : t('ticket.cancel.failed', { message });

      Alert.alert(t('common.error'), body);
      return;
    } finally {
      setIsCancelling(false);
    }

    /**
     * A cancelled ticket is frozen, and edits that are not saved cannot go to it.
     * Thus we drop the draft and leave the screen.
     */
    setDraft(null);
    onClose();
  };

  /**
   * A cancellation is final, and the database requires a reason.
   * Thus the user first writes the reason and then confirms.
   */
  const confirmCancel = (reason: string): void => {
    setIsAskingCancelReason(false);

    Alert.alert(t('ticket.cancel.confirmTitle', { key: ticketKey }), t('ticket.cancel.confirmBody'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('ticket.cancel.action'), style: 'destructive', onPress: () => void cancelWithReason(reason) },
    ]);
  };

  const confirmLeave = () => {
    if (!dirty) return onClose();
    Alert.alert(t('ticket.leave.title'), t('ticket.leave.body'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('ticket.leave.confirm'), style: 'destructive', onPress: onClose },
    ]);
  };

  const sendWhatsApp = () => {
    const number = waNumber(draft.phone);
    if (!number) {
      return Alert.alert(t('ticket.whatsapp.noPhoneTitle'), t('ticket.whatsapp.noPhoneBody'));
    }
    /* The message itself is shared with the web app and deliberately not
       translated — it goes to a customer, not to the operator, so the app's
       language setting must not change what the garage sends out. */
    const text = waMessage({
      ticket: draft,
      closed,
      total: works.length ? sum.total : draft.amount,
      photos: photos.photos,
    });
    Linking.openURL(waLink(number, text)).catch(() =>
      Alert.alert(t('common.error'), t('ticket.whatsapp.openFailed')),
    );
  };

  /* The same sheet the web prints, through the platform's own print dialog:
     AirPrint on iOS, the Android print framework on Android. Both offer "save
     as PDF" beside the printers, which is how a garage with no printer in the
     bay still gets a copy to send.

     The totals are handed over rather than recomputed inside the document, so
     the sheet cannot disagree with the figures on this screen — and a ticket
     with no works is its own amount, exactly as the WhatsApp message treats it.

     printAsync resolves when the sheet is dismissed and rejects when it is
     cancelled on iOS, which is not an error worth an alert.

     On iOS the page is given explicitly. expo-print turns the HTML into a PDF
     itself before AirPrint sees it and ignores the document's @page rule, so
     left alone the last signature line went onto a second sheet. Why these
     numbers rather than A4 in points: see PRINT_PAGE_PX. Android is left alone:
     it honours @page and already prints one sheet, and there these values
     would become a non-standard paper size. */
  const printTicket = async () => {
    setPrinting(true);
    try {
      await Print.printAsync({
        ...(Platform.OS === 'ios' ? PRINT_PAGE_PX : {}),
        html: workOrderHtml(
          draft,
          {
            labour: sum.labor, items: sum.parts, vat: sum.vat, ticketDiscount: sum.ticketDiscount,
            total: works.length ? sum.total : draft.amount,
          },
          { photoCount: photos.photos.length },
        ),
      });
    } catch (e) {
      if (!isPrintCancelled(e)) Alert.alert(t('common.error'), t('ticket.print.failed'));
    } finally {
      setPrinting(false);
    }
  };

  const TABS: TabItem[] = orderedTabs(
    [
      { id: 'details', label: t('ticket.tabs.details') },
      { id: 'works', label: t('ticket.tabs.works') },
      { id: 'photos', label: t('ticket.tabs.photos'), count: photos.photos.length },
      { id: 'history', label: t('ticket.tabs.history') },
      { id: 'notes', label: t('ticket.tabs.notes'), count: notesCount },
    ],
    isPhotosFirst,
  );

  return (
    <KeyboardAvoidingView style={s.screen} behavior={KEYBOARD_BEHAVIOR}>
      <View
        style={{
          backgroundColor: C.card,
          paddingTop: embedded ? 12 : insets.top + 6,
          borderBottomWidth: 1,
          borderBottomColor: C.line,
        }}
      >
        <View style={[s.rowBetween, { paddingHorizontal: 14, paddingBottom: 10 }]}>
          <View style={{ width: 22 }} />
          <Text style={{ fontSize: 22, fontWeight: '800', color: C.ink, letterSpacing: 0.5 }}>
            {draft.plate || '-'}
          </Text>
          <Pressable
            onPress={confirmLeave}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={t('common.close')}
          >
            <Text style={{ fontSize: 22, color: C.ink }}>{embedded ? '✕' : '›'}</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 12, gap: 12, paddingBottom: 140 }}
        keyboardShouldPersistTaps="handled"
      >
        {cancelled && (
          <View style={{ backgroundColor: C.dangerBg, borderRadius: 10, padding: 12, gap: 4 }}>
            <Text style={[s.body, { color: C.danger, fontWeight: '700' }]}>
              {t('ticket.cancelled.banner', {
                date: draft.cancelledAt ? new Date(draft.cancelledAt).toLocaleDateString('he-IL') : '',
              })}
            </Text>
            {draft.cancelReason ? (
              <Text style={[s.body, { color: C.danger }]}>
                {t('ticket.cancelled.reason', { reason: draft.cancelReason })}
              </Text>
            ) : null}
          </View>
        )}

        {!cancelled && (
          <Button
            label={closed ? t('ticket.whatsapp.ready') : t('ticket.whatsapp.quote')}
            onPress={sendWhatsApp}
            color={C.whatsapp}
          />
        )}

        <Button
          label={t('ticket.print.action')}
          onPress={() => void printTicket()}
          variant="outline"
          busy={printing}
        />

        {isInArchive && (
          <Button
            label={t('ticket.restore.action')}
            onPress={() => void restoreTicket()}
            variant="outline"
            busy={isRestoring}
          />
        )}

        {!cancelled && !isInArchive && (
          <Button
            label={t(ticket?.boardHidden ? 'ticket.board.show' : 'ticket.board.hide')}
            onPress={toggleBoardHidden}
            variant="outline"
          />
        )}

        {!cancelled && ticket && (
          <BillingCard payment={payment} ticket={ticket} onPay={payCustomer} onIssue={issueDocument} />
        )}

        <TabBar tabs={TABS} active={tab} onSelect={setTab} />

        <View pointerEvents={cancelled ? 'none' : 'auto'} style={{ gap: 12, opacity: cancelled ? 0.75 : 1 }}>
          {tab === 'works' && (
            <>
              {billed && !cancelled && (
                <Text style={[s.dim, { fontSize: 13 }]}>{t('ticket.worksLocked')}</Text>
              )}
              <View pointerEvents={billed ? 'none' : 'auto'} style={{ gap: 12, opacity: billed ? 0.75 : 1 }}>
                <WorksSection works={works} onChange={setWorks} finalPrice={draft.finalPrice} />
              </View>
            </>
          )}
          {tab === 'details' && (
            <DetailsTab
              draft={draft}
              onSet={set}
              onStatus={changeStatus}
              workers={workers}
              vehicleLocked={billed}
            />
          )}
          {tab === 'photos' && <PhotosTab photos={photos} kind={draft.kind} />}
          {tab === 'photos' && hasAppraiser(draft.kind) && (
            <AppraiserCard
              ticketKey={ticketKey}
              appraiserId={storedAppraiserId}
              damagePhotos={photosInGroup(photos.photos, draft.kind, PhotoStage.Damage).length}
              canEdit={!cancelled}
            />
          )}
          {tab === 'history' && (
            <ChecklistTab subtasks={draft.subtasks} done={draft.done} onToggle={toggleSubtask} />
          )}
          {tab === 'notes' && <NotesTab draft={draft} onSet={set} />}
        </View>

        {!cancelled && (
          <Button
            label={t('ticket.cancel.action')}
            onPress={() => setIsAskingCancelReason(true)}
            variant="accent"
            color={C.danger}
            busy={isCancelling}
          />
        )}
      </ScrollView>

      <PaymentSheet request={payment.request} onAnswer={payment.answer} />
      <BusyOverlay text={payment.busyText} />

      <TextPrompt
        visible={isAskingCancelReason}
        title={t('ticket.cancel.title')}
        subtitle={t('ticket.cancel.reasonHint')}
        onCancel={() => setIsAskingCancelReason(false)}
        onSubmit={confirmCancel}
      />

      {!cancelled && (
        <View
          style={{
            position: 'absolute',
            bottom: 0,
            left: 0,
            right: 0,
            flexDirection: 'row-reverse',
            alignItems: 'center',
            gap: 10,
            padding: 12,
            paddingBottom: insets.bottom + 10,
            backgroundColor: C.card,
            borderTopWidth: 1,
            borderTopColor: C.line,
          }}
        >
          <Button
            label={t('ticket.finish')}
            onPress={() => void saveAndClose({ st: 'done', done: draft.subtasks.length })}
            busy={saving}
            style={{ flex: 1 }}
          />
          <Button
            label={t('common.save')}
            onPress={() => void saveAndClose()}
            variant="outline"
            disabled={!dirty || saving}
            style={{ flex: 1 }}
          />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function TabBar({
  tabs,
  active,
  onSelect,
}: {
  tabs: TabItem[];
  active: Tab;
  onSelect: (id: Tab) => void;
}) {
  return (
    <View style={{ flexDirection: 'row-reverse', borderBottomWidth: 1, borderBottomColor: C.line }}>
      {tabs.map((tab) => {
        const on = tab.id === active;
        return (
          <Pressable
            key={tab.id}
            onPress={() => onSelect(tab.id)}
            style={{ flex: 1, alignItems: 'center', paddingVertical: 12, gap: 6 }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
          >
            {/* Fixed size: five equal columns, and a large system font would
                wrap or clip their labels. They stay readable at 12.5. */}
            <Text
              allowFontScaling={false}
              numberOfLines={1}
              style={{ fontSize: 12.5, fontWeight: on ? '800' : '600', color: on ? C.ink : C.dim }}
            >
              {tab.label}
              {tab.count ? ` (${tab.count})` : ''}
            </Text>
            <View
              style={{
                height: 2,
                width: 28,
                backgroundColor: on ? C.ink : 'transparent',
                borderRadius: 2,
              }}
            />
          </Pressable>
        );
      })}
    </View>
  );
}

/* The garage's staff, for the "אחראי" picker. Loaded here rather than passed in,
   matching how the pickers pull the works catalog and the parts list. An empty
   list is valid — a garage that has entered no workers yet — and leaves only the
   "unassigned" chip, which is honest rather than broken. */
function useGarageWorkers(): Worker[] {
  const [workers, setWorkers] = useState<Worker[]>([]);

  useEffect(() => {
    let alive = true;
    listWorkers()
      .then((w) => {
        if (alive) setWorkers(w);
      })
      .catch(() => {
        if (alive) setWorkers([]); // an empty picker beats a broken tab
      });
    return () => {
      alive = false;
    };
  }, []);

  return workers;
}
