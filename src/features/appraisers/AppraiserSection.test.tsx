// @vitest-environment jsdom
import {
  PhotoStage, setPublicAppUrl, ShareChannel, TicketKind,
  type Appraiser, type AppraiserShare, type AppraiserUse, type SentAppraiserShare, type Ticket, type TicketPhoto,
} from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The appraiser of a body-shop ticket on the web ticket page:
 * the picker, the "send to appraiser" button, the two channels and the list of links.
 */

const listAppraisers = vi.fn();
const createAppraiser = vi.fn();
const setAppraiserActive = vi.fn();
const listAppraiserShares = vi.fn();
const listAppraiserUses = vi.fn();
const createAppraiserShare = vi.fn();
const sendAppraiserEmail = vi.fn();
const revokeAppraiserShare = vi.fn();
const setTicketAppraiser = vi.fn();

vi.mock('@garage/shared', async (importActual) => ({
  ...(await importActual<typeof import('@garage/shared')>()),
  listAppraisers: (...args: unknown[]) => listAppraisers(...args),
  createAppraiser: (...args: unknown[]) => createAppraiser(...args),
  setAppraiserActive: (...args: unknown[]) => setAppraiserActive(...args),
  listAppraiserShares: (...args: unknown[]) => listAppraiserShares(...args),
  listAppraiserUses: (...args: unknown[]) => listAppraiserUses(...args),
  createAppraiserShare: (...args: unknown[]) => createAppraiserShare(...args),
  sendAppraiserEmail: (...args: unknown[]) => sendAppraiserEmail(...args),
  revokeAppraiserShare: (...args: unknown[]) => revokeAppraiserShare(...args),
  setTicketAppraiser: (...args: unknown[]) => setTicketAppraiser(...args),
  garageName: (): string => 'פחחות הצפון',
}));

/** The person answers yes to each question. */
vi.mock('../../store/useConfirm', () => ({
  useConfirm: () => async (): Promise<boolean> => true,
}));

await import('../../i18n');
const { default: AppraiserSection } = await import('./AppraiserSection');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

const appraiserOf = (over: Partial<Appraiser> & Pick<Appraiser, 'id' | 'name' | 'phone'>): Appraiser => ({
  email: null,
  insuranceCompany: null,
  notes: null,
  isActive: true,
  createdAt: '2026-12-01T08:00:00Z',
  ...over,
});

const AVI: Appraiser = appraiserOf({ id: 'a', name: 'אבי לוי', phone: '050-1112233', email: 'avi@appraiser.test' });
const BENNY: Appraiser = appraiserOf({ id: 'b', name: 'בני כהן', phone: '052-2223344' });
const GAD: Appraiser = appraiserOf({ id: 'c', name: 'גד מזרחי', phone: '054-3334455' });
const DAN: Appraiser = appraiserOf({ id: 'd', name: 'דן שמאות', phone: '053-4445566', isActive: false });

const USES: AppraiserUse[] = [{ appraiserId: 'c', createdAt: '2026-12-10T10:00:00Z' }];

/** A ticket has many fields that this section does not read. */
const ticketOf = (over: Partial<Ticket> = {}): Ticket =>
  ({
    k: 'GAR-48', st: 'todo', paid: false, type: 'job', epic: 'body', prio: 'med', pts: 3,
    who: null, job: 'W-48', title: 'דלת', plate: '12-345-67', car: 'טויוטה', customer: 'דנה כהן',
    amount: 0, done: 0, subtasks: [], due: '-', flags: [], works: [],
    kind: TicketKind.BodyShop, appraiserId: null,
    ...over,
  }) as Ticket;

const photoOf = (id: string, stage: PhotoStage): TicketPhoto => ({
  id,
  path: `g/GAR-48/${id}.jpg`,
  url: `https://example.test/${id}.jpg`,
  shareUrl: '',
  caption: '',
  createdAt: '13.12.2026',
  stage,
});

const DAMAGE_PHOTOS: TicketPhoto[] = [photoOf('one', PhotoStage.Damage), photoOf('two', PhotoStage.Damage)];

const shareOf = (over: Partial<AppraiserShare> = {}): AppraiserShare => ({
  id: 'share-1',
  appraiserId: 'a',
  code: 'k3f9x2m7qb',
  channel: ShareChannel.WhatsApp,
  sentTo: '050-1112233',
  createdAt: '2026-12-13T10:00:00Z',
  expiresAt: '2099-01-01T10:00:00Z',
  revokedAt: null,
  ...over,
});

