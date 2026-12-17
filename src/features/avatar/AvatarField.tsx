/**
 * The photo field of a worker form. It shows the chip as it will look after
 * the save: the stored photo, the chosen file, or the initials. The choice
 * stays in the form until the save, like every other field.
 */

import { useRef, type ChangeEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import styles from './AvatarField.module.css';
import {
  KEEP_PHOTO, PhotoChange, releasePhotoDraft, removePhoto, replacePhoto, type PhotoDraft,
} from './photoDraft';

export interface AvatarFieldProps {
  initials: string;
  color: string;
  /** The stored photo of the row. Null for a new row. */
  avatarPath: string | null;
  draft: PhotoDraft;
  onChange: (draft: PhotoDraft) => void;
  disabled?: boolean;
  /** Without the field label, for a table row. */
  compact?: boolean;
  size?: number;
}

/** Whether the chip shows a photo after the save. */
function hasPhoto(draft: PhotoDraft, avatarPath: string | null): boolean {
  if (draft.change === PhotoChange.Replace) {
    return true;
  }

  return draft.change === PhotoChange.Keep && avatarPath !== null;
}

export default function AvatarField({
  initials, color, avatarPath, draft, onChange, disabled = false, compact = false, size = 36,
}: AvatarFieldProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);

  const isPhotoShown: boolean = hasPhoto(draft, avatarPath);
  const storedPath: string | null = draft.change === PhotoChange.Keep ? avatarPath : null;
  const pickLabel: string = t(isPhotoShown ? 'workers.avatar.change' : 'workers.avatar.add');

  const openPicker = (): void => {
    inputRef.current?.click();
  };

  const onFile = (event: ChangeEvent<HTMLInputElement>): void => {
    const file: File | undefined = event.target.files?.[0];
    if (file) {
      releasePhotoDraft(draft);
      onChange(replacePhoto(file));
    }

    /**
     * The same file chosen twice must fire a change event again.
     * Thus the input forgets its value.
     */
    event.target.value = '';
  };

  /**
   * A new row with a chosen file goes back to no photo. A row with a stored
   * photo marks it for removal, also when a new file was chosen over it.
   */
  const removeChoice = (): void => {
    releasePhotoDraft(draft);
    onChange(avatarPath ? removePhoto() : KEEP_PHOTO);
  };

  return (
    <div className={compact ? undefined : styles.field}>
      {!compact && <span className={styles.label}>{t('workers.avatar.field')}</span>}

      <div className={styles.row}>
        <button
          type="button"
          className={styles.chip}
          onClick={openPicker}
          disabled={disabled}
          title={pickLabel}
          aria-label={pickLabel}
        >
          <Avatar initials={initials} color={color} avatarPath={storedPath} previewUrl={draft.previewUrl} size={size} />
        </button>

        <div className={styles.buttons}>
          <Button type="button" size="sm" onClick={openPicker} disabled={disabled}>
            {pickLabel}
          </Button>
          {isPhotoShown && (
            <Button type="button" size="sm" variant="ghostDanger" onClick={removeChoice} disabled={disabled}>
              {t('workers.avatar.remove')}
            </Button>
          )}
        </div>

        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          className={styles.input}
          tabIndex={-1}
          aria-label={t('workers.avatar.field')}
          onChange={onFile}
        />
      </div>
    </div>
  );
}
