import { describe, expect, it } from 'vitest';
import type { GarageModules } from '../../api/types';
import { activeModules, GarageModule, isLastModuleOn, isModuleOn, withModule } from './garageModules';

const mechanicsOnly: GarageModules = { hasMechanics: true, hasBodyShop: false };
const bodyShopOnly: GarageModules = { hasMechanics: false, hasBodyShop: true };
const both: GarageModules = { hasMechanics: true, hasBodyShop: true };

describe('the modules of a garage', () => {
  it('reads each module from its own flag', () => {
    expect(isModuleOn(mechanicsOnly, GarageModule.Mechanics)).toBe(true);
    expect(isModuleOn(mechanicsOnly, GarageModule.BodyShop)).toBe(false);
    expect(isModuleOn(bodyShopOnly, GarageModule.BodyShop)).toBe(true);
  });

  it('lists the modules that are on, mechanics first', () => {
    expect(activeModules(mechanicsOnly)).toEqual([GarageModule.Mechanics]);
    expect(activeModules(bodyShopOnly)).toEqual([GarageModule.BodyShop]);
    expect(activeModules(both)).toEqual([GarageModule.Mechanics, GarageModule.BodyShop]);
  });

  it('moves one switch and leaves the other module as it is', () => {
    expect(withModule(mechanicsOnly, GarageModule.BodyShop, true)).toEqual(both);
    expect(withModule(both, GarageModule.Mechanics, false)).toEqual(bodyShopOnly);
    expect(withModule(both, GarageModule.BodyShop, false)).toEqual(mechanicsOnly);
  });

  it('does not let the last module go off', () => {
    expect(isLastModuleOn(mechanicsOnly, GarageModule.Mechanics)).toBe(true);
    expect(isLastModuleOn(bodyShopOnly, GarageModule.BodyShop)).toBe(true);
  });

  it('lets a module go off when the other module is on', () => {
    expect(isLastModuleOn(both, GarageModule.Mechanics)).toBe(false);
    expect(isLastModuleOn(both, GarageModule.BodyShop)).toBe(false);
  });

  it('does not call a module that is off the last module', () => {
    expect(isLastModuleOn(mechanicsOnly, GarageModule.BodyShop)).toBe(false);
  });
});
