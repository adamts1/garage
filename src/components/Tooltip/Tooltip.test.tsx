// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import Tooltip from './Tooltip';

afterEach(cleanup);

describe('Tooltip', () => {
  it('shows the content on hover and hides it when the pointer leaves', () => {
    render(<Tooltip content="more"><button type="button">anchor</button></Tooltip>);
    const anchor: HTMLElement = screen.getByText('anchor');

    expect(screen.queryByRole('tooltip')).toBeNull();

    fireEvent.mouseEnter(anchor.parentElement as HTMLElement);
    expect(screen.getByRole('tooltip').textContent).toBe('more');

    fireEvent.mouseLeave(anchor.parentElement as HTMLElement);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('shows the content on keyboard focus and hides it on Escape', () => {
    render(<Tooltip content="more"><button type="button">anchor</button></Tooltip>);

    fireEvent.focus(screen.getByText('anchor'));
    expect(screen.getByRole('tooltip')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});
