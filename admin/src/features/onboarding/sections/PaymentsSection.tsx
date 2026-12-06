/**
 * This section of the onboarding form sets the card payments of the new garage.
 * The selected mode controls which fields the person sees.
 */

import type { ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { PELECARD_TEST_TERMINAL } from '../../../../../packages/ops/src/onboarding/rules';
import { CheckboxField, Note, Section, SelectField, TextField } from '../../../components';
import { PaymentsMode } from '../formState';
import styles from '../OnboardingPage.module.css';
import type { OnboardingApi } from '../useOnboarding';

const PAYMENTS_MODES: PaymentsMode[] = Object.values(PaymentsMode);

interface PaymentsSectionProps {
  api: OnboardingApi;
}

export function PaymentsSection({ api }: PaymentsSectionProps): ReactElement {
  const { t } = useTranslation();
  const { form, update, errorFor } = api;

  const isPelecardMode: boolean = form.paymentsMode === PaymentsMode.Pelecard;
  const hasPaymentsMode: boolean = form.paymentsMode !== PaymentsMode.None;
  const isProduction: boolean = form.env === 'production';
  const hasTerminal: boolean = form.terminal.trim() !== '';

  /**
   * The Pelecard test terminal approves each card and moves no money.
   */
  const isTestTerminal: boolean = form.terminal.trim() === PELECARD_TEST_TERMINAL;

  /**
   * On production, the test terminal marks unpaid jobs as paid.
   * Thus the person must confirm the test terminal there.
   */
  const mustConfirmTestTerminal: boolean = isProduction && isTestTerminal;

  /**
   * On an environment that is not production, a real terminal moves real money.
   * Thus the person must confirm the real terminal there.
   */
  const mustConfirmRealTerminal: boolean = !isProduction && hasTerminal && !isTestTerminal;

  const activeError: string | undefined = errorFor('payments.active');

  return (
    <Section title="console.onboard.payments.title">
      <div className={styles.grid}>
        <SelectField
          label="console.onboard.payments.mode"
          value={form.paymentsMode}
          onChange={(event) => update('paymentsMode', event.target.value as PaymentsMode)}
          hint={`console.onboard.payments.modeHints.${form.paymentsMode}`}
        >
          {PAYMENTS_MODES.map((mode) => (
            <option key={mode} value={mode}>
              {t(`console.onboard.payments.modes.${mode}`)}
            </option>
          ))}
        </SelectField>
      </div>

      {isPelecardMode && (
        <>
          {/**
            * The form does not call Pelecard, because a wrong password counts toward an account lock.
            */}
          <Note>{t('console.onboard.payments.noCall')}</Note>
          <div className={styles.grid}>
            <TextField
              label="console.onboard.payments.terminal"
              required
              dir="ltr"
              autoComplete="off"
              value={form.terminal}
              onChange={(event) => update('terminal', event.target.value)}
              error={errorFor('payments.terminal')}
              hint={isTestTerminal ? 'console.onboard.payments.testTerminal' : undefined}
            />
            <TextField
              label="console.onboard.payments.user"
              required
              dir="ltr"
              autoComplete="off"
              value={form.terminalUser}
              onChange={(event) => update('terminalUser', event.target.value)}
              error={errorFor('payments.user')}
            />
            <TextField
              label="console.onboard.payments.password"
              required
              type="password"
              dir="ltr"
              autoComplete="off"
              value={form.terminalPassword}
              onChange={(event) => update('terminalPassword', event.target.value)}
              error={errorFor('payments.password')}
            />
            <TextField
              label="console.onboard.payments.shopNo"
              dir="ltr"
              value={form.shopNo}
              onChange={(event) => update('shopNo', event.target.value)}
              hint="console.onboard.payments.shopNoHint"
            />
          </div>

          {mustConfirmTestTerminal && (
            <CheckboxField
              label="console.onboard.payments.allowTestTerminal"
              hint="console.onboard.payments.allowTestTerminalHint"
              checked={form.allowTestTerminal}
              onChange={(event) => update('allowTestTerminal', event.target.checked)}
            />
          )}
          {mustConfirmRealTerminal && (
            <CheckboxField
              label="console.onboard.payments.realTerminal"
              hint="console.onboard.payments.realTerminalHint"
              checked={form.realTerminal}
              onChange={(event) => update('realTerminal', event.target.checked)}
            />
          )}
          <CheckboxField
            label="console.onboard.payments.active"
            hint="console.onboard.payments.activeHint"
            checked={form.paymentsActive}
            onChange={(event) => update('paymentsActive', event.target.checked)}
          />
        </>
      )}

      {hasPaymentsMode && (
        <div className={styles.grid}>
          <TextField
            label="console.onboard.payments.maxInstallments"
            type="number"
            min="1"
            max="36"
            dir="ltr"
            value={form.maxInstallments}
            onChange={(event) => update('maxInstallments', event.target.value)}
            error={errorFor('payments.maxInstallments')}
            hint="console.onboard.payments.maxInstallmentsHint"
          />
          <TextField
            label="console.onboard.payments.installmentsMin"
            type="number"
            min="0"
            dir="ltr"
            value={form.installmentsMin}
            onChange={(event) => update('installmentsMin', event.target.value)}
            error={errorFor('payments.installmentsMin')}
          />
        </div>
      )}
      
      {activeError && <Note tone="danger">{activeError}</Note>}
    </Section>
  );
}
