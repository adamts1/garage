import { useId, useState, type KeyboardEvent } from 'react';
import { useDebouncedValue } from '../../lib/useDebouncedValue';
import { matchOptions, type ComboOption } from './matchOptions';

/**
 * The list is on the page, not on the server.
 * Thus a short pause is sufficient: the list does not jump on each letter,
 * and it does not feel slow.
 */
export const COMBO_DEBOUNCE_MS = 150;

export interface UseComboListOptions {
  options: readonly ComboOption[];
  /** An option that always shows at the end of the list, also when the typed text does not match it. */
  pinned?: ComboOption;
  /** A single choice closes the list. A multiple choice keeps it open for the next option. */
  shouldCloseOnPick: boolean;
  onPick: (option: ComboOption) => void;
}

export interface ComboList {
  listId: string;
  isOpen: boolean;
  /** True after the person types. Until then the list shows all the options. */
  isFiltering: boolean;
  query: string;
  shown: ComboOption[];
  activeIndex: number;
  optionId: (index: number) => string;
  setActiveIndex: (index: number) => void;
  type: (text: string) => void;
  open: () => void;
  close: () => void;
  pick: (option: ComboOption) => void;
  handleKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}

/**
 * Keeps the state of the list under a combo box: open or closed,
 * the typed text, the options that match it and the option that the keyboard marks.
 * The single and the multiple combo box use it.
 */
export function useComboList({
  options,
  pinned,
  shouldCloseOnPick,
  onPick,
}: UseComboListOptions): ComboList {
  const listId: string = useId();
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [isFiltering, setIsFiltering] = useState<boolean>(false);
  const [query, setQuery] = useState<string>('');
  const [activeIndex, setActiveIndex] = useState<number>(0);
  const settledQuery: string = useDebouncedValue(query, COMBO_DEBOUNCE_MS);

  const listFor = (text: string): ComboOption[] => {
    const matches: ComboOption[] = isFiltering ? matchOptions(options, text) : [...options];

    if (pinned) {
      matches.push(pinned);
    }

    return matches;
  };

  const shown: ComboOption[] = listFor(settledQuery);
  const clampedIndex: number = Math.min(activeIndex, Math.max(shown.length - 1, 0));

  const type = (text: string): void => {
    setQuery(text);
    setIsFiltering(true);
    setIsOpen(true);
    setActiveIndex(0);
  };

  const open = (): void => {
    setIsOpen(true);
    setActiveIndex(0);
  };

  const close = (): void => {
    setIsOpen(false);
    setIsFiltering(false);
    setQuery('');
  };

  const pick = (option: ComboOption): void => {
    onPick(option);
    setQuery('');
    setIsFiltering(false);
    setActiveIndex(0);

    if (shouldCloseOnPick) {
      setIsOpen(false);
    }
  };

  /**
   * Enter can come before the pause ends.
   * Then the list on the screen is for older text.
   * Thus we take the first option that matches the text in the input now.
   */
  const pickWithKeyboard = (): void => {
    if (query !== settledQuery) {
      const fresh: ComboOption | undefined = listFor(query)[0];

      if (fresh) {
        pick(fresh);
      }

      return;
    }

    const marked: ComboOption | undefined = shown[clampedIndex];

    if (marked) {
      pick(marked);
    }
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();

      if (!isOpen) {
        open();
        return;
      }

      setActiveIndex(Math.min(clampedIndex + 1, shown.length - 1));
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActiveIndex(Math.max(clampedIndex - 1, 0));
      return;
    }

    /**
     * With the list closed, Enter goes to the form, which saves.
     * With the list open, Enter selects the marked option and does not save.
     */
    if (event.key === 'Enter' && isOpen) {
      event.preventDefault();
      pickWithKeyboard();
      return;
    }

    /**
     * The drawer closes on Escape.
     * When the list is open, Escape closes only the list.
     */
    if (event.key === 'Escape' && isOpen) {
      event.preventDefault();
      event.stopPropagation();
      close();
      return;
    }

    if (event.key === 'Tab') {
      setIsOpen(false);
    }
  };

  return {
    listId,
    isOpen,
    isFiltering,
    query,
    shown,
    activeIndex: clampedIndex,
    optionId: (index: number): string => `${listId}-option-${index}`,
    setActiveIndex,
    type,
    open,
    close,
    pick,
    handleKeyDown,
  };
}
