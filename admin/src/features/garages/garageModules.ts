/**
 * This file holds the rules of the module switches of one garage.
 * The rules are pure and have tests. The switches themselves are in ModulesControl.
 */

import type { GarageModules } from '../../api/types';

/** A module of a business. Each module lets the business open one kind of ticket. */
export enum GarageModule {
  Mechanics = 'mechanics',
  BodyShop = 'bodyShop',
}

export const GARAGE_MODULES: readonly GarageModule[] = [GarageModule.Mechanics, GarageModule.BodyShop];

/**
 * The text key of each module.
 * The keys are written in full, so the translation key test finds them.
 */
export const MODULE_LABEL_KEYS: Record<GarageModule, string> = {
  [GarageModule.Mechanics]: 'console.modules.mechanics',
  [GarageModule.BodyShop]: 'console.modules.bodyShop',
};

export function isModuleOn(modules: GarageModules, module: GarageModule): boolean {
  if (module === GarageModule.Mechanics) {
    return modules.hasMechanics;
  }

  return modules.hasBodyShop;
}

/** The modules after one switch moves. The other module stays as it is. */
export function withModule(modules: GarageModules, module: GarageModule, isOn: boolean): GarageModules {
  if (module === GarageModule.Mechanics) {
    return { ...modules, hasMechanics: isOn };
  }

  return { ...modules, hasBodyShop: isOn };
}

export function activeModules(modules: GarageModules): GarageModule[] {
  return GARAGE_MODULES.filter((module: GarageModule): boolean => isModuleOn(modules, module));
}

/**
 * The last module that is on cannot go off.
 * A business with no module can open no ticket, and the database refuses it.
 */
export function isLastModuleOn(modules: GarageModules, module: GarageModule): boolean {
  const active: GarageModule[] = activeModules(modules);

  return active.length === 1 && active[0] === module;
}
