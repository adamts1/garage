import { useRef, type KeyboardEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronSide, IconChevron } from '../../icons';
import styles from './ComboBox.module.css';
import { ComboListbox, keepFocus } from './ComboListbox';
import { labelOf, type ComboOption } from './matchOptions';
import { useComboList, type ComboList } from './useComboList';

export interface MultiComboBoxProps {
  options: readonly ComboOption[];
  /** The values of the selected options. An empty array when nothing is selected. */
  values: readonly string[];
  onChange: (values: string[]) => void;
  /** i18n key. It shows when nothing is selected. */
  placeholder?: string;
  /** The id that the label of the filter points to. */
  inputId?: string;
}

/** Adds the value when it is not in the list, and removes it when it is. */
export function toggleValue(values: readonly string[], value: string): string[] {
  if (values.includes(value)) {
    return values.filter((candidate) => candidate !== value);
  }

  return [...values, value];
}

/**
 * Some choices from a long list, for a filter.
 * Each selected option shows as a chip with a button that removes it.
 * The person types part of a name and selects from the options that match.
 */
export function MultiComboBox({
  options,
  values,
  onChange,
  placeholder,
  inputId,
}: MultiComboBoxProps): ReactElement {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  const list: ComboList = useComboList({
    options,
    shouldCloseOnPick: false,
    onPick: (option: ComboOption) => onChange(toggleValue(values, option.value)),
  });

  const remove = (value: string): void => {
    onChange(values.filter((candidate) => candidate !== value));
  };

  /**
   * Backspace in an empty input removes the last chip.
   * This is how the person removes a choice without the mouse.
   */
  const handleKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    const lastValue: string | undefined = values[values.length - 1];

    if (event.key === 'Backspace' && list.query === '' && lastValue !== undefined) {
      remove(lastValue);
      return;
    }

    list.handleKeyDown(event);
  };

  const toggle = (): void => {
    if (list.isOpen) {
      list.close();
      return;
    }

    list.open();
    inputRef.current?.focus();
  };

  const shouldShowPlaceholder: boolean = values.length === 0 && Boolean(placeholder);

  return (
    <div className={`${styles.box} ${styles.multiBox}`} onClick={() => inputRef.current?.focus()}>
      {values.map((value: string) => (
        <span key={value} className={styles.chip}>
          {labelOf(options, value) || '-'}
          <button
            type="button"
            className={styles.chipRemove}
            aria-label={t('common.combo.remove', { label: labelOf(options, value) })}
            onMouseDown={keepFocus}
            onClick={(event) => {
              event.stopPropagation();
              remove(value);
            }}
          >
            ✕
          </button>
        </span>
      ))}

      <input
        id={inputId}
        ref={inputRef}
        type="text"
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-expanded={list.isOpen}
        aria-controls={list.listId}
        aria-activedescendant={list.isOpen ? list.optionId(list.activeIndex) : undefined}
        className={styles.multiInput}
        value={list.query}
        placeholder={shouldShowPlaceholder && placeholder ? t(placeholder) : undefined}
        onChange={(event) => list.type(event.target.value)}
        onKeyDown={handleKeyDown}
        onBlur={list.close}
      />

      <button
        type="button"
        tabIndex={-1}
        className={styles.toggle}
        aria-label={t('common.combo.showAll')}
        onMouseDown={keepFocus}
        onClick={(event) => {
          event.stopPropagation();
          toggle();
        }}
      >
        <IconChevron side={ChevronSide.Down} />
      </button>

      <ComboListbox list={list} selected={values} />
    </div>
  );
}
