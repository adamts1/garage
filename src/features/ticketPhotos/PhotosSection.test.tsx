// @vitest-environment jsdom
import { PhotoStage, TicketKind, type Ticket, type TicketPhoto } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The photos of a ticket on the web ticket page.
 * A mechanics ticket has one group of 2 photos. A body-shop ticket has two
 * groups of 10 photos, and each group has its own count and its own button.
 */

const uploadTicketPhoto = vi.fn();
const deleteTicketPhoto = vi.fn();
vi.mock('@garage/shared', async (importActual) => ({
  ...(await importActual<typeof import('@garage/shared')>()),
  uploadTicketPhoto: (...args: unknown[]) => uploadTicketPhoto(...args),
  deleteTicketPhoto: (...args: unknown[]) => deleteTicketPhoto(...args),
}));

/** The test browser has no canvas. The file goes up as it is. */
vi.mock('./compressPhoto', async (importActual) => {
  const actual = await importActual<typeof import('./compressPhoto')>();
  return {
    ...actual,
    compressPhoto: vi.fn(async (file: File) => {
      if (file.name.endsWith('.heic')) {
        throw new actual.UnreadablePhotoError(file.name);
      }
      return { blob: file, mime: 'image/jpeg', ext: 'jpg' };
    }),
  };
});

/** The person answers yes to each question. */
vi.mock('../../store/useConfirm', () => ({
  useConfirm: () => async (): Promise<boolean> => true,
}));

await import('../../i18n');
const { default: PhotosSection } = await import('./PhotosSection');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

const DAMAGE = 'תמונות נזק';
const REPAIR = 'תמונות לאחר תיקון';
const ADD = 'הוספת תמונות';

/**
 * A ticket has many fields that the photos do not read.
 * Thus the helper gives only the fields of a usual ticket, as the other page tests do.
 */
const ticketOf = (over: Partial<Ticket> = {}): Ticket =>
  ({
    k: 'GAR-7', st: 'prog', paid: false, type: 'job', epic: 'service', prio: 'med', pts: 3,
    who: null, job: 'W-7', title: 'טיפול', plate: '12-345-67', car: 'טויוטה',
    customer: 'דנה כהן', amount: 0, done: 0, subtasks: [], due: '-', flags: [], works: [],
    ...over,
  }) as Ticket;

const ticket = (kind?: TicketKind): Ticket => ticketOf(kind === undefined ? {} : { kind });

const photosOf = (stage: PhotoStage, count: number): TicketPhoto[] =>
  Array.from({ length: count }, (_: unknown, index: number): TicketPhoto => ({
    id: `${stage}-${index}`,
    path: `g/GAR-7/${stage}-${index}.jpg`,
    url: `https://example.test/${stage}-${index}.jpg`,
    shareUrl: '',
    caption: '',
    createdAt: '13.12.2026',
    stage,
  }));

const imageFile = (name: string): File => new File(['x'], name, { type: 'image/jpeg' });

interface Rendered {
  onChanged: ReturnType<typeof vi.fn>;
  store: ReturnType<typeof configureStore>;
}

function renderSection(shown: Ticket, photos: TicketPhoto[], canEdit: boolean = true): Rendered {
  const onChanged = vi.fn();
  const store = configureStore({ reducer: { toast, modal } });
  render(
    <Provider store={store}>
      <PhotosSection ticket={shown} photos={photos} onChanged={onChanged} canEdit={canEdit} />
    </Provider>,
  );
  return { onChanged, store };
}

/** Selects files in the file field of one group, as the file dialog does. */
async function pickFiles(fieldLabel: string, files: File[]): Promise<void> {
  const field: HTMLElement = screen.getByLabelText(fieldLabel);
  await act(async (): Promise<void> => {
    fireEvent.change(field, { target: { files } });
  });
}

const addButtons = (): HTMLButtonElement[] =>
  screen.getAllByRole('button', { name: ADD }) as HTMLButtonElement[];

beforeEach((): void => {
  uploadTicketPhoto.mockReset().mockResolvedValue({});
  deleteTicketPhoto.mockReset().mockResolvedValue(undefined);
});

afterEach((): void => {
  cleanup();
});

