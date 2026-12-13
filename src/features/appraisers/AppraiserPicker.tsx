import {
  appraiserByPhone, BLANK_APPRAISER, invalidAppraiserFields, pickerAppraisers, recentAppraisers,
  type Appraiser, type AppraiserField, type AppraiserInput, type AppraiserUse,
} from '@garage/shared';
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { Modal } from '../../components/Modal';
import AppraiserFields from './AppraiserFields';
import styles from './appraisers.module.css';
import type { AppraiserList } from './useAppraiserList';

export interface AppraiserPickerProps {
  list: AppraiserList;
  /** The newest sends of the business. The appraisers in them come first. */
  uses: readonly AppraiserUse[];
  onPick: (appraiser: Appraiser) => void;
  onClose: () => void;
}

/** A text that is a phone starts the new form in the phone field, and any other text in the name field. */
function startOfNewAppraiser(typed: string): AppraiserInput {
  const text: string = typed.trim();
  if (/^[0-9+\-\s]+$/.test(text)) {
    return { ...BLANK_APPRAISER, phone: text };
  }

  return { ...BLANK_APPRAISER, name: text };
}

/**
 * The appraiser picker of a body-shop ticket.
 * Before the person types, the recently used appraisers come first. The text
 * then searches the full list by name or by phone. A new appraiser is added
 * here, so the worker does not leave the ticket.
 */
export default function AppraiserPicker({ list, uses, onPick, onClose }: AppraiserPickerProps): ReactNode {
  const { t } = useTranslation();
  const [query, setQuery] = useState<string>('');
  const [draft, setDraft] = useState<AppraiserInput | null>(null);
  const [invalid, setInvalid] = useState<AppraiserField[]>([]);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const shown: Appraiser[] = useMemo(
    (): Appraiser[] => pickerAppraisers(list.appraisers, uses, query),
    [list.appraisers, uses, query],
  );
  /** The first rows are the recently used appraisers only while there is no text. */
  const recentCount: number = useMemo(
    (): number => (query.trim() === '' ? recentAppraisers(list.appraisers, uses).length : 0),
    [list.appraisers, uses, query],
  );

  /** One phone is one appraiser. The form offers the appraiser that has the phone already. */
  const existing: Appraiser | undefined = draft === null ? undefined : appraiserByPhone(list.appraisers, draft.phone);

  const pickExisting = async (appraiser: Appraiser): Promise<void> => {
    /** An appraiser that was switched off comes back when a person selects the appraiser again. */
    if (!appraiser.isActive && !(await list.setActive(appraiser, true))) {
      return;
    }
    onPick({ ...appraiser, isActive: true });
  };

  const saveNew = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    if (draft === null || existing !== undefined) {
      return;
    }

    const missing: AppraiserField[] = invalidAppraiserFields(draft);
    setInvalid(missing);
    if (missing.length > 0) {
      return;
    }

    setIsSaving(true);
    const created: Appraiser | null = await list.create(draft);
    setIsSaving(false);
    if (created !== null) {
      onPick(created);
    }
  };

  if (draft !== null) {
    return (
      <Modal title="appraisers.picker.addNew" onClose={onClose} size="sm">
        <form className={styles.newForm} onSubmit={(event: FormEvent): void => { void saveNew(event); }}>
          <AppraiserFields value={draft} onChange={setDraft} invalid={invalid} isFull={false} />

          {existing !== undefined && (
            <div className={styles.existing} role="status">
              <span>{t('appraisers.picker.existing', { name: existing.name })}</span>
              <Button variant="primary" size="sm" onClick={(): void => { void pickExisting(existing); }}>
                {t('appraisers.picker.chooseExisting', { name: existing.name })}
              </Button>
            </div>
          )}

          <div className={styles.formActions}>
            <Button onClick={(): void => setDraft(null)}>{t('common.cancel')}</Button>
            <Button variant="primary" type="submit" disabled={isSaving || existing !== undefined}>
              {t('appraisers.picker.saveAndChoose')}
            </Button>
          </div>
        </form>
      </Modal>
    );
  }

  return (
    <Modal title="appraisers.picker.title" onClose={onClose} size="sm">
      <input
        className={styles.search}
        type="search"
        autoFocus
        value={query}
        placeholder={t('appraisers.searchPlaceholder')}
        aria-label={t('appraisers.searchPlaceholder')}
        onChange={(event): void => setQuery(event.target.value)}
      />

      <ul className={styles.list}>
        {shown.map((appraiser: Appraiser, index: number): ReactNode => (
          <li key={appraiser.id}>
            {recentCount > 0 && index === 0 && (
              <div className={styles.caption}>{t('appraisers.picker.recent')}</div>
            )}
            {recentCount > 0 && index === recentCount && (
              <div className={styles.caption}>{t('appraisers.picker.all')}</div>
            )}
            <button type="button" className={styles.row} onClick={(): void => onPick(appraiser)}>
              <span className={styles.rowName}>{appraiser.name}</span>
              <span className={styles.rowDetail} dir="ltr">{appraiser.phone}</span>
              {appraiser.insuranceCompany !== null && (
                <span className={styles.rowDetail}>{appraiser.insuranceCompany}</span>
              )}
            </button>
          </li>
        ))}
      </ul>

      {shown.length === 0 && !list.isLoading && (
        <p className={styles.empty}>
          {t(query.trim() === '' ? 'appraisers.picker.emptyList' : 'appraisers.noMatch')}
        </p>
      )}

      <Button
        variant="primary"
        className={styles.addNew}
        onClick={(): void => {
          setInvalid([]);
          setDraft(startOfNewAppraiser(query));
        }}
      >
        {t('appraisers.picker.addNew')}
      </Button>
    </Modal>
  );
}
