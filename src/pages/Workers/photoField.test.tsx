// @vitest-environment jsdom
import type { Staff, Worker } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The form of a worker is in a side drawer, like the other forms of the app.
 * The photo is a field of that form. A new worker gets the chosen file after
 * the row exists. An edit writes the choice with the save, and a removal
 * reaches the storage only on save.
 */

const listStaff = vi.fn();
const createStaff = vi.fn();
const updateWorker = vi.fn();
const uploadWorkerAvatar = vi.fn();
const removeWorkerAvatar = vi.fn();

vi.mock('@garage/shared', async (importActual) => {
  const actual = await importActual<typeof import('@garage/shared')>();
  return {
    ...actual,
    isGarageAdmin: () => true,
    getCurrentUserId: () => 'user-me',
    getCurrentGarage: () => ({ id: 'garage-1', name: 'מוסך' }),
    listStaff: () => listStaff(),
    createStaff: (...args: unknown[]) => createStaff(...args),
    updateWorker: (...args: unknown[]) => updateWorker(...args),
    uploadWorkerAvatar: (...args: unknown[]) => uploadWorkerAvatar(...args),
    removeWorkerAvatar: (...args: unknown[]) => removeWorkerAvatar(...args),
    subscribeToTable: vi.fn(() => () => {}),
  };
});

const SQUARE = { data: new Blob(['x']), mime: 'image/webp' };
vi.mock('../../features/avatar/resizeAvatar', () => ({
  resizeAvatar: vi.fn(async () => SQUARE),
}));

await import('../../i18n');
const { default: WorkersPage } = await import('./WorkersPage');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

const staff = (over: Partial<Staff>): Staff =>
  ({
    id: 'x', code: 'x', name: 'x', initials: 'XX', color: '#3e5c76',
    position: 1, active: true, userId: null, email: null, role: 'member',
    avatarPath: null, avatarUpdatedAt: null,
    ...over,
  }) as Staff;

const TEAM: Staff[] = [
  staff({ id: '1', code: 'me', name: 'אדם', initials: 'אד', userId: 'user-me', email: 'me@x.com', role: 'admin' }),
  staff({
    id: '2', code: 'dani', name: 'דני כהן', initials: 'דכ', userId: 'user-dani', email: 'dani@x.com',
    position: 2, avatarPath: 'garage-1/2.webp', avatarUpdatedAt: '2026-12-17T10:00:00Z',
  }),
];

const NEW_WORKER: Worker = {
  id: 'new-1', code: 'noa', name: 'נועה', initials: 'נו', color: '#3e5c76',
  position: 3, active: true, userId: 'user-noa', avatarPath: null, avatarUpdatedAt: null,
};

const renderPage = async (): Promise<void> => {
  const store = configureStore({ reducer: { toast, modal } });
  render(
    <Provider store={store}>
      <MemoryRouter>
        <WorkersPage />
      </MemoryRouter>
    </Provider>,
  );
  await act(async () => { await Promise.resolve(); });
};

const chooseFile = async (): Promise<File> => {
  const file = new File(['img'], 'noa.jpg', { type: 'image/jpeg' });
  const input = screen.getByLabelText('תמונה') as HTMLInputElement;
  await act(async () => {
    fireEvent.change(input, { target: { files: [file] } });
  });
  return file;
};

const typeInto = (label: string, value: string): void => {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
};

beforeEach(() => {
  listStaff.mockReset().mockResolvedValue(TEAM);
  createStaff.mockReset().mockResolvedValue(NEW_WORKER);
  updateWorker.mockReset().mockResolvedValue(undefined);
  uploadWorkerAvatar.mockReset().mockResolvedValue({ path: 'garage-1/new-1.webp', updatedAt: 'now' });
  removeWorkerAvatar.mockReset().mockResolvedValue(undefined);
});

afterEach(cleanup);

