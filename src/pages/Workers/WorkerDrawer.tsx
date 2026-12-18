import { suggestInitials, type GarageRole, type Staff } from '@garage/shared';
import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../components/Button';
import { SelectField, TextField } from '../../components/Field';
import Modal from '../../components/Modal/Modal';
import AvatarField from '../../features/avatar/AvatarField';
import { KEEP_PHOTO, releasePhotoDraft, type PhotoDraft } from '../../features/avatar/photoDraft';
import ColorPicker from './ColorPicker';
import { blankStaff, toDraft, type StaffDraft, type WorkerEditDraft } from './useWorkers';
import styles from './WorkerDrawer.module.css';

/** The id that joins the save button in the footer to the form in the body. */
const FORM_ID = 'worker-drawer-form';

/** The shortest password that the manage-staff function accepts. */
const MIN_PASSWORD_LENGTH = 8;

export interface WorkerDrawerProps {
  /** The worker to edit. Null for a new worker. */
  worker: Staff | null;
  isSaving: boolean;
  /** Returns true when the worker is saved. */
  onCreate: (draft: StaffDraft, photo: PhotoDraft) => Promise<boolean>;
  /** Returns true when the worker is saved. */
  onUpdate: (worker: Staff, draft: WorkerEditDraft, photo: PhotoDraft) => Promise<boolean>;
  onClose: () => void;
}

/** The select gives a string. Only the two roles of the app go into the form. */
function isGarageRole(value: string): value is GarageRole {
  return value === 'admin' || value === 'member';
}

/** The form starts empty for a new worker, and from the row for an edit. */
function initialDraft(worker: Staff | null): StaffDraft {
  if (!worker) {
    return blankStaff;
  }

  return {
    ...blankStaff,
    ...toDraft(worker),
    email: worker.email ?? '',
  };
}

/** A new worker needs a login. An edit needs only a name. */
function canSaveDraft(draft: StaffDraft, isNew: boolean): boolean {
  if (!draft.name.trim()) {
    return false;
  }

  if (!isNew) {
    return true;
  }

  return draft.email.trim() !== '' && draft.password.length >= MIN_PASSWORD_LENGTH;
}

/**
 * The form of one worker, in the side drawer like the other forms of the app.
 * The same drawer adds a worker and edits a worker.
 *
 * The email and the role are not edited here. The email is the login and
 * belongs to the auth system. The role has its own control in the list,
 * because the function refuses some changes of role.
 */
export default function WorkerDrawer({ worker, isSaving, onCreate, onUpdate, onClose }: WorkerDrawerProps) {
  const { t } = useTranslation();
  const isNew: boolean = worker === null;
  const [draft, setDraft] = useState<StaffDraft>(() => initialDraft(worker));

  /**
   * The photo is a field of the form like the name.
   * The drawer keeps the choice, and the save writes it.
   */
  const [photo, setPhoto] = useState<PhotoDraft>(KEEP_PHOTO);

  const isSaveEnabled: boolean = !isSaving && canSaveDraft(draft, isNew);
  const chipInitials: string = draft.initials.trim() || suggestInitials(draft.name) || '—';

  const setValue = <Key extends keyof StaffDraft>(key: Key, value: StaffDraft[Key]): void => {
    setDraft((previous: StaffDraft): StaffDraft => ({ ...previous, [key]: value }));
  };

  const setRole = (value: string): void => {
    if (isGarageRole(value)) {
      setValue('role', value);
    }
  };

  /**
   * The preview of a chosen file holds memory in the browser.
   * Thus each way out of the drawer releases it.
   */
  const close = (): void => {
    releasePhotoDraft(photo);
    onClose();
  };

  const save = async (): Promise<void> => {
    if (!isSaveEnabled) {
      return;
    }

    const isSaved: boolean = worker
      ? await onUpdate(worker, { name: draft.name, initials: draft.initials, color: draft.color }, photo)
      : await onCreate(draft, photo);

    if (isSaved) {
      close();
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    void save();
  };

  return (
    <Modal
      title={isNew ? 'workers.add' : 'workers.editTitle'}
      titleValues={isNew ? undefined : { name: worker?.name ?? '' }}
      variant="drawer"
      onClose={close}
      actions={
        <>
          <Button variant="primary" type="submit" form={FORM_ID} disabled={!isSaveEnabled}>
            {t('common.save')}
          </Button>
          <Button onClick={close}>{t('common.cancel')}</Button>
        </>
      }
    >
      <form id={FORM_ID} className={styles.body} onSubmit={submit}>
        {/**
          * The chip at the top shows the worker as the board shows them:
          * the photo, or the colour and the initials.
          */}
        <AvatarField
          size={56}
          initials={chipInitials}
          color={draft.color}
          avatarPath={worker?.avatarPath ?? null}
          draft={photo}
          onChange={setPhoto}
          disabled={isSaving}
        />

        <TextField
          dense
          label="workers.fields.name"
          required
          autoFocus
          value={draft.name}
          onChange={(event): void => setValue('name', event.target.value)}
        />

        <TextField
          dense
          label="workers.fields.email"
          type="email"
          required={isNew}
          disabled={!isNew}
          value={draft.email}
          onChange={(event): void => setValue('email', event.target.value)}
        />

        {isNew && (
          <>
            {/**
              * The admin gives the password to the worker in person.
              * The app sends no email.
              */}
            <TextField
              dense
              label="workers.fields.password"
              type="password"
              required
              hint="workers.passwordHint"
              value={draft.password}
              onChange={(event): void => setValue('password', event.target.value)}
            />
            <SelectField
              dense
              label="workers.fields.role"
              value={draft.role}
              onChange={(event): void => setRole(event.target.value)}
            >
              <option value="member">{t('workers.roles.member')}</option>
              <option value="admin">{t('workers.roles.admin')}</option>
            </SelectField>
          </>
        )}

        <TextField
          dense
          label="workers.fields.initials"
          placeholder={suggestInitials(draft.name)}
          value={draft.initials}
          onChange={(event): void => setValue('initials', event.target.value)}
        />

        <div className={styles.colorField}>
          <span className={styles.colorLabel}>{t('workers.fields.color')}</span>
          <ColorPicker
            value={draft.color}
            label={t('workers.fields.color')}
            isDisabled={isSaving}
            onChange={(color: string): void => setValue('color', color)}
          />
        </div>
      </form>
    </Modal>
  );
}