describe('the photos of a mechanics ticket', () => {
  it('shows one group with no group names', () => {
    renderSection(ticket(TicketKind.Mechanics), photosOf(PhotoStage.Damage, 1));

    expect(screen.queryByText(DAMAGE)).toBeNull();
    expect(screen.queryByText(REPAIR)).toBeNull();
    expect(screen.getByText('1/2')).toBeTruthy();
    expect(addButtons()).toHaveLength(1);
  });

  it('takes no more photos when it holds 2', () => {
    renderSection(ticket(TicketKind.Mechanics), photosOf(PhotoStage.Damage, 2));

    expect(addButtons()[0].disabled).toBe(true);
  });

  it('uploads only as many files as the ticket still takes', async () => {
    const { onChanged } = renderSection(ticket(TicketKind.Mechanics), photosOf(PhotoStage.Damage, 1));

    await pickFiles(ADD, [imageFile('a.jpg'), imageFile('b.jpg'), imageFile('c.jpg')]);

    await waitFor(() => expect(uploadTicketPhoto).toHaveBeenCalledTimes(1));
    expect(uploadTicketPhoto.mock.calls[0][0]).toBe('GAR-7');
    expect(uploadTicketPhoto.mock.calls[0][2]).toEqual({ kind: TicketKind.Mechanics, stage: PhotoStage.Damage });
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
  });

  it('works the same on a ticket from before the kinds existed', () => {
    renderSection(ticket(), photosOf(PhotoStage.Damage, 2));

    expect(screen.getByText('2/2')).toBeTruthy();
    expect(addButtons()[0].disabled).toBe(true);
  });
});

describe('the photos of a body-shop ticket', () => {
  it('shows the damage group and the repair group, each with its own count', () => {
    renderSection(
      ticket(TicketKind.BodyShop),
      [...photosOf(PhotoStage.Damage, 3), ...photosOf(PhotoStage.Repair, 1)],
    );

    expect(screen.getByText(DAMAGE)).toBeTruthy();
    expect(screen.getByText(REPAIR)).toBeTruthy();
    expect(screen.getByText('3/10')).toBeTruthy();
    expect(screen.getByText('1/10')).toBeTruthy();
  });

  it('closes the damage group at 10 photos and keeps the repair group open', () => {
    renderSection(ticket(TicketKind.BodyShop), photosOf(PhotoStage.Damage, 10));

    const [damageButton, repairButton] = addButtons();
    expect(damageButton.disabled).toBe(true);
    expect(repairButton.disabled).toBe(false);
  });

  it('uploads each file to the group of the button that was pressed', async () => {
    renderSection(ticket(TicketKind.BodyShop), []);

    await pickFiles(`${ADD} - ${REPAIR}`, [imageFile('after-1.jpg'), imageFile('after-2.jpg')]);

    await waitFor(() => expect(uploadTicketPhoto).toHaveBeenCalledTimes(2));
    for (const call of uploadTicketPhoto.mock.calls) {
      expect(call[2]).toEqual({ kind: TicketKind.BodyShop, stage: PhotoStage.Repair });
    }
  });

  it('goes on with the next file when the browser cannot read one', async () => {
    const { store } = renderSection(ticket(TicketKind.BodyShop), []);

    await pickFiles(`${ADD} - ${DAMAGE}`, [imageFile('phone.heic'), imageFile('dent.jpg')]);

    await waitFor(() => expect(uploadTicketPhoto).toHaveBeenCalledTimes(1));
    const state = store.getState() as { toast: { items: { kind: string; key?: string }[] } };
    expect(state.toast.items.some((item) => item.key === 'ticket.photoUpload.unreadable')).toBe(true);
  });

  it('stops after the database says that the group is full', async () => {
    uploadTicketPhoto.mockReset().mockRejectedValue(new Error('a ticket may hold at most 10 damage photos'));
    const { store } = renderSection(ticket(TicketKind.BodyShop), []);

    await pickFiles(`${ADD} - ${DAMAGE}`, [imageFile('a.jpg'), imageFile('b.jpg')]);

    await waitFor(() => expect(uploadTicketPhoto).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByRole('status')).toBeNull());
    expect(uploadTicketPhoto).toHaveBeenCalledTimes(1);
    const state = store.getState() as { toast: { items: { key?: string }[] } };
    expect(state.toast.items.some((item) => item.key === 'ticket.photoUpload.stageFull')).toBe(true);
  });
});

describe('the photo viewer', () => {
  it('deletes the photo after the person says yes, and closes', async () => {
    const photos: TicketPhoto[] = photosOf(PhotoStage.Damage, 1);
    const { onChanged } = renderSection(ticket(TicketKind.BodyShop), photos);

    fireEvent.click(document.querySelector('.photo-cell') as HTMLElement);
    await act(async (): Promise<void> => {
      fireEvent.click(screen.getByRole('button', { name: /מחיקה/ }));
    });

    await waitFor(() => expect(deleteTicketPhoto).toHaveBeenCalledWith(photos[0]));
    expect(onChanged).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('has no delete button on a ticket that takes no change', () => {
    renderSection(ticket(TicketKind.BodyShop), photosOf(PhotoStage.Damage, 1), false);

    fireEvent.click(document.querySelector('.photo-cell') as HTMLElement);

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /מחיקה/ })).toBeNull();
  });
});