describe('the photo field of the add drawer', () => {
  it('uploads the chosen file for the new row, after the row exists', async () => {
    await renderPage();
    fireEvent.click(screen.getByText('הוסף עובד'));

    typeInto('שם מלא', 'נועה');
    typeInto('דוא״ל להתחברות', 'noa@x.com');
    typeInto('סיסמה', 'password123');
    await chooseFile();

    /* The chip now offers a change and a removal: the file is in the form. */
    expect(screen.getAllByText('החלף תמונה').length).toBeGreaterThan(0);

    await act(async () => {
      fireEvent.click(screen.getByText('שמור'));
    });

    expect(createStaff).toHaveBeenCalledTimes(1);
    expect(uploadWorkerAvatar).toHaveBeenCalledWith(NEW_WORKER, 'garage-1', SQUARE);
    expect(createStaff.mock.invocationCallOrder[0]).toBeLessThan(uploadWorkerAvatar.mock.invocationCallOrder[0]);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('uploads nothing when no file was chosen', async () => {
    await renderPage();
    fireEvent.click(screen.getByText('הוסף עובד'));

    typeInto('שם מלא', 'נועה');
    typeInto('דוא״ל להתחברות', 'noa@x.com');
    typeInto('סיסמה', 'password123');

    await act(async () => {
      fireEvent.click(screen.getByText('שמור'));
    });

    expect(createStaff).toHaveBeenCalledTimes(1);
    expect(uploadWorkerAvatar).not.toHaveBeenCalled();
  });
});

describe('the photo field of the edit drawer', () => {
  it('removes the stored photo with the save, not before', async () => {
    await renderPage();

    const editButtons = screen.getAllByText('ערוך');
    fireEvent.click(editButtons[1]);

    fireEvent.click(screen.getByText('הסר תמונה'));
    expect(removeWorkerAvatar).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(screen.getByText('שמור'));
    });

    expect(updateWorker).toHaveBeenCalledTimes(1);
    expect(removeWorkerAvatar).toHaveBeenCalledWith(TEAM[1], 'garage-1');
  });

  it('replaces the photo with the save', async () => {
    await renderPage();

    fireEvent.click(screen.getAllByText('ערוך')[1]);
    await chooseFile();

    await act(async () => {
      fireEvent.click(screen.getByText('שמור'));
    });

    expect(uploadWorkerAvatar).toHaveBeenCalledWith(TEAM[1], 'garage-1', SQUARE);
    expect(removeWorkerAvatar).not.toHaveBeenCalled();
  });

  it('writes no photo when the edit is cancelled', async () => {
    await renderPage();

    fireEvent.click(screen.getAllByText('ערוך')[1]);
    fireEvent.click(screen.getByText('הסר תמונה'));
    fireEvent.click(screen.getByText('ביטול'));

    expect(removeWorkerAvatar).not.toHaveBeenCalled();
    expect(updateWorker).not.toHaveBeenCalled();
  });
});

describe('the drawer of the staff screen', () => {
  it('opens with the values of the row on a click of the row', async () => {
    await renderPage();

    fireEvent.click(screen.getByText('דני כהן'));

    expect(screen.getByRole('dialog')).toBeTruthy();
    expect(screen.getByDisplayValue('דני כהן')).toBeTruthy();
    expect(screen.getByDisplayValue('dani@x.com')).toHaveProperty('disabled', true);
  });

  it('stays closed when the role menu or the retire button of a row is used', async () => {
    await renderPage();

    fireEvent.click(screen.getByLabelText('תפקיד'));
    await act(async () => {
      fireEvent.click(screen.getAllByText('השבת')[1]);
    });

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the drawer open when the save fails', async () => {
    updateWorker.mockRejectedValueOnce(new Error('no'));
    await renderPage();

    fireEvent.click(screen.getAllByText('ערוך')[1]);
    await act(async () => {
      fireEvent.click(screen.getByText('שמור'));
    });

    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