const SENT: SentAppraiserShare = {
  ...shareOf(),
  ticketKey: 'GAR-48',
  appraiserName: 'אבי לוי',
  damagePhotos: 2,
  car: { plate: '12-345-67', manufacturer: 'טויוטה', model: 'COROLLA', year: '2019', vehicleCode: null },
};

interface FakeTab {
  location: { href: string };
  opener: unknown;
  close: ReturnType<typeof vi.fn>;
}

let tab: FakeTab;
let openTab: ReturnType<typeof vi.fn>;

type TestStore = ReturnType<typeof configureStore>;

interface ToastItem {
  key?: string;
}

function toastKeys(store: TestStore): (string | undefined)[] {
  const state = store.getState() as { toast: { items: ToastItem[] } };
  return state.toast.items.map((item: ToastItem): string | undefined => item.key);
}

async function renderSection(ticket: Ticket, photos: TicketPhoto[], canEdit: boolean = true): Promise<TestStore> {
  const store: TestStore = configureStore({ reducer: { toast, modal } });
  await act(async (): Promise<void> => {
    render(
      <Provider store={store}>
        <AppraiserSection ticket={ticket} photos={photos} canEdit={canEdit} />
      </Provider>,
    );
  });
  return store;
}

async function press(name: string | RegExp, scope: HTMLElement = document.body): Promise<void> {
  await act(async (): Promise<void> => {
    fireEvent.click(within(scope).getByRole('button', { name }));
  });
}

const dialog = (): HTMLElement => screen.getByRole('dialog');

beforeEach((): void => {
  setPublicAppUrl('https://garagiox.com');
  listAppraisers.mockReset().mockResolvedValue([AVI, BENNY, GAD, DAN]);
  listAppraiserShares.mockReset().mockResolvedValue([]);
  listAppraiserUses.mockReset().mockResolvedValue(USES);
  createAppraiser.mockReset();
  setAppraiserActive.mockReset().mockResolvedValue(undefined);
  createAppraiserShare.mockReset().mockResolvedValue(SENT);
  sendAppraiserEmail.mockReset().mockResolvedValue({ ...SENT, channel: ShareChannel.Email, sentTo: 'avi@appraiser.test' });
  revokeAppraiserShare.mockReset().mockResolvedValue(undefined);
  setTicketAppraiser.mockReset().mockResolvedValue(undefined);

  tab = { location: { href: '' }, opener: window, close: vi.fn() };
  openTab = vi.fn((): FakeTab => tab);
  vi.stubGlobal('open', openTab);
});

afterEach((): void => {
  cleanup();
  vi.unstubAllGlobals();
  setPublicAppUrl('');
});

describe('the send button', () => {
  it('is disabled, with the reason, when the ticket has no damage photos', async () => {
    await renderSection(ticketOf({ appraiserId: 'a' }), [photoOf('after', PhotoStage.Repair)]);

    const button = screen.getByRole('button', { name: 'שליחה לשמאי' }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(screen.getByText('אין תמונות נזק בכרטיס. צלמו את הנזק כדי לשלוח לשמאי.')).toBeTruthy();
  });

  it('opens the appraiser picker first when no appraiser is selected', async () => {
    await renderSection(ticketOf(), DAMAGE_PHOTOS);

    await press('שליחה לשמאי');

    expect(within(dialog()).getByText('בחירת שמאי')).toBeTruthy();
    expect(createAppraiserShare).not.toHaveBeenCalled();
  });

  it('asks for the channel at once when an appraiser is selected', async () => {
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);

    await press('שליחה לשמאי');

    expect(within(dialog()).getByText('הקישור יישלח אל אבי לוי')).toBeTruthy();
  });
});

