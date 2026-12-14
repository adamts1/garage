// @vitest-environment jsdom
import { TicketKind, type Ticket } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { act, cleanup, render } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The place of the photos on the ticket page.
 * The work on a body-shop ticket starts from the photos of the damage, so that
 * ticket shows them first. A mechanics ticket keeps the page that it has today.
 */

vi.mock('@garage/shared', async (importActual) => {
  const actual = await importActual<typeof import('@garage/shared')>();
  return {
    ...actual,
    listTicketPhotos: vi.fn(async () => []),
    subscribeToTicketPhotos: vi.fn(() => () => {}),
    listWorkDefs: vi.fn(async () => []),
    listItems: vi.fn(async () => []),
    listInvoices: vi.fn(async () => []),
    subscribeToInvoices: vi.fn(() => () => {}),
    updateCustomer: vi.fn(async () => {}),
    subscribeToTable: vi.fn(() => () => {}),
  };
});

await import('../../i18n');
const { default: TicketPage } = await import('./TicketPage');
const { CatalogProvider } = await import('../../features/catalog');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

const PHOTOS_STEP = 'תמונות';
const DETAILS_STEP = 'פרטי לקוח ורכב';

const ticket = (over: Partial<Ticket> = {}): Ticket =>
  ({
    k: 'GAR-7', st: 'prog', paid: false, type: 'job', epic: 'service', prio: 'med', pts: 3,
    who: null, job: 'W-7', title: 'טיפול', plate: '12-345-67', car: 'טויוטה',
    customer: 'דנה כהן', amount: 0, done: 0, subtasks: [], due: '-', flags: [], works: [],
    ...over,
  }) as Ticket;

async function renderPage(shown: Ticket): Promise<void> {
  render(
    <Provider store={configureStore({ reducer: { toast, modal } })}>
      <CatalogProvider>
        <TicketPage
          ticket={shown}
          saveTicket={vi.fn(async (): Promise<void> => {})}
          workers={[]}
          workerChips={{}}
          onBack={(): void => {}}
          onCancelTicket={async (): Promise<void> => {}}
        />
      </CatalogProvider>
    </Provider>,
  );
  await act(async (): Promise<void> => { await Promise.resolve(); });
}

/** The text of each step at the top of the page, in order, without the step number. */
function stepLabels(): string[] {
  const buttons: HTMLElement[] = Array.from(document.querySelectorAll<HTMLElement>('.tp-tabs .tab'));

  return buttons.map((button: HTMLElement): string => {
    const number: string = button.querySelector('.tab-num')?.textContent ?? '';
    return (button.textContent ?? '').slice(number.length).trim();
  });
}

/** True when the photos section comes before the details section on the page. */
function arePhotosBeforeDetails(): boolean {
  const photos: HTMLElement | null = document.getElementById('tp-photos');
  const details: HTMLElement | null = document.getElementById('tp-details');
  if (!photos || !details) {
    throw new Error('the page must have a photos section and a details section');
  }

  return Boolean(photos.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING);
}

afterEach((): void => {
  cleanup();
});

describe('the place of the photos on the ticket page', () => {
  it('is first on a body-shop ticket, with a step for it at the start', async () => {
    await renderPage(ticket({ kind: TicketKind.BodyShop, epic: 'body' }));

    expect(stepLabels()[0]).toBe(PHOTOS_STEP);
    expect(stepLabels()[1]).toBe(DETAILS_STEP);
    expect(arePhotosBeforeDetails()).toBe(true);
    expect(document.querySelectorAll('#tp-photos')).toHaveLength(1);
  });

  it('stays after the works on a mechanics ticket, with no step for it', async () => {
    await renderPage(ticket({ kind: TicketKind.Mechanics }));

    expect(stepLabels()).not.toContain(PHOTOS_STEP);
    expect(stepLabels()[0]).toBe(DETAILS_STEP);
    expect(arePhotosBeforeDetails()).toBe(false);
    expect(document.querySelectorAll('#tp-photos')).toHaveLength(1);
  });

  it('stays as today on a ticket from before the kinds existed', async () => {
    await renderPage(ticket());

    expect(stepLabels()).not.toContain(PHOTOS_STEP);
    expect(arePhotosBeforeDetails()).toBe(false);
  });
});
