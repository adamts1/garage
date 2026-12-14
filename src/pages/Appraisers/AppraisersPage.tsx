import {
  appraiserByPhone, appraiserInputOf, BLANK_APPRAISER, garageModules, invalidAppraiserFields, pickerAppraisers,
  type Appraiser, type AppraiserField, type AppraiserInput,
} from '@garage/shared';
import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Navigate } from 'react-router-dom';
import { Button } from '../../components/Button';
import { CrudForm } from '../../components/CrudForm';
import { Modal } from '../../components/Modal';
import { PageHeader } from '../../components/PageHeader';
import { Pill } from '../../components/Pill';
import { SearchBar } from '../../components/SearchBar';
import { PagedTable, RowActions, type Column } from '../../components/Table';
import { AppraiserFields, useAppraiserList, type AppraiserList } from '../../features/appraisers';
import { showErrorKey, useAppDispatch } from '../../store';
import styles from './AppraisersPage.module.css';

/** The form that is open: a new appraiser, or the edit of one appraiser. */
interface OpenForm {
  /** Null for a new appraiser. */
  editing: Appraiser | null;
  input: AppraiserInput;
  invalid: AppraiserField[];
}

const NEW_FORM: OpenForm = {
  editing: null,
  input: BLANK_APPRAISER,
  invalid: [],
};

/** The search of the page looks in all the appraisers, also the ones that are not active. */
function searchAppraisers(appraisers: readonly Appraiser[], query: string): Appraiser[] {
  const everyoneActive: Appraiser[] = appraisers.map(
    (appraiser: Appraiser): Appraiser => ({ ...appraiser, isActive: true }),
  );
  const foundIds: string[] = pickerAppraisers(everyoneActive, [], query).map(
    (appraiser: Appraiser): string => appraiser.id,
  );

  return foundIds
    .map((id: string): Appraiser | undefined => appraisers.find((appraiser: Appraiser): boolean => appraiser.id === id))
    .filter((appraiser: Appraiser | undefined): appraiser is Appraiser => appraiser !== undefined);
}

/**
 * The appraisers (שמאים) of a body shop: list, add, edit, and switch off.
 * An appraiser is never deleted, because a ticket or a link can point at the
 * appraiser. The page exists only for a business that has the body-shop module.
 */
export default function AppraisersPage(): ReactNode {
  const { t } = useTranslation();
  const dispatch = useAppDispatch();
  const list: AppraiserList = useAppraiserList();
  const [query, setQuery] = useState<string>('');
  const [form, setForm] = useState<OpenForm | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  const shown: Appraiser[] = useMemo(
    (): Appraiser[] => searchAppraisers(list.appraisers, query),
    [list.appraisers, query],
  );

  /** A link in the menu that is hidden does nothing about an address that a person types. */
  if (!garageModules().hasBodyShop) {
    return <Navigate to="/" replace />;
  }

  const save = async (): Promise<void> => {
    if (form === null) {
      return;
    }

    const invalid: AppraiserField[] = invalidAppraiserFields(form.input);
    if (invalid.length > 0) {
      setForm({ ...form, invalid });
      return;
    }
    /** The database refuses a phone that another appraiser has. The page says so before the save. */
    if (appraiserByPhone(list.appraisers, form.input.phone, form.editing?.id) !== undefined) {
      dispatch(showErrorKey('appraisers.errors.phoneTaken'));
      return;
    }

    setIsSaving(true);
    const isSaved: boolean = form.editing === null
      ? (await list.create(form.input)) !== null
      : await list.update(form.editing.id, form.input);
    setIsSaving(false);

    if (isSaved) {
      setForm(null);
    }
  };

  const columns: Column<Appraiser>[] = [
    {
      key: 'name',
      header: 'appraisers.fields.name',
      sortValue: (appraiser: Appraiser): string => appraiser.name,
      render: (appraiser: Appraiser): ReactNode => <span className={styles.name}>{appraiser.name}</span>,
    },
    {
      key: 'phone',
      header: 'appraisers.fields.phone',
      render: (appraiser: Appraiser): ReactNode => <span dir="ltr">{appraiser.phone}</span>,
    },
    {
      key: 'email',
      header: 'appraisers.fields.email',
      render: (appraiser: Appraiser): ReactNode => <span dir="ltr">{appraiser.email ?? t('common.none')}</span>,
    },
    {
      key: 'insuranceCompany',
      header: 'appraisers.fields.insuranceCompany',
      sortValue: (appraiser: Appraiser): string => appraiser.insuranceCompany ?? '',
      render: (appraiser: Appraiser): ReactNode => appraiser.insuranceCompany ?? t('common.none'),
    },
    {
      key: 'notes',
      header: 'appraisers.fields.notes',
      render: (appraiser: Appraiser): ReactNode => appraiser.notes ?? t('common.none'),
    },
    {
      key: 'status',
      header: 'appraisers.fields.status',
      sortValue: (appraiser: Appraiser): number => (appraiser.isActive ? 0 : 1),
      render: (appraiser: Appraiser): ReactNode => (
        <Pill tone={appraiser.isActive ? 'ok' : 'neutral'}>
          {t(appraiser.isActive ? 'appraisers.active' : 'appraisers.inactive')}
        </Pill>
      ),
    },
    {
      key: 'actions',
      width: 190,
      render: (appraiser: Appraiser): ReactNode => (
        <RowActions>
          <Button
            size="sm"
            onClick={(): void => setForm({ editing: appraiser, input: appraiserInputOf(appraiser), invalid: [] })}
          >
            {t('common.edit')}
          </Button>
          <Button
            variant={appraiser.isActive ? 'ghostDanger' : 'ghost'}
            size="sm"
            onClick={(): void => { void list.setActive(appraiser, !appraiser.isActive); }}
          >
            {t(appraiser.isActive ? 'appraisers.deactivate' : 'appraisers.activate')}
          </Button>
        </RowActions>
      ),
    },
  ];

  return (
    <>
      <PageHeader
        title="appraisers.title"
        count={list.appraisers.length}
        actions={
          <Button variant="primary" onClick={(): void => setForm(NEW_FORM)}>
            {t('appraisers.add')}
          </Button>
        }
      />

      <SearchBar value={query} onChange={setQuery} placeholder="appraisers.searchPlaceholder" />

      <PagedTable
        columns={columns}
        rows={shown}
        rowKey={(appraiser: Appraiser): string => appraiser.id}
        emptyKey={query.trim() === '' ? 'appraisers.empty' : 'appraisers.noMatch'}
      />

      {form !== null && (
        <Modal
          title={form.editing === null ? 'appraisers.add' : 'appraisers.editTitle'}
          onClose={(): void => setForm(null)}
          size="sm"
        >
          <CrudForm
            onSubmit={(): void => { void save(); }}
            actions={
              <Button variant="primary" type="submit" disabled={isSaving}>
                {t('common.save')}
              </Button>
            }
          >
            <AppraiserFields
              value={form.input}
              onChange={(input: AppraiserInput): void => setForm({ ...form, input })}
              invalid={form.invalid}
              isFull
            />
          </CrudForm>
        </Modal>
      )}
    </>
  );
}
