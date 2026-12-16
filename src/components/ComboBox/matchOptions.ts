/**
 * One choice in a combo box.
 * The value is the id that the form keeps. The label is the text that the person sees.
 */
export interface ComboOption {
  value: string;
  label: string;
}

/**
 * Gives the options whose label contains the typed text, in their order.
 * The match ignores case and the spaces at the two ends of the text.
 * Empty text gives all the options.
 */
export function matchOptions(options: readonly ComboOption[], query: string): ComboOption[] {
  const needle: string = query.trim().toLowerCase();

  if (!needle) {
    return [...options];
  }

  return options.filter((option) => option.label.toLowerCase().includes(needle));
}

/** Gives the label of the option with this value, or an empty string when no option has it. */
export function labelOf(options: readonly ComboOption[], value: string): string {
  const option: ComboOption | undefined = options.find((candidate) => candidate.value === value);

  return option?.label ?? '';
}
