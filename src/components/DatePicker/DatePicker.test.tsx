// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../i18n';
import DatePicker from './DatePicker';

afterEach(cleanup);

function open(value: string, onChange: (day: string) => void = vi.fn()): void {
  render(<DatePicker value={value} label="תאריך" onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'תאריך' }));
}

describe('the date picker', () => {
  it('shows the picked day on the button, and no calendar until a press', () => {
    render(<DatePicker value="2026-12-07" label="תאריך" onChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'תאריך' }).textContent).toContain('7.12.2026');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on the month of the picked day, in Hebrew, with the week from Sunday', () => {
    open('2026-12-07');

    expect(screen.getByText('דצמבר 2026')).toBeTruthy();
    expect(screen.getByRole('button', { name: '7.12.2026' }).getAttribute('aria-pressed')).toBe('true');

    /** 29 November 2026 is a Sunday. It is the first day of the first row. */
    const days: HTMLElement[] = screen.getAllByRole('button', { name: /^\d+\.\d+\.\d{4}$/ });
    expect(days[0].getAttribute('aria-label')).toBe('29.11.2026');
    expect(days).toHaveLength(35);
  });

  it('gives the pressed day and closes', () => {
    const onChange = vi.fn();
    open('2026-12-07', onChange);

    fireEvent.click(screen.getByRole('button', { name: '15.12.2026' }));

    expect(onChange).toHaveBeenCalledWith('2026-12-15');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('moves between months without a change of the picked day', () => {
    const onChange = vi.fn();
    open('2026-12-07', onChange);

    fireEvent.click(screen.getByRole('button', { name: 'החודש הבא' }));
    expect(screen.getByText('ינואר 2027')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'החודש הקודם' }));
    fireEvent.click(screen.getByRole('button', { name: 'החודש הקודם' }));
    expect(screen.getByText('נובמבר 2026')).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('closes on the Escape key and on a press outside', () => {
    open('2026-12-07');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'תאריך' }));
    expect(screen.getByRole('dialog')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not open while it is disabled', () => {
    render(<DatePicker value="2026-12-07" label="תאריך" disabled onChange={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'תאריך' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks for a day when none is picked', () => {
    render(<DatePicker value="" label="תאריך" onChange={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'תאריך' }).textContent).toContain('בחירת תאריך');
  });
});
