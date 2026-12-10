/**
 * This file holds the display settings of the accessibility menu.
 * The browser keeps the settings, so they apply again on the next visit.
 * The page reads them only after it loads, because the server render
 * has no access to the browser storage.
 */

import { useEffect, useState } from 'react';

/**
 * The text size that the visitor selects.
 * The value is also the value of the data-text-size attribute in the CSS.
 */
export enum TextSize {
  Normal = 'normal',
  Large = 'large',
  Larger = 'larger',
}

/**
 * A display change that the visitor can set on or off.
 * The value is also a word in the data-display attribute in the CSS.
 */
export enum DisplayOption {
  HighContrast = 'high-contrast',
  Grayscale = 'grayscale',
  HighlightLinks = 'highlight-links',
  ReadableFont = 'readable-font',
}

export interface AccessibilitySettings {
  textSize: TextSize;
  options: DisplayOption[];
}

export const DEFAULT_SETTINGS: AccessibilitySettings = {
  textSize: TextSize.Normal,
  options: [],
};

/**
 * The menu shows the options in this order.
 */
export const DISPLAY_OPTIONS: DisplayOption[] = [
  DisplayOption.HighContrast,
  DisplayOption.Grayscale,
  DisplayOption.HighlightLinks,
  DisplayOption.ReadableFont,
];

const TEXT_SIZES: TextSize[] = [TextSize.Normal, TextSize.Large, TextSize.Larger];

const STORAGE_KEY = 'garagiox-landing-accessibility';

function isTextSize(value: unknown): value is TextSize {
  return TEXT_SIZES.some((size: TextSize) => size === value);
}

function isDisplayOption(value: unknown): value is DisplayOption {
  return DISPLAY_OPTIONS.some((option: DisplayOption) => option === value);
}

/**
 * Returns the next text size in the direction of the step.
 * The size stops at the smallest and at the largest value.
 */
export function changeTextSize(current: TextSize, step: number): TextSize {
  const lastIndex: number = TEXT_SIZES.length - 1;
  const index: number = Math.min(Math.max(TEXT_SIZES.indexOf(current) + step, 0), lastIndex);

  return TEXT_SIZES[index];
}

export function canChangeTextSize(current: TextSize, step: number): boolean {
  return changeTextSize(current, step) !== current;
}

export function toggleOption(settings: AccessibilitySettings, option: DisplayOption): AccessibilitySettings {
  const isOn: boolean = settings.options.includes(option);
  const options: DisplayOption[] = isOn
    ? settings.options.filter((current: DisplayOption) => current !== option)
    : [...settings.options, option];

  return { ...settings, options };
}

/**
 * Reads the settings from the stored text.
 * The stored text can be old or changed by hand.
 * Thus each value that is not known goes back to its default.
 */
export function parseSettings(text: string | null): AccessibilitySettings {
  if (text === null) {
    return DEFAULT_SETTINGS;
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return DEFAULT_SETTINGS;
  }

  if (typeof value !== 'object' || value === null) {
    return DEFAULT_SETTINGS;
  }

  const textSize: TextSize = 'textSize' in value && isTextSize(value.textSize) ? value.textSize : TextSize.Normal;
  const options: DisplayOption[] = 'options' in value && Array.isArray(value.options)
    ? value.options.filter(isDisplayOption)
    : [];

  return { textSize, options };
}

/**
 * The browser can refuse access to the storage, for example in a private window.
 * Then the settings apply only to the open page.
 */
function readStoredSettings(): AccessibilitySettings {
  try {
    return parseSettings(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

function storeSettings(settings: AccessibilitySettings): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /**
     * The settings stay on the open page. No other step is necessary.
     */
  }
}

/**
 * Returns the settings and a function that changes and stores them.
 */
export function useAccessibilitySettings(): [AccessibilitySettings, (settings: AccessibilitySettings) => void] {
  const [settings, setSettings] = useState<AccessibilitySettings>(DEFAULT_SETTINGS);

  useEffect(() => {
    setSettings(readStoredSettings());
  }, []);

  function updateSettings(next: AccessibilitySettings): void {
    setSettings(next);
    storeSettings(next);
  }

  return [settings, updateSettings];
}
