import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { post } from '../../api/client';
import type { EnvId, GarageModules, GarageOverview } from '../../api/types';
import { ConfirmDialog, Note, Pill, Toggle } from '../../components';
import styles from './GarageDetails.module.css';
import {
  activeModules, GARAGE_MODULES, GarageModule, isLastModuleOn, isModuleOn, MODULE_LABEL_KEYS, withModule,
} from './garageModules';

/** The modules that are on, as labels. The garage list shows them, and they do not change there. */
export function ModulePills({ modules }: { modules: GarageModules | null }): ReactNode {
  const { t } = useTranslation();

  if (modules === null) {
    return <span className={styles.muted} title={t('console.services.unknownHint')}>{t('console.common.unknown')}</span>;
  }

  return (
    <span className={styles.modulePills}>
      {activeModules(modules).map((module: GarageModule): ReactNode => (
        <Pill key={module} tone="neutral">{t(MODULE_LABEL_KEYS[module])}</Pill>
      ))}
    </span>
  );
}

/** The switch that the person moved, and the state that it must go to. */
interface PendingSwitch {
  module: GarageModule;
  isOn: boolean;
}

export interface ModulesControlProps {
  env: EnvId;
  garage: GarageOverview;
  modules: GarageModules;
  onChanged: () => void;
  /**
   * Tells the drawer when the confirmation opens and closes.
   * The drawer does not answer Escape while the confirmation is open.
   */
  onDialog: (isOpen: boolean) => void;
}

/**
 * One switch for each module of a garage.
 * Each change asks first, and production also needs its name typed. The server does that check again.
 */
export function ModulesControl({ env, garage, modules, onChanged, onDialog }: ModulesControlProps): ReactNode {
  const { t } = useTranslation();
  const [pending, setPendingState] = useState<PendingSwitch | null>(null);

  const setPending = (next: PendingSwitch | null): void => {
    setPendingState(next);
    onDialog(next !== null);
  };

  const saveSwitch = async (change: PendingSwitch, confirmEnv: string): Promise<void> => {
    await post('/api/modules', {
      env,
      garageId: garage.id,
      ...withModule(modules, change.module, change.isOn),
      confirmEnv,
    });
    onChanged();
  };

  return (
    <>
      {GARAGE_MODULES.map((module: GarageModule): ReactNode => {
        const isOn: boolean = isModuleOn(modules, module);
        const isLast: boolean = isLastModuleOn(modules, module);
        const name: string = t(MODULE_LABEL_KEYS[module]);

        return (
          <div key={module} className={styles.control}>
            <span>{name}</span>
            <span className={styles.switchSide}>
              {isLast && <span className={styles.muted}>{t('console.modules.lastOne')}</span>}
              <Toggle
                checked={isOn}
                disabled={isLast}
                onChange={(): void => setPending({ module, isOn: !isOn })}
                label={t(isOn ? 'console.modules.switchOff' : 'console.modules.switchOn', { module: name })}
              />
            </span>
          </div>
        );
      })}

      {pending && (
        <ConfirmDialog
          env={env}
          title={pending.isOn ? 'console.modules.switchOnTitle' : 'console.modules.switchOffTitle'}
          titleValues={{ module: t(MODULE_LABEL_KEYS[pending.module]), name: garage.name }}
          confirmLabel={pending.isOn ? 'console.modules.switchOn' : 'console.modules.switchOff'}
          confirmValues={{ module: t(MODULE_LABEL_KEYS[pending.module]) }}
          danger={!pending.isOn}
          stacked
          onClose={(): void => setPending(null)}
          onConfirm={(confirmEnv: string): Promise<void> => saveSwitch(pending, confirmEnv)}
        >
          <Note tone={pending.isOn ? 'muted' : 'warn'}>
            {t(pending.isOn ? 'console.modules.confirmOn' : 'console.modules.confirmOff')}
          </Note>
        </ConfirmDialog>
      )}
    </>
  );
}
