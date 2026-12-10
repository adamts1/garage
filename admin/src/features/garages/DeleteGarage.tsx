import { useEffect, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { post } from '../../api/client';
import type { DeleteGarageResult, EnvId, GarageContents, GarageLogin, GarageOverview } from '../../api/types';
import { Button, CheckboxField, ConfirmDialog, CopyValue, KeyValue, LoadState, Modal, Note, TextField } from '../../components';
import type { KeyValueItem } from '../../components';
import { useLoad, type Load } from '../../hooks/useLoad';
import { formatDate } from '../../lib/format';
import styles from './GarageDetails.module.css';

interface DeleteGarageProps {
  env: EnvId;
  garage: GarageOverview;
  /**
   * The drawer below must not answer Escape while a dialog is open.
   * Thus this component tells the drawer when a dialog opens and closes.
   */
  onDialog: (isOpen: boolean) => void;
  /** The garage is gone. The caller loads the list again and closes the drawer. */
  onDeleted: () => void;
}

function sumRows(contents: GarageContents): number {
  return Object.values(contents.rowCounts).reduce((sum: number, count: number): number => sum + count, 0);
}

function loginFateKey(login: GarageLogin): string {
  if (login.hasOtherGarage) {
    return 'console.deleteGarage.loginStays';
  }

  return 'console.deleteGarage.loginGoes';
}

/**
 * What the garage holds, so that the person sees what goes before the delete.
 */
function ContentsReport({ contents }: { contents: GarageContents }): ReactElement {
  const { t } = useTranslation();
  const tables: [string, number][] = Object.entries(contents.rowCounts);
  const lastTicket: string = contents.lastTicketAt
    ? formatDate(contents.lastTicketAt)
    : t('console.deleteGarage.noTickets');
  const items: KeyValueItem[] = [
    { label: 'console.deleteGarage.opened', value: formatDate(contents.createdAt) },
    { label: 'console.deleteGarage.lastTicket', value: lastTicket },
    { label: 'console.deleteGarage.tickets', value: contents.rowCounts.tickets ?? 0 },
    { label: 'console.deleteGarage.customers', value: contents.rowCounts.customers ?? 0 },
    { label: 'console.deleteGarage.issued', value: contents.issuedDocuments },
    { label: 'console.deleteGarage.files', value: contents.files.length },
    {
      label: 'console.deleteGarage.rows',
      value: t('console.deleteGarage.rowsValue', { rows: sumRows(contents), tables: tables.length }),
    },
  ];

  return (
    <>
      <KeyValue items={items} />

      <details className={styles.tables}>
        <summary>{t('console.deleteGarage.allTables')}</summary>
        <ul>
          {tables.map(([table, count]: [string, number]) => (
            <li key={table}>
              <code dir="ltr">{table}</code>
              <span>{count}</span>
            </li>
          ))}
        </ul>
      </details>

      <p className={styles.blockLabel}>{t('console.deleteGarage.logins')}</p>
      <ul className={styles.logins}>
        {contents.logins.map((login: GarageLogin) => (
          <li key={login.userId}>
            <span dir="ltr" className={styles.email}>{login.email ?? login.userId}</span>
            <span className={styles.muted}>{t(loginFateKey(login))}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * The question before the delete. The delete button stays off until the
 * person types the name of the garage. A garage with issued documents needs
 * one more answer, because these documents are legal records.
 */
function DeleteGarageDialog({ env, garage, onDone, onClose }: {
  env: EnvId;
  garage: GarageOverview;
  onDone: (result: DeleteGarageResult) => void;
  onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const load: Load<GarageContents> = useLoad<GarageContents>(`/api/garages/contents?env=${env}&garageId=${garage.id}`);
  const [typedName, setTypedName] = useState('');
  const [shouldAllowIssued, setShouldAllowIssued] = useState(false);

  const garageName: string = garage.name.trim();
  const hasIssuedDocuments: boolean = (load.data?.issuedDocuments ?? 0) > 0;
  const isNameTyped: boolean = typedName.trim() === garageName;
  const isAnswered: boolean = load.data !== null && isNameTyped && (!hasIssuedDocuments || shouldAllowIssued);

  const confirmDelete = async (confirmEnv: string): Promise<void> => {
    const result: DeleteGarageResult = await post<DeleteGarageResult>('/api/garages/delete', {
      env,
      garageId: garage.id,
      name: typedName,
      withDocuments: shouldAllowIssued,
      confirmEnv,
    });

    onDone(result);
  };

  return (
    <ConfirmDialog
      env={env}
      title="console.deleteGarage.title"
      titleValues={{ name: garageName }}
      confirmLabel="console.deleteGarage.confirm"
      danger
      stacked
      disabled={!isAnswered}
      onClose={onClose}
      onConfirm={confirmDelete}
    >
      <Note tone="danger">{t('console.deleteGarage.warning')}</Note>

      <LoadState load={load}>
        {(contents: GarageContents) => <ContentsReport contents={contents} />}
      </LoadState>

      {hasIssuedDocuments && (
        <>
          <Note tone="warn">{t('console.deleteGarage.issuedWarning', { documents: load.data?.issuedDocuments ?? 0 })}</Note>
          <CheckboxField
            label="console.deleteGarage.allowIssued"
            checked={shouldAllowIssued}
            onChange={(event) => setShouldAllowIssued(event.target.checked)}
          />
        </>
      )}

      <TextField
        label="console.deleteGarage.typeName"
        labelValues={{ name: garageName }}
        autoComplete="off"
        value={typedName}
        onChange={(event) => setTypedName(event.target.value)}
      />
    </ConfirmDialog>
  );
}

/**
 * What the delete did, and where the backup file is. The file is the only
 * way back, thus the person sees its path before the garage leaves the list.
 */
function DeleteGarageResultDialog({ garageName, result, onClose }: {
  garageName: string;
  result: DeleteGarageResult;
  onClose: () => void;
}): ReactElement {
  const { t } = useTranslation();
  const summary: string = t('console.deleteGarage.doneSummary', {
    rows: result.deletedRows,
    files: result.deletedFiles,
    logins: result.deletedLogins,
  });

  return createPortal(
    <Modal
      title="console.deleteGarage.doneTitle"
      titleValues={{ name: garageName }}
      size="sm"
      stacked
      onClose={onClose}
      actions={<Button variant="primary" onClick={onClose}>{t('console.deleteGarage.close')}</Button>}
    >
      <Note>{summary}</Note>
      {result.keptLogins > 0 && (
        <Note tone="warn">{t('console.deleteGarage.keptLogins', { logins: result.keptLogins })}</Note>
      )}

      <p className={styles.blockLabel}>{t('console.deleteGarage.backupFile')}</p>
      <div className={styles.path}>
        <CopyValue value={result.backupFile} />
      </div>

      {result.filesFolder !== null && (
        <>
          <p className={styles.blockLabel}>{t('console.deleteGarage.filesFolder')}</p>
          <div className={styles.path}>
            <CopyValue value={result.filesFolder} />
          </div>
        </>
      )}

      <Note>{t('console.deleteGarage.restoreHint')}</Note>
    </Modal>,
    document.body,
  );
}

/**
 * The last block of the garage drawer: delete the garage and all that
 * belongs to it. The server writes a backup file first. There is no undo.
 */
export function DeleteGarage({ env, garage, onDialog, onDeleted }: DeleteGarageProps): ReactElement {
  const { t } = useTranslation();
  const [isAsking, setIsAsking] = useState(false);
  const [result, setResult] = useState<DeleteGarageResult | null>(null);
  const isDialogOpen: boolean = isAsking || result !== null;

  useEffect((): void => {
    onDialog(isDialogOpen);
  }, [isDialogOpen, onDialog]);

  return (
    <section className={`${styles.card} ${styles.dangerCard}`}>
      <header className={styles.cardHead}>
        <h4>{t('console.deleteGarage.cardTitle')}</h4>
      </header>
      <p className={styles.muted}>{t('console.deleteGarage.cardText')}</p>
      <div className={styles.dangerAction}>
        <Button variant="danger" onClick={() => setIsAsking(true)}>{t('console.deleteGarage.open')}</Button>
      </div>

      {isAsking && (
        <DeleteGarageDialog env={env} garage={garage} onDone={setResult} onClose={() => setIsAsking(false)} />
      )}

      {/*
        The list is not loaded again until this dialog closes. A reload
        removes the garage from the list, and the drawer closes with it.
      */}
      {result !== null && (
        <DeleteGarageResultDialog garageName={garage.name.trim()} result={result} onClose={onDeleted} />
      )}
    </section>
  );
}
