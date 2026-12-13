// @vitest-environment jsdom
import { setCurrentGarage, type GarageModules } from '@garage/shared';
import { configureStore } from '@reduxjs/toolkit';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Provider } from 'react-redux';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * The page is not configured, so it reads nothing from the database.
 * These tests are about the question that comes before the form.
 */
vi.mock('../../lib/supabase', () => ({ isConfigured: false }));

await import('../../i18n');
const { default: NewTicketPage } = await import('./NewTicketPage');
const { default: toast } = await import('../../store/toastSlice');
const { default: modal } = await import('../../store/modalSlice');

const QUESTION = 'איזה כרטיס לפתוח?';
const FORM_TITLE = 'כרטיס עבודה חדש';

function signInBusiness(modules: GarageModules): void {
  setCurrentGarage({
    id: 'g1',
    name: 'מוסך הבדיקה',
    role: 'admin',
    modules,
  });
}

function renderPage(onCancel: () => void = vi.fn()): void {
  render(
    <Provider store={configureStore({ reducer: { toast, modal } })}>
      <NewTicketPage
        tickets={[]}
        setTickets={vi.fn()}
        workers={[]}
        onDone={vi.fn()}
        onCancel={onCancel}
      />
    </Provider>,
  );
}

afterEach((): void => {
  cleanup();
  setCurrentGarage(null);
});

describe('the question before a new ticket', () => {
  it('does not show in a business with mechanics only', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: false });
    renderPage();

    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.getByText(FORM_TITLE)).toBeTruthy();
    expect(screen.queryByText('החלפה')).toBeNull();
  });

  it('does not show in a business with a body shop only', () => {
    signInBusiness({ hasMechanics: false, hasBodyShop: true });
    renderPage();

    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.getByText(FORM_TITLE)).toBeTruthy();
  });

  it('comes first in a business with both modules, and then the form opens', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    renderPage();

    expect(screen.getByText(QUESTION)).toBeTruthy();
    expect(screen.queryByText(FORM_TITLE)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'פחחות' }));

    expect(screen.queryByText(QUESTION)).toBeNull();
    expect(screen.getByText(FORM_TITLE)).toBeTruthy();
  });

  it('goes back to the question when the person changes the kind', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    renderPage();
    fireEvent.click(screen.getByRole('button', { name: 'מכונאות' }));

    fireEvent.click(screen.getByText('החלפה'));

    expect(screen.getByText(QUESTION)).toBeTruthy();
  });

  it('lets the person leave from the question', () => {
    signInBusiness({ hasMechanics: true, hasBodyShop: true });
    const onCancel = vi.fn();
    renderPage(onCancel);

    fireEvent.click(screen.getByRole('button', { name: /חזרה ללוח/ }));

    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
