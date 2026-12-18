import {
  getCurrentUserId, isGarageAdmin, type GarageRole, type Staff, type Worker,
} from '@garage/shared';
import { useState, type MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { Avatar } from '../../components/Avatar';
import { Button } from '../../components/Button';
import { PageHeader } from '../../components/PageHeader';
import { CellSelect, RowActions, Table, type Column } from '../../components/Table';
import type { PhotoDraft } from '../../features/avatar/photoDraft';
import { useAvatarUpload } from '../../features/avatar/useAvatarUpload';
import WorkerDrawer from './WorkerDrawer';
import styles from './WorkersPage.module.css';
import { useWorkers, type StaffDraft, type WorkerEditDraft } from './useWorkers';

/**
 * A control inside a row does its own work.
 * A click on the rest of the row opens the drawer.
 */
function keepClickInCell(event: MouseEvent): void {
  event.stopPropagation();
}

/* The garage's people — the same people who sign in. There is no separate
   notion of a mechanic any more: adding somebody here creates their account,
   their membership and their board chip together.

   Admin only, and not merely by hiding the button: the whole page is theirs. It
   shows every colleague's email and role, and it is the one place a role can be
   changed. */
export default function WorkersPage() {
  const { t } = useTranslation();
  const { rows, activeCount, busy, create, update, toggleActive, setRole } = useWorkers();
  const avatarUpload = useAvatarUpload();

  /**
   * The drawer adds a worker when no worker is open in it.
   * Like the other forms of the app, the form is in a side drawer and not in the list.
   */
  const [isDrawerOpen, setIsDrawerOpen] = useState<boolean>(false);
  const [openedWorker, setOpenedWorker] = useState<Staff | null>(null);

  const isSaving: boolean = busy || avatarUpload.busy;

  /* Which row is the person reading the screen. Their own role is shown but not
     offered: see the role column below. */
  const meId = getCurrentUserId();

  /* A hidden nav item is still a typeable address, and this page reads other
     people's email addresses. The redirect is the boundary; the missing link is
     the courtesy. */
  if (!isGarageAdmin()) return <Navigate to="/" replace />;

  const openNew = (): void => {
    setOpenedWorker(null);
    setIsDrawerOpen(true);
  };

  const openWorker = (worker: Staff): void => {
    setOpenedWorker(worker);
    setIsDrawerOpen(true);
  };

  const closeDrawer = (): void => {
    setIsDrawerOpen(false);
    setOpenedWorker(null);
  };

  /**
   * The row comes first, because the photo needs its id. A photo that fails
   * to upload does not undo the new worker: the error shows, the drawer closes,
   * and the photo can be added from the row.
   */
  const createWorker = async (draft: StaffDraft, photo: PhotoDraft): Promise<boolean> => {
    const worker: Worker | null = await create(draft);
    if (!worker) {
      return false;
    }

    await avatarUpload.apply(worker, photo);
    return true;
  };

  const updateWorker = async (worker: Staff, draft: WorkerEditDraft, photo: PhotoDraft): Promise<boolean> => {
    const isRowSaved: boolean = await update(worker.id, draft);
    if (!isRowSaved) {
      return false;
    }

    await avatarUpload.apply(worker, photo);
    return true;
  };

  const columns: Column<Staff>[] = [
    {
      key: 'name',
      header: 'workers.fields.name',
      sortValue: (w) => w.name,
      render: (w) => (
        <div className={styles.person}>
          <Avatar color={w.color} initials={w.initials} avatarPath={w.avatarPath} size={32} />
          <span className={w.active ? undefined : styles.retired}>{w.name}</span>
        </div>
      ),
    },
    {
      key: 'email',
      header: 'workers.fields.email',
      sortValue: (w) => w.email ?? '',
      cellClassName: styles.muted,
      /* Not editable. Changing an address means changing a login, which belongs
         to the auth system rather than to a table this screen writes. */
      render: (w) => w.email ?? t('workers.noAccount'),
    },
    {
      key: 'role',
      header: 'workers.fields.role',
      width: 150,
      sortValue: (w) => w.role ?? '',
      /* Changed here, but written by the function — which refuses to remove the
         garage's last admin, because nothing in the app could appoint another.

         Your own row is text, not a menu. The only self-change an admin could
         make is a demotion, and that is a door that locks behind them: the
         moment they become a member this page redirects, so they cannot take
         the role back. Someone else does it, or nobody does. */
      render: (w) =>
        !w.userId || !w.role ? (
          <span className={styles.muted}>{t('common.none')}</span>
        ) : w.userId === meId ? (
          <span className={styles.selfRole} title={t('workers.roleSelfLocked')}>
            {t(`workers.roles.${w.role}`)}
            <span className={styles.selfTag}>{t('workers.you')}</span>
          </span>
        ) : (
          <CellSelect
            value={w.role}
            onClick={keepClickInCell}
            disabled={busy}
            aria-label={t('workers.fields.role')}
            onChange={(e) => void setRole(w, e.target.value as GarageRole)}
          >
            <option value="member">{t('workers.roles.member')}</option>
            <option value="admin">{t('workers.roles.admin')}</option>
          </CellSelect>
        ),
    },
    {
      key: 'color',
      header: 'workers.fields.color',
      width: 190,
      render: (w) => <span className={styles.swatch} style={{ background: w.color }} aria-hidden="true" />,
    },
    {
      key: 'actions',
      width: 190,
      render: (w) => (
        <RowActions>
          <Button
            size="sm"
            onClick={(event: MouseEvent): void => {
              keepClickInCell(event);
              openWorker(w);
            }}
          >
            {t('common.edit')}
          </Button>
          {/* Retiring is the only way out, and it is reversible: it takes
              the person off the board AND out of the garage, while every
              ticket they closed keeps their name. */}
          <Button
            size="sm"
            onClick={(event: MouseEvent): void => {
              keepClickInCell(event);
              void toggleActive(w);
            }}
          >
            {t(w.active ? 'workers.retire' : 'workers.reactivate')}
          </Button>
        </RowActions>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="workers.title"
        count={activeCount}
        actions={
          <Button variant="primary" onClick={openNew}>
            {t('workers.add')}
          </Button>
        }
      />

      <p className={styles.hint}>{t('workers.hint')}</p>

      <Table
        columns={columns}
        rows={rows}
        rowKey={(w) => w.id}
        emptyKey="workers.empty"
        onRowClick={openWorker}
      />

      {isDrawerOpen && (
        <WorkerDrawer
          key={openedWorker?.id ?? 'new'}
          worker={openedWorker}
          isSaving={isSaving}
          onCreate={createWorker}
          onUpdate={updateWorker}
          onClose={closeDrawer}
        />
      )}
    </>
  );
}
