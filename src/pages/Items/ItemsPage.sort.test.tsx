// @vitest-environment jsdom
import type { Item } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { Provider } from 'react-redux';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The stock list opens sorted by quantity, the lowest first.
 * The query returns the rows by code. The screen must not keep that order:
 * the parts that are out of stock are the reason to open this screen, so
 * they come first.
 */

const listItems = vi.fn();

vi.mock('@garage/shared', async (importActual) => {
  const actual = await importActual<typeof import('@garage/shared')>();
  return {
    ...actual,
    listItems: (): Promise<Item[]> => listItems(),
    subscribeToTable: vi.fn(() => () => {}),
  };
});

await import('../../i18n');
const { default: ItemsPage } = await import('./ItemsPage');
const { default: modal } = await import('../../store/modalSlice');
const { default: toast } = await import('../../store/toastSlice');

const ITEMS_BY_CODE: Item[] = [
  { id: '1', sku: 'A-100', name: 'מסנן שמן', price: 40, stock: 7 },
  { id: '2', sku: 'B-200', name: 'רפידות בלם', price: 180, stock: 0 },
  { id: '3', sku: 'C-300', name: 'מצת', price: 25, stock: 3 },
];

const renderPage = (): void => {
  const store = configureStore({ reducer: { toast, modal } });
  render(
    <Provider store={store}>
      <MemoryRouter>
        <ItemsPage />
      </MemoryRouter>
    </Provider>,
  );
};

const readNameColumn = (): string[] => {
  const rows = screen.getAllByRole('row').slice(1);
  return rows.map((row) => row.querySelectorAll('td')[1]?.textContent ?? '');
};

afterEach(() => {
  cleanup();
  listItems.mockReset();
});

describe('ItemsPage default sort', () => {
  it('shows the lowest quantity first, whatever order the query returns', async () => {
    listItems.mockResolvedValue(ITEMS_BY_CODE);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('מצת')).toBeTruthy();
    });

    expect(readNameColumn()).toEqual(['רפידות בלם', 'מצת', 'מסנן שמן']);
  });

  it('marks the quantity header as the sorted column', async () => {
    listItems.mockResolvedValue(ITEMS_BY_CODE);
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('מצת')).toBeTruthy();
    });

    const header = screen.getByRole('button', { name: /מלאי/ });
    expect(header.getAttribute('aria-sort')).toBe('ascending');
  });
});
