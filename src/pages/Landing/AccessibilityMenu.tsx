/**
 * The accessibility menu of the landing page.
 * A fixed button opens a panel. In the panel the visitor changes the text size
 * and sets display options on or off. The page applies the settings.
 */

import { useEffect, useRef, useState, type ReactElement } from 'react';
import {
  canChangeTextSize,
  changeTextSize,
  DEFAULT_SETTINGS,
  DISPLAY_OPTIONS,
  toggleOption,
  type AccessibilitySettings,
  type DisplayOption,
} from './accessibility';
import type { LandingCopy } from './copy';
import { ACCESSIBILITY_ICON } from './icons';
import styles from './landing.module.css';

interface AccessibilityMenuProps {
  copy: LandingCopy['accessibility'];
  settings: AccessibilitySettings;
  onChange: (settings: AccessibilitySettings) => void;
}

const PANEL_ID = 'accessibility-menu';
const TITLE_ID = 'accessibility-menu-title';

export default function AccessibilityMenu({ copy, settings, onChange }: AccessibilityMenuProps): ReactElement {
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  /**
   * When the panel opens, the focus goes into it, so a keyboard user continues there.
   * The Escape key closes the panel and gives the focus back to the button.
   */
  useEffect(() => {
    if (!isOpen) {
      return undefined;
    }

    panelRef.current?.focus();

    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') {
        setIsOpen(false);
        toggleRef.current?.focus();
      }
    }

    document.addEventListener('keydown', closeOnEscape);
    return () => document.removeEventListener('keydown', closeOnEscape);
  }, [isOpen]);

  function closeMenu(): void {
    setIsOpen(false);
    toggleRef.current?.focus();
  }

  function changeSize(step: number): void {
    onChange({
      ...settings,
      textSize: changeTextSize(settings.textSize, step),
    });
  }

  return (
    <>
      <button
        ref={toggleRef}
        type="button"
        className={styles.accessibilityToggle}
        aria-label={copy.open}
        aria-expanded={isOpen}
        aria-controls={PANEL_ID}
        onClick={() => setIsOpen(!isOpen)}
      >
        {ACCESSIBILITY_ICON}
      </button>

      <div
        ref={panelRef}
        id={PANEL_ID}
        role="dialog"
        aria-labelledby={TITLE_ID}
        tabIndex={-1}
        hidden={!isOpen}
        className={styles.accessibilityPanel}
      >
        <div className={styles.accessibilityHead}>
          <h2 id={TITLE_ID}>{copy.title}</h2>
          <button type="button" className={styles.accessibilityClose} onClick={closeMenu}>
            {copy.close}
          </button>
        </div>

        <div className={styles.accessibilityOptions}>
          <button type="button" disabled={!canChangeTextSize(settings.textSize, 1)} onClick={() => changeSize(1)}>
            {copy.textLarger}
          </button>
          <button type="button" disabled={!canChangeTextSize(settings.textSize, -1)} onClick={() => changeSize(-1)}>
            {copy.textSmaller}
          </button>

          {DISPLAY_OPTIONS.map((option: DisplayOption) => (
            <button
              key={option}
              type="button"
              aria-pressed={settings.options.includes(option)}
              onClick={() => onChange(toggleOption(settings, option))}
            >
              {copy.options[option]}
            </button>
          ))}
        </div>

        <div className={styles.accessibilityFoot}>
          <button type="button" onClick={() => onChange(DEFAULT_SETTINGS)}>{copy.reset}</button>
          <a href={copy.statementUrl}>{copy.statement}</a>
        </div>
      </div>
    </>
  );
}
