import { AppraiserField, type AppraiserInput } from '@garage/shared';
import type { ChangeEvent, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { TextField } from '../../components/Field';

export interface AppraiserFieldsProps {
  value: AppraiserInput;
  onChange: (value: AppraiserInput) => void;
  /** The fields that stop the save. Empty before the first save attempt, so a new form shows no error. */
  invalid: readonly AppraiserField[];
  /** True on the management page. The form on a ticket asks only for the name, the phone and the email. */
  isFull: boolean;
}

/**
 * The text key of the error of each field.
 * The keys are written in full, so the translation key test finds them.
 */
const ERROR_KEYS: Record<AppraiserField, string> = {
  [AppraiserField.Name]: 'appraisers.errors.name',
  [AppraiserField.Phone]: 'appraisers.errors.phone',
  [AppraiserField.Email]: 'appraisers.errors.email',
};

/** The fields of one appraiser. The same fields serve the new form and the edit form. */
export default function AppraiserFields({ value, onChange, invalid, isFull }: AppraiserFieldsProps): ReactNode {
  const { t } = useTranslation();

  const errorOf = (field: AppraiserField): string | undefined =>
    invalid.includes(field) ? t(ERROR_KEYS[field]) : undefined;

  const change = (key: keyof AppraiserInput) => (event: ChangeEvent<HTMLInputElement>): void => {
    onChange({ ...value, [key]: event.target.value });
  };

  return (
    <>
      <TextField
        label="appraisers.fields.name"
        required
        autoFocus
        value={value.name}
        onChange={change('name')}
        error={errorOf(AppraiserField.Name)}
      />
      <TextField
        label="appraisers.fields.phone"
        required
        type="tel"
        dir="ltr"
        value={value.phone}
        onChange={change('phone')}
        error={errorOf(AppraiserField.Phone)}
      />
      <TextField
        label="appraisers.fields.email"
        type="email"
        dir="ltr"
        value={value.email}
        onChange={change('email')}
        error={errorOf(AppraiserField.Email)}
      />
      {isFull && (
        <>
          <TextField
            label="appraisers.fields.insuranceCompany"
            value={value.insuranceCompany}
            onChange={change('insuranceCompany')}
          />
          <TextField label="appraisers.fields.notes" value={value.notes} onChange={change('notes')} />
        </>
      )}
    </>
  );
}