describe('the appraiser picker', () => {
  it('shows the recently used appraiser first, and never an appraiser that is not active', async () => {
    await renderSection(ticketOf(), DAMAGE_PHOTOS);
    await press('בחירת שמאי');

    const names: string[] = within(dialog())
      .getAllByRole('button')
      .map((button: HTMLElement): string => button.textContent ?? '')
      .filter((text: string): boolean => /05\d-/.test(text));

    expect(names.map((text: string): string => text.slice(0, 3))).toEqual(['גד ', 'אבי', 'בני']);
    expect(within(dialog()).getByText('נשלח אליהם לאחרונה')).toBeTruthy();
    expect(within(dialog()).queryByText(/דן שמאות/)).toBeNull();
  });

  it('writes the choice on the ticket, and then asks for the channel when the person pressed send', async () => {
    await renderSection(ticketOf(), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');

    await press(/אבי לוי/, dialog());

    expect(setTicketAppraiser).toHaveBeenCalledWith('GAR-48', 'a');
    await waitFor(() => expect(within(dialog()).getByText('הקישור יישלח אל אבי לוי')).toBeTruthy());
  });

  it('searches the full list by phone', async () => {
    await renderSection(ticketOf(), DAMAGE_PHOTOS);
    await press('בחירת שמאי');

    fireEvent.change(within(dialog()).getByRole('searchbox'), { target: { value: '052' } });

    expect(within(dialog()).getByText('בני כהן')).toBeTruthy();
    expect(within(dialog()).queryByText('אבי לוי')).toBeNull();
  });

  it('offers the appraiser that has the phone already, and adds no second one', async () => {
    await renderSection(ticketOf(), DAMAGE_PHOTOS);
    await press('בחירת שמאי');
    await press('הוספת שמאי חדש', dialog());

    fireEvent.change(within(dialog()).getByLabelText(/שם/), { target: { value: 'אבי אחר' } });
    fireEvent.change(within(dialog()).getByLabelText(/טלפון/), { target: { value: '0501112233' } });

    expect(within(dialog()).getByText('השמאי אבי לוי כבר ברשימה עם הטלפון הזה.')).toBeTruthy();
    await press('בחירה באבי לוי', dialog());

    expect(createAppraiser).not.toHaveBeenCalled();
    expect(setTicketAppraiser).toHaveBeenCalledWith('GAR-48', 'a');
  });

  it('adds a new appraiser without leaving the ticket, and selects the new appraiser', async () => {
    const created: Appraiser = appraiserOf({ id: 'new', name: 'הדס שמאית', phone: '058-7778899' });
    createAppraiser.mockResolvedValue(created);
    await renderSection(ticketOf(), DAMAGE_PHOTOS);
    await press('בחירת שמאי');
    await press('הוספת שמאי חדש', dialog());

    fireEvent.change(within(dialog()).getByLabelText(/שם/), { target: { value: 'הדס שמאית' } });
    fireEvent.change(within(dialog()).getByLabelText(/טלפון/), { target: { value: '058-7778899' } });
    await press('שמירה ובחירה', dialog());

    expect(createAppraiser).toHaveBeenCalledWith(expect.objectContaining({ name: 'הדס שמאית', phone: '058-7778899' }));
    await waitFor(() => expect(setTicketAppraiser).toHaveBeenCalledWith('GAR-48', 'new'));
  });

  it('refuses a new appraiser with no usable phone', async () => {
    await renderSection(ticketOf(), DAMAGE_PHOTOS);
    await press('בחירת שמאי');
    await press('הוספת שמאי חדש', dialog());

    fireEvent.change(within(dialog()).getByLabelText(/שם/), { target: { value: 'הדס שמאית' } });
    await press('שמירה ובחירה', dialog());

    expect(within(dialog()).getByText('צריך מספר טלפון תקין')).toBeTruthy();
    expect(createAppraiser).not.toHaveBeenCalled();
  });
});

describe('the send by WhatsApp', () => {
  it('opens the tab at the moment of the click, before the link exists', async () => {
    let finishShare: (share: SentAppraiserShare) => void = (): void => undefined;
    createAppraiserShare.mockReturnValue(new Promise<SentAppraiserShare>((resolve): void => {
      finishShare = resolve;
    }));
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');

    await press('וואטסאפ', dialog());

    expect(openTab).toHaveBeenCalledWith('', '_blank');
    expect(tab.location.href).toBe('');

    await act(async (): Promise<void> => {
      finishShare(SENT);
    });
    expect(tab.location.href).toContain('https://api.whatsapp.com/send?phone=972501112233');
  });

  it('sends the message with the business, the car, the photos and the link on our own domain', async () => {
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');
    await press('וואטסאפ', dialog());

    const text: string = decodeURIComponent(tab.location.href.split('&text=')[1]);

    expect(createAppraiserShare).toHaveBeenCalledWith('GAR-48', 'a', ShareChannel.WhatsApp);
    expect(text).toContain('פחחות הצפון');
    expect(text).toContain('רכב 12-345-67 · טויוטה COROLLA 2019');
    expect(text).toContain('2 תמונות נזק');
    expect(text).toContain('https://garagiox.com/a/k3f9x2m7qb');
    expect(text).not.toContain('דנה כהן');
    expect(tab.location.href).not.toContain('wa.me');
    expect(tab.opener).toBeNull();
  });

  it('makes no link when the browser stops the tab', async () => {
    openTab.mockReturnValue(null);
    const store: TestStore = await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');
    await press('וואטסאפ', dialog());

    expect(createAppraiserShare).not.toHaveBeenCalled();
    expect(toastKeys(store)).toContain('appraisers.send.popupBlocked');
  });

  it('closes the tab and tells why when the database refuses the link', async () => {
    createAppraiserShare.mockRejectedValue({ message: 'the ticket has no damage photos' });
    const store: TestStore = await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');
    await press('וואטסאפ', dialog());

    expect(tab.close).toHaveBeenCalled();
    expect(toastKeys(store)).toContain('appraisers.ticket.noDamagePhotos');
  });
});

describe('the send by email', () => {
  it('is offered only when the appraiser has an email', async () => {
    await renderSection(ticketOf({ appraiserId: 'b' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');

    const email = within(dialog()).getByRole('button', { name: 'מייל' }) as HTMLButtonElement;
    expect(email.disabled).toBe(true);
    expect(within(dialog()).getByText('לשמאי אין כתובת מייל')).toBeTruthy();
  });

  it('sends from the server, opens no tab, and says that the mail went', async () => {
    const store: TestStore = await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');
    await press('מייל', dialog());

    expect(sendAppraiserEmail).toHaveBeenCalledWith('GAR-48', 'a');
    expect(openTab).not.toHaveBeenCalled();
    expect(toastKeys(store)).toContain('appraisers.send.emailSent');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('tells the person when the business reached the daily limit', async () => {
    sendAppraiserEmail.mockRejectedValue(new Error('appraiser email daily limit reached (50 in 24 hours)'));
    const store: TestStore = await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);
    await press('שליחה לשמאי');
    await press('מייל', dialog());

    expect(toastKeys(store)).toContain('appraisers.send.dailyLimit');
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});

describe('the links of the ticket', () => {
  const SHARES: AppraiserShare[] = [
    shareOf({ id: 'valid', appraiserId: 'a' }),
    shareOf({ id: 'expired', appraiserId: 'c', channel: ShareChannel.Email, sentTo: 'gad@appraiser.test', expiresAt: '2026-01-01T00:00:00Z' }),
    shareOf({ id: 'revoked', appraiserId: 'd', revokedAt: '2026-12-13T11:00:00Z' }),
  ];

  it('shows each send with its appraiser, its channel and its state', async () => {
    listAppraiserShares.mockResolvedValue(SHARES);
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);

    const rows: HTMLElement[] = within(screen.getByRole('list', { name: 'קישורים שנשלחו' })).getAllByRole('listitem');

    expect(rows).toHaveLength(3);
    expect(rows[0].textContent).toContain('אבי לוי');
    expect(rows[0].textContent).toContain('וואטסאפ');
    expect(rows[0].textContent).toContain('בתוקף');
    expect(rows[1].textContent).toContain('גד מזרחי');
    expect(rows[1].textContent).toContain('gad@appraiser.test');
    expect(rows[1].textContent).toContain('פג תוקף');
    expect(rows[2].textContent).toContain('דן שמאות');
    expect(rows[2].textContent).toContain('בוטל');
  });

  it('revokes a valid link only', async () => {
    listAppraiserShares.mockResolvedValue(SHARES);
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS);

    expect(screen.getAllByRole('button', { name: 'ביטול קישור' })).toHaveLength(1);
    await press('ביטול קישור');

    expect(revokeAppraiserShare).toHaveBeenCalledWith('valid');
  });
});

describe('an appraiser that is not active', () => {
  it('still shows on the old ticket, and the send asks for another appraiser', async () => {
    await renderSection(ticketOf({ appraiserId: 'd' }), DAMAGE_PHOTOS);

    expect(screen.getByText('דן שמאות')).toBeTruthy();
    expect(screen.getByText('השמאי אינו פעיל. צריך לבחור שמאי אחר כדי לשלוח.')).toBeTruthy();

    await press('שליחה לשמאי');
    expect(within(dialog()).getByText('בחירת שמאי')).toBeTruthy();
  });
});

describe('a ticket that takes no change', () => {
  it('shows the appraiser and the links, with no button to change or send', async () => {
    listAppraiserShares.mockResolvedValue([shareOf()]);
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS, false);

    expect(screen.getAllByText('אבי לוי')).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'שליחה לשמאי' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'החלפה' })).toBeNull();
  });

  /** A cancelled ticket can have a link that is still open. The business must be able to close it. */
  it('still lets the business revoke a link that is open', async () => {
    listAppraiserShares.mockResolvedValue([shareOf()]);
    await renderSection(ticketOf({ appraiserId: 'a' }), DAMAGE_PHOTOS, false);

    expect(screen.getByRole('button', { name: 'ביטול קישור' })).toBeTruthy();
  });
});
