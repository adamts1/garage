import { useRef, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import type { FieldIds } from '../Field';
import { fieldStyles } from '../Field/Field';
import { ChevronSide, IconChevron } from '../../icons';
import styles from './ComboBox.module.css';
import { ComboListbox, keepFocus } from './ComboListbox';
import { labelOf, matchOptions, type ComboOption } from './matchOptions';
import { useComboList, type ComboList } from './useComboList';

export interface ComboBoxProps {
  options: readonly ComboOption[];
  /** The value of the selected option. An empty string when nothing is selected. */
  value: string;
  onChange: (value: string) => void;
  /** An option that always shows at the end of the list, for example "a new supplier". */
  pinned?: ComboOption;
  /** i18n key. */
  placeholder?: string;
  /** The id and the aria of the input, from Field. */
  controlProps?: FieldIds['controlProps'];
  /** The drawer puts the focus on this input when it opens. */
  shouldAutofocus?: boolean;
  isInvalid?: boolean;
}

/**
 * Gives the option that the typed text names exactly, if there is one.
 * The person can type the full name and leave the field without a click on the list.
 */
function exactMatch(options: readonly ComboOption[], text: string): ComboOption | undefined {
  const needle: string = text.trim().toLowerCase();

  return matchOptions(options, text).find((option) => option.label.toLowerCase() === needle);
}

/**
 * One choice from a long list.
 * The person types part of the name and selects from the options that match,
 * or opens the full list with the arrow.
 */
export function ComboBox({
  options,
  value,
  onChange,
  pinned,
  placeholder,
  controlProps,
  shouldAutofocus,
  isInvalid,
}: ComboBoxProps): ReactElement {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const allOptions: ComboOption[] = pinned ? [...options, pinned] : [...options];

  const list: ComboList = useComboList({
    options,
    pinned,
    shouldCloseOnPick: true,
    onPick: (option: ComboOption) => onChange(option.value),
  });

  /**
   * The text that the person typed stays only while it selects an option.
   * When the person leaves the field, the text names the selected option again.
   * Empty text clears the selection.
   */
  const leave = (): void => {
    if (list.isFiltering) {
      const named: ComboOption | undefined = exactMatch(allOptions, list.query);

      if (!list.query.trim()) {
        onChange('');
      }

      if (named) {
        onChange(named.value);
      }
    }

    list.close();
  };

  const toggle = (): void => {
    if (list.isOpen) {
      list.close();
      return;
    }

    list.open();
    inputRef.current?.focus();
  };

  const shownText: string = list.isFiltering ? list.query : labelOf(allOptions, value);
  const inputClass: string = [fieldStyles.control, styles.input, isInvalid ? fieldStyles.invalid : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={styles.box}>
      <input
        {...controlProps}
        ref={inputRef}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={list.isOpen}
        aria-controls={list.listId}
        aria-activedescendant={list.isOpen ? list.optionId(list.activeIndex) : undefined}
        data-autofocus={shouldAutofocus ? true : undefined}
        className={inputClass}
        value={shownText}
        placeholder={placeholder ? t(placeholder) : undefined}
        onChange={(event) => list.type(event.target.value)}
        onKeyDown={list.handleKeyDown}
        onBlur={leave}
      />

      <button
        type="button"
        tabIndex={-1}
        className={styles.toggle}
        aria-label={t('common.combo.showAll')}
        onMouseDown={keepFocus}
        onClick={toggle}
      >
        <IconChevron side={ChevronSide.Down} />
      </button>

      <ComboListbox list={list} selected={[value]} />
    </div>
  );
}
