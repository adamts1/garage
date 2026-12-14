/**
 * This file reads one car from the public vehicle registry of the Ministry of Transport.
 * The new-ticket form uses it to fill the details of a car from its plate.
 * The registry is an aid. When it does not answer, the form stays as it is.
 * The web app and the mobile app use the same code, thus they fill the same values.
 */

import { plateKey } from './identity';
import { VEHICLE_MAKES, vehicleNameKey } from './vehicleCatalog';

const REGISTRY_URL = 'https://data.gov.il/api/3/action/datastore_search';

/**
 * The registry resource of private cars and light commercial cars.
 * Motorcycles and heavy vehicles are in other resources, thus they are not found here.
 */
const REGISTRY_RESOURCE_ID = '053cea08-09bc-40ec-8f7a-156f0677aff3';

/** A person does not wait longer than this for an aid. */
export const REGISTRY_TIMEOUT_MS = 4000;

/** The registry knows plates of these lengths only. */
const REGISTRY_PLATE_LENGTHS: readonly number[] = [7, 8];

/** The vehicle licence prints the model code with this number of digits. */
const VEHICLE_CODE_LENGTH = 4;

/** The registry cuts the name of a manufacturer at this number of characters. */
const REGISTRY_NAME_LIMIT = 14;

/** A cut country name must keep this number of letters to be recognized. */
const COUNTRY_PREFIX_MIN = 3;

/** A country name that we know is cut can be this short. */
const CUT_COUNTRY_PREFIX_MIN = 2;

/** The registry writes "south" as this mark before a country: "ד. קוריאה". */
const SOUTH_MARK = 'ד.';

/**
 * The countries that the registry writes after the name of a manufacturer.
 * The registry writes "מזדה יפן", and the form needs "מזדה" only.
 */
const REGISTRY_COUNTRIES: readonly string[] = [
  'יפן', 'גרמניה', 'ארהב', 'אנגליה', 'צרפת', 'ספרד', 'איטליה', 'שבדיה', 'בלגיה', 'הולנד',
  'אוסטריה', 'הונגריה', 'סלובקיה', 'סלובניה', 'צ׳כיה', 'פולין', 'פורטוגל', 'רומניה', 'סרביה',
  'פינלנד', 'טורקיה', 'מרוקו', 'תאילנד', 'סין', 'הודו', 'קוריאה', 'אפריקה', 'מקסיקו', 'קנדה',
  'ברזיל', 'ארגנטינה', 'אוסטרליה', 'רוסיה', 'אינדונזיה', 'מלזיה', 'ויאטנם', 'טייוואן',
].map(vehicleNameKey);

/**
 * Registry spellings that are a different word from the catalog spelling.
 * The key is the start of the registry name. The value is the catalog name.
 * A registry name that starts with a catalog name needs no line here.
 */
const MANUFACTURER_ALIASES: Readonly<Record<string, string>> = {
  'מזדה': 'מאזדה',
  'וולבו': 'וולוו',
  'ב מ וו': 'ב.מ.וו',
  'אודי': 'אאודי',
  'דאציה': 'דאצ׳יה',
  "מ.ג'י": 'MG',
  'בי ווי די': 'BYD',
  'מרוטי סוזוקי': 'סוזוקי',
};

/** The details of a car on the new-ticket form. The form keeps each one as text. */
export interface CarDetails {
  manufacturer: string;
  model: string;
  year: string;
  vehicleCode: string;
}

/** The part of the new-ticket form that the registry step reads. */
export interface PlateForm extends CarDetails {
  licensePlate: string;
}

/** The values that the registry put into the form, and the plate that they belong to. */
export interface RegistryFill {
  /** The plate as a plate key, thus "12-345-67" and "1234567" are the same plate. */
  plate: string;
  details: Partial<CarDetails>;
}

export interface RegistryOptions {
  /** The function that sends the request. A test gives its own. */
  fetcher?: typeof fetch;
  timeoutMs?: number;
}

const CAR_DETAIL_KEYS: readonly (keyof CarDetails)[] = ['manufacturer', 'model', 'year', 'vehicleCode'];

/**
 * The plate as the registry stores it: digits only.
 * Returns null for a plate that the registry cannot hold, thus we do not ask.
 */
