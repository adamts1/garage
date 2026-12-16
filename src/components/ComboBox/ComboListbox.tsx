import { useEffect, type MouseEvent, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import styles from './ComboBox.module.css';
import type { ComboOption } from './matchOptions';
import type { ComboList } from './useComboList';

export interface ComboListboxProps {
  list: ComboList;
  /** The values that show a check mark. */
  selected: readonly string[];
}

/**
 * A mouse down on an option moves the focus away from the input.
 * Then the input closes the list before the click arrives.
 * Thus we keep the focus in the input.
 */
export function keepFocus(event: MouseEvent): void {
  event.preventDefault();
}

/** The open list under a combo box. */
export function ComboListbox({ list, selected }: ComboListboxProps): ReactElement | null {
  const { t } = useTranslation();
  const activeId: string = list.optionId(list.activeIndex);

  /**
   * The keyboard can mark an option below the visible part of the list.
   * Thus we scroll the list to the marked option.
   */
  useEffect(() => {
    if (!list.isOpen) {
      return;
    }

    document.getElementById(activeId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeId, list.isOpen]);

  if (!list.isOpen) {
    return null;
  }

  return (
    <ul id={list.listId} role="listbox" className={styles.list} onMouseDown={keepFocus}>
      {list.shown.length === 0 && (
        <li className={styles.empty}>{t('common.combo.noMatch')}</li>
      )}

      {list.shown.map((option: ComboOption, index: number) => {
        const isSelected: boolean = selected.includes(option.value);
        const isActive: boolean = index === list.activeIndex;

        return (
          <li
            key={option.value}
            id={list.optionId(index)}
            role="option"
            aria-selected={isSelected}
            className={[styles.option, isActive ? styles.active : null].filter(Boolean).join(' ')}
            onMouseEnter={() => list.setActiveIndex(index)}
            onClick={() => list.pick(option)}
          >
            <span className={styles.check} aria-hidden="true">{isSelected ? '✓' : ''}</span>
            {option.label}
          </li>
        );
      })}
    </ul>
  );
}
