import { describe, expect, it } from 'vitest';
import {
  changeTextSize,
  DEFAULT_SETTINGS,
  DisplayOption,
  parseSettings,
  TextSize,
  toggleOption,
} from './accessibility';

describe('accessibility settings', () => {
  it('stops the text size at the smallest and at the largest value', () => {
    expect(changeTextSize(TextSize.Normal, 1)).toBe(TextSize.Large);
    expect(changeTextSize(TextSize.Larger, 1)).toBe(TextSize.Larger);
    expect(changeTextSize(TextSize.Normal, -1)).toBe(TextSize.Normal);
  });

  it('sets an option on and then off', () => {
    const withContrast = toggleOption(DEFAULT_SETTINGS, DisplayOption.HighContrast);
    expect(withContrast.options).toEqual([DisplayOption.HighContrast]);
    expect(toggleOption(withContrast, DisplayOption.HighContrast).options).toEqual([]);
  });

  it('reads stored settings and drops each value that is not known', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('not json')).toEqual(DEFAULT_SETTINGS);
    expect(parseSettings('{"textSize":"huge","options":["grayscale","blink"]}')).toEqual({
      textSize: TextSize.Normal,
      options: [DisplayOption.Grayscale],
    });
  });
});