export function registryPlate(plate: string): string | null {
  const key: string = plateKey(plate);
  const isDigitsOnly: boolean = /^\d+$/.test(key);

  if (!isDigitsOnly || !REGISTRY_PLATE_LENGTHS.includes(key.length)) {
    return null;
  }
  return key;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A registry value as clean text. The registry sends numbers and text with extra spaces. */
function textOf(value: unknown): string {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  if (typeof value === 'string') {
    return value.trim().replace(/\s+/g, ' ');
  }
  return '';
}

/** True when the name starts with the given words, and the words end there. */
function startsWithWords(name: string, words: string): boolean {
  if (!name.startsWith(words)) {
    return false;
  }
  const next: string = name.charAt(words.length);
  return next === '' || next === ' ' || next === '-' || next === '_';
}

function aliasOf(nameKey: string): string | null {
  for (const [registryStart, catalogName] of Object.entries(MANUFACTURER_ALIASES)) {
    if (startsWithWords(nameKey, vehicleNameKey(registryStart))) {
      return catalogName;
    }
  }
  return null;
}

/** The catalog manufacturer that the registry name starts with. The longest one wins. */
function catalogMakeOf(nameKey: string): string | null {
  let found: string | null = null;

  for (const make of VEHICLE_MAKES) {
    const isLonger: boolean = found === null || make.length > found.length;
    if (isLonger && startsWithWords(nameKey, vehicleNameKey(make))) {
      found = make;
    }
  }
  return found;
}

/**
 * True when the word is a country as the registry writes it.
 * The registry cuts a long name, thus "גרמניה" can arrive as "גרמנ".
 */
function isCountryWord(word: string, isNameCut: boolean): boolean {
  const hasSouthMark: boolean = word.startsWith(SOUTH_MARK);
  const bareWord: string = hasSouthMark ? word.slice(SOUTH_MARK.length) : word;
  const letters: string = vehicleNameKey(bareWord).replace(/[״.]/g, '');
  const minLength: number = isNameCut || hasSouthMark ? CUT_COUNTRY_PREFIX_MIN : COUNTRY_PREFIX_MIN;

  if (!letters) {
    return false;
  }
  return REGISTRY_COUNTRIES.some((country: string): boolean =>
    country === letters || (letters.length >= minLength && country.startsWith(letters)));
}

/** The name without the country at its end. A name with no country stays as it is. */
function withoutCountry(name: string): string {
  const lastBreak: number = Math.max(name.lastIndexOf(' '), name.lastIndexOf('-'), name.lastIndexOf('_'));
  if (lastBreak <= 0) {
    return name;
  }

  const isNameCut: boolean = name.length >= REGISTRY_NAME_LIMIT;
  if (!isCountryWord(name.slice(lastBreak + 1), isNameCut)) {
    return name;
  }

  const head: string = name.slice(0, lastBreak).trim();
  if (head.endsWith(` ${SOUTH_MARK}`)) {
    return head.slice(0, -SOUTH_MARK.length).trim();
  }
  return head;
}

/**
 * The manufacturer as our catalog spells it.
 * The registry adds the country and sometimes uses another spelling: "מזדה יפן".
 * Without this step, the learned suggestions get a second spelling of each manufacturer.
 * A manufacturer that the catalog does not know keeps the registry name, without the country.
 */
export function catalogManufacturer(registryName: string): string {
  const name: string = textOf(registryName);
  const nameKey: string = vehicleNameKey(name);

  return aliasOf(nameKey) ?? catalogMakeOf(nameKey) ?? withoutCountry(name);
}

/** The model code as the vehicle licence prints it: "292" becomes "0292". */
function vehicleCodeOf(value: unknown): string {
  const digits: string = textOf(value);
  if (!/^\d+$/.test(digits)) {
    return '';
  }
  return digits.padStart(VEHICLE_CODE_LENGTH, '0');
}

/** The first car in a registry answer, in the words of our form. */
function carOfAnswer(body: unknown): CarDetails | null {
  if (!isRecord(body) || !isRecord(body.result)) {
    return null;
  }

  const records: unknown = body.result.records;
  if (!Array.isArray(records) || !isRecord(records[0])) {
    return null;
  }

  const record: Record<string, unknown> = records[0];
  return {
    manufacturer: catalogManufacturer(textOf(record.tozeret_nm)),
    model: textOf(record.kinuy_mishari),
    year: textOf(record.shnat_yitzur),
    vehicleCode: vehicleCodeOf(record.degem_cd),
  };
}

function registryRequestUrl(plateDigits: string): string {
  const filters: string = JSON.stringify({ mispar_rechev: plateDigits });
  const query: string = [
    `resource_id=${REGISTRY_RESOURCE_ID}`,
    `filters=${encodeURIComponent(filters)}`,
    'limit=1',
  ].join('&');

  return `${REGISTRY_URL}?${query}`;
}

/**
 * The car that the registry holds for this plate.
 * Returns null when the registry does not know the plate, does not answer in time, or fails.
 * It never throws, because a failed aid must not stop the form.
 */
export async function findRegistryCar(plate: string, options: RegistryOptions = {}): Promise<CarDetails | null> {
  const plateDigits: string | null = registryPlate(plate);
  if (plateDigits === null) {
    return null;
  }

  const fetcher: typeof fetch = options.fetcher ?? fetch;
  const controller: AbortController = new AbortController();
  const timer: ReturnType<typeof setTimeout> = setTimeout(
    (): void => controller.abort(),
    options.timeoutMs ?? REGISTRY_TIMEOUT_MS,
  );

  try {
    const response: Response = await fetcher(registryRequestUrl(plateDigits), { signal: controller.signal });
    if (!response.ok) {
      return null;
    }
    const body: unknown = await response.json();
    return carOfAnswer(body);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** True when the form still has a car detail with no value. */
export function hasEmptyCarDetail(form: CarDetails): boolean {
  return CAR_DETAIL_KEYS.some((key: keyof CarDetails): boolean => !form[key].trim());
}

/** The registry values for the details that are empty on the form. A typed value stays. */
export function registryDetailsToFill(form: CarDetails, car: CarDetails): Partial<CarDetails> {
  const details: Partial<CarDetails> = {};

  for (const key of CAR_DETAIL_KEYS) {
    if (!form[key].trim() && car[key]) {
      details[key] = car[key];
    }
  }
  return details;
}

/**
 * Asks the registry about the plate, and tells what to put into the form.
 * The caller gives a function that reads the form, because the form changes during the wait.
 * Returns null when there is nothing to fill.
 */
export async function findRegistryFill(
  typedPlate: string,
  readForm: () => PlateForm,
  options: RegistryOptions = {},
): Promise<RegistryFill | null> {
  /** The registry is asked only for details that are still empty. */
  if (!hasEmptyCarDetail(readForm())) {
    return null;
  }

  const car: CarDetails | null = await findRegistryCar(typedPlate, options);
  if (car === null) {
    return null;
  }

  /**
   * If the person changed the plate during the wait, the answer is about another car.
   * Thus we drop it.
   */
  const form: PlateForm = readForm();
  if (form.licensePlate !== typedPlate) {
    return null;
  }

  const details: Partial<CarDetails> = registryDetailsToFill(form, car);
  if (Object.keys(details).length === 0) {
    return null;
  }
  return {
    plate: plateKey(typedPlate),
    details,
  };
}

/** The form with the registry values in the details that are still empty. */
export function applyRegistryFill<Form extends CarDetails>(form: Form, fill: RegistryFill): Form {
  const details: Partial<CarDetails> = {};

  for (const key of CAR_DETAIL_KEYS) {
    const value: string | undefined = fill.details[key];
    if (value && !form[key].trim()) {
      details[key] = value;
    }
  }
  return { ...form, ...details };
}

/**
 * The form without the values that the registry put there for an earlier plate.
 * A value that the person changed after the fill stays, because the person typed it.
 */
export function dropRegistryFill<Form extends CarDetails>(form: Form, fill: RegistryFill): Form {
  const details: Partial<CarDetails> = {};

  for (const key of CAR_DETAIL_KEYS) {
    const value: string | undefined = fill.details[key];
    if (value && form[key] === value) {
      details[key] = '';
    }
  }
  return { ...form, ...details };
}

/** True when the fill belongs to the plate that the form holds now. */
export function isRegistryFillOf(fill: RegistryFill | null, plate: string): boolean {
  return fill !== null && fill.plate === plateKey(plate);
}
