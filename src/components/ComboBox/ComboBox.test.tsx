// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState, type ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ComboOption } from './matchOptions';

await import('../../i18n');
const { ComboBox } = await import('./ComboBox');
const { MultiComboBox } = await import('./MultiComboBox');
const { matchOptions } = await import('./matchOptions');

afterEach(cleanup);

const OPTIONS: ComboOption[] = [
  {
    value: 'alon',
    label: 'אלון חלפים',
  },
  {
    value: 'tires',
    label: 'צמיגי הצפון',
  },
  {
    value: 'oil',
    label: 'שמני אלון',
  },
];

const NEW_OPTION: ComboOption = {
  value: 'new',
  label: 'ספק חדש',
};

function SingleHarness({ onChange }: { onChange: (value: string) => void }): ReactElement {
  const [value, setValue] = useState<string>('');

  return (
    <ComboBox
      options={OPTIONS}
      pinned={NEW_OPTION}
      value={value}
      onChange={(next: string) => {
        setValue(next);
        onChange(next);
      }}
    />
  );
}

function MultiHarness(): ReactElement {
  const [values, setValues] = useState<string[]>([]);

  return <MultiComboBox options={OPTIONS} values={values} onChange={setValues} />;
}

describe('matchOptions', () => {
  it('keeps the options whose label contains the text', () => {
    expect(matchOptions(OPTIONS, ' אלון ').map((option) => option.value)).toEqual(['alon', 'oil']);
  });

  it('gives all the options for empty text', () => {
    expect(matchOptions(OPTIONS, '')).toHaveLength(3);
  });
});

describe('ComboBox', () => {
  it('shows only the matches and the pinned option after a pause in the typing', async () => {
    render(<SingleHarness onChange={() => {}} />);

    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'צמיג' } });

    await waitFor(() => expect(screen.queryByRole('option', { name: 'אלון חלפים' })).toBeNull());
    expect(screen.getByRole('option', { name: 'צמיגי הצפון' })).toBeTruthy();
    expect(screen.getByRole('option', { name: 'ספק חדש' })).toBeTruthy();
  });

  it('opens the full list from the arrow button', () => {
    render(<SingleHarness onChange={() => {}} />);

    fireEvent.click(screen.getByRole('button'));

    expect(screen.getAllByRole('option')).toHaveLength(4);
  });

  it('selects the first match with Enter, also before the pause ends', () => {
    const onChange = vi.fn();
    render(<SingleHarness onChange={onChange} />);
    const input: HTMLInputElement = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'שמני' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChange).toHaveBeenCalledWith('oil');
    expect(input.value).toBe('שמני אלון');
    expect(screen.queryByRole('listbox')).toBeNull();
  });

  it('closes only the list on Escape', () => {
    const onDocumentEscape = vi.fn();
    document.addEventListener('keydown', onDocumentEscape);
    render(<SingleHarness onChange={() => {}} />);
    const input: HTMLInputElement = screen.getByRole('combobox');

    fireEvent.click(screen.getByRole('button'));
    fireEvent.keyDown(input, { key: 'Escape' });

    expect(screen.queryByRole('listbox')).toBeNull();
    expect(onDocumentEscape).not.toHaveBeenCalled();
    document.removeEventListener('keydown', onDocumentEscape);
  });

  it('selects the option that the typed text names exactly when the person leaves', () => {
    const onChange = vi.fn();
    render(<SingleHarness onChange={onChange} />);
    const input: HTMLInputElement = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'צמיגי הצפון' } });
    fireEvent.blur(input);

    expect(onChange).toHaveBeenCalledWith('tires');
  });

  it('keeps the selection when the person leaves with text that matches nothing', () => {
    const onChange = vi.fn();
    render(<SingleHarness onChange={onChange} />);
    const input: HTMLInputElement = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'שמני' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.change(input, { target: { value: 'xyz' } });
    fireEvent.blur(input);

    expect(onChange).toHaveBeenLastCalledWith('oil');
    expect(input.value).toBe('שמני אלון');
  });
});

describe('MultiComboBox', () => {
  it('adds a chip for each selected option and removes the last one with Backspace', async () => {
    render(<MultiHarness />);
    const input: HTMLInputElement = screen.getByRole('combobox');

    fireEvent.change(input, { target: { value: 'אלון' } });
    fireEvent.click(await screen.findByRole('option', { name: 'אלון חלפים' }));
    fireEvent.change(input, { target: { value: 'צמיג' } });
    fireEvent.click(await screen.findByRole('option', { name: 'צמיגי הצפון' }));

    expect(screen.getByRole('button', { name: 'הסר את אלון חלפים' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'הסר את צמיגי הצפון' })).toBeTruthy();

    fireEvent.keyDown(input, { key: 'Backspace' });

    expect(screen.queryByRole('button', { name: 'הסר את צמיגי הצפון' })).toBeNull();
    expect(screen.getByRole('button', { name: 'הסר את אלון חלפים' })).toBeTruthy();
  });

  it('removes an option that is selected when the person picks it again', () => {
    render(<MultiHarness />);

    fireEvent.click(screen.getByRole('button', { name: 'הצג את כל האפשרויות' }));
    fireEvent.click(screen.getByRole('option', { name: 'שמני אלון' }));

    expect(screen.getByRole('option', { name: 'שמני אלון' }).getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('option', { name: 'שמני אלון' }));

    expect(screen.getByRole('option', { name: 'שמני אלון' }).getAttribute('aria-selected')).toBe('false');
  });
});
