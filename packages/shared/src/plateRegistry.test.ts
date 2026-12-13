import { describe, expect, it, vi } from 'vitest';
import {
  applyRegistryFill,
  catalogManufacturer,
  dropRegistryFill,
  findRegistryCar,
  findRegistryFill,
  hasEmptyCarDetail,
  isRegistryFillOf,
  registryDetailsToFill,
  registryPlate,
  type CarDetails,
  type PlateForm,
  type RegistryFill,
} from './plateRegistry';

/** One record as the registry sent it on 2026-12-13, with the fields that we read. */
const MAZDA_RECORD = {
  mispar_rechev: 6929864,
  tozeret_nm: 'מזדה יפן',
  degem_cd: 292,
  degem_nm: 'BK12Z',
  shnat_yitzur: 2008,
  kinuy_mishari: 'MAZDA 3',
};

const MAZDA: CarDetails = {
  manufacturer: 'מאזדה',
  model: 'MAZDA 3',
  year: '2008',
  vehicleCode: '0292',
};

const EMPTY_DETAILS: CarDetails = {
  manufacturer: '',
  model: '',
  year: '',
  vehicleCode: '',
};

function answerWith(records: unknown[], status: number = 200): Response {
  return new Response(JSON.stringify({ success: true, result: { records } }), { status });
}

function fetcherOf(response: Response): typeof fetch {
  return vi.fn(async (): Promise<Response> => response);
}

function formWith(plate: string, details: Partial<CarDetails> = {}): PlateForm {
  return { ...EMPTY_DETAILS, ...details, licensePlate: plate };
}

describe('registryPlate', () => {
  it('reads a plate of 7 or 8 digits, however it was typed', () => {
    expect(registryPlate('12-345-67')).toBe('1234567');
    expect(registryPlate('123 45 678')).toBe('12345678');
  });

  it('refuses a plate that the registry cannot hold', () => {
    expect(registryPlate('')).toBeNull();
    expect(registryPlate('123456')).toBeNull();
    expect(registryPlate('123456789')).toBeNull();
    expect(registryPlate('אב-123-45')).toBeNull();
  });
});

describe('catalogManufacturer', () => {
  it('removes the country from a name that the catalog knows', () => {
    expect(catalogManufacturer('טויוטה יפן')).toBe('טויוטה');
    expect(catalogManufacturer('קיה ד. קוריאה')).toBe('קיה');
    expect(catalogManufacturer('שברולט ארהב"')).toBe('שברולט');
    expect(catalogManufacturer('פולקסווגן-ספרד')).toBe('פולקסווגן');
  });

  it('maps a registry spelling to the catalog spelling', () => {
    expect(catalogManufacturer('מזדה יפן')).toBe('מאזדה');
    expect(catalogManufacturer('וולבו שבדיה')).toBe('וולוו');
    expect(catalogManufacturer('ב מ וו גרמניה')).toBe('ב.מ.וו');
    expect(catalogManufacturer('אודי מקסיקו')).toBe('אאודי');
    expect(catalogManufacturer('דאציה מרוקו')).toBe('דאצ׳יה');
    expect(catalogManufacturer("מ.ג'י סין")).toBe('MG');
    expect(catalogManufacturer('בי ווי די סין')).toBe('BYD');
    expect(catalogManufacturer('מרוטי סוזוקי')).toBe('סוזוקי');
  });

  it('reads a name that the registry cut at 14 characters', () => {
    expect(catalogManufacturer('מרצדס בנץ גרמנ')).toBe('מרצדס');
    expect(catalogManufacturer('מיצובישי תאילנ')).toBe('מיצובישי');
    expect(catalogManufacturer('אלפא רומיאו_אי')).toBe('אלפא רומיאו');
  });

  it('treats the two ways to write a geresh as one letter', () => {
    expect(catalogManufacturer("ג'ילי סין")).toBe('ג׳ילי');
    expect(catalogManufacturer("פיג'ו צרפת")).toBe('פיג׳ו');
    expect(catalogManufacturer("ג'יפ אוונג'ר")).toBe('ג׳יפ');
  });

  it('keeps the registry name of an unknown manufacturer, without the country', () => {
    expect(catalogManufacturer('פורשה גרמניה')).toBe('פורשה');
    expect(catalogManufacturer('לנדרובר סלובקי')).toBe('לנדרובר');
    expect(catalogManufacturer('סאנגיונג ד.קור')).toBe('סאנגיונג');
    expect(catalogManufacturer('דייהו ד. קוריאה')).toBe('דייהו');
    expect(catalogManufacturer('אסטון מרטין אנ')).toBe('אסטון מרטין');
    expect(catalogManufacturer("ג'י.אמ.סי ארה")).toBe("ג'י.אמ.סי");
  });

  it('does not cut a name that has no country', () => {
    expect(catalogManufacturer('פרארי')).toBe('פרארי');
    expect(catalogManufacturer('לינק אנד קו')).toBe('לינק אנד קו');
    expect(catalogManufacturer('דיימלר קרייזלר')).toBe('דיימלר קרייזלר');
    expect(catalogManufacturer("קיי ג'י מובילי")).toBe("קיי ג'י מובילי");
  });

  it('does not mix a manufacturer with one that starts with the same letters', () => {
    expect(catalogManufacturer("פיאג'ו איטליה")).toBe("פיאג'ו");
    expect(catalogManufacturer('פיאט איטליה')).toBe('פיאט');
  });
});

describe('findRegistryCar', () => {
  it('returns the car in the words of the form', async () => {
    const fetcher: typeof fetch = fetcherOf(answerWith([MAZDA_RECORD]));

    expect(await findRegistryCar('69-298-64', { fetcher })).toEqual(MAZDA);
  });

  it('asks for the plate as digits, in the resource of private cars', async () => {
    const fetcher = vi.fn(async (): Promise<Response> => answerWith([]));

    await findRegistryCar('69-298-64', { fetcher });

    const url: string = String(fetcher.mock.calls[0]?.[0]);
    expect(url).toContain('resource_id=053cea08-09bc-40ec-8f7a-156f0677aff3');
    expect(decodeURIComponent(url)).toContain('filters={"mispar_rechev":"6929864"}');
  });

  it('returns null for a plate that the registry does not know', async () => {
    expect(await findRegistryCar('1234567', { fetcher: fetcherOf(answerWith([])) })).toBeNull();
  });

  it('does not ask about a plate that is not complete', async () => {
    const fetcher: typeof fetch = fetcherOf(answerWith([MAZDA_RECORD]));

    expect(await findRegistryCar('12345', { fetcher })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns null when the registry fails', async () => {
    const failed: typeof fetch = fetcherOf(answerWith([MAZDA_RECORD], 500));
    const offline: typeof fetch = vi.fn(async (): Promise<Response> => {
      throw new Error('offline');
    });
    const notJson: typeof fetch = fetcherOf(new Response('<html>', { status: 200 }));

    expect(await findRegistryCar('1234567', { fetcher: failed })).toBeNull();
    expect(await findRegistryCar('1234567', { fetcher: offline })).toBeNull();
    expect(await findRegistryCar('1234567', { fetcher: notJson })).toBeNull();
  });

  it('returns null when the registry is slower than the timeout', async () => {
    /** This registry answers only when the request is stopped. */
    const slow: typeof fetch = vi.fn((_url: unknown, init?: RequestInit): Promise<Response> =>
      new Promise((_resolve, reject): void => {
        init?.signal?.addEventListener('abort', (): void => reject(new Error('stopped')));
      }));

    expect(await findRegistryCar('1234567', { fetcher: slow, timeoutMs: 10 })).toBeNull();
  });

  it('leaves a detail empty when the registry does not have it', async () => {
    const record = { ...MAZDA_RECORD, kinuy_mishari: null, degem_cd: null };

    expect(await findRegistryCar('1234567', { fetcher: fetcherOf(answerWith([record])) })).toEqual({
      ...MAZDA,
      model: '',
      vehicleCode: '',
    });
  });
});

describe('the fill of the form', () => {
  const fill: RegistryFill = { plate: '6929864', details: { ...MAZDA } };

  it('knows when a detail is still empty', () => {
    expect(hasEmptyCarDetail(EMPTY_DETAILS)).toBe(true);
    expect(hasEmptyCarDetail({ ...MAZDA, model: '  ' })).toBe(true);
    expect(hasEmptyCarDetail(MAZDA)).toBe(false);
  });

  it('gives values for the empty details only', () => {
    expect(registryDetailsToFill({ ...EMPTY_DETAILS, model: '3 ספורט' }, MAZDA)).toEqual({
      manufacturer: 'מאזדה',
      year: '2008',
      vehicleCode: '0292',
    });
  });

  it('never writes over a value that the person typed', () => {
    const typed: PlateForm = formWith('69-298-64', { manufacturer: 'מאזדה 3', year: '2009' });

    expect(applyRegistryFill(typed, fill)).toEqual({
      licensePlate: '69-298-64',
      manufacturer: 'מאזדה 3',
      model: 'MAZDA 3',
      year: '2009',
      vehicleCode: '0292',
    });
  });

  it('removes the registry values of an earlier plate, and keeps a changed value', () => {
    const afterFill: PlateForm = formWith('12-345-67', { ...MAZDA, model: '3 ספורט' });

    expect(dropRegistryFill(afterFill, fill)).toEqual({
      licensePlate: '12-345-67',
      manufacturer: '',
      model: '3 ספורט',
      year: '',
      vehicleCode: '',
    });
  });

  it('belongs to one plate, however the plate is typed', () => {
    expect(isRegistryFillOf(fill, '69-298-64')).toBe(true);
    expect(isRegistryFillOf(fill, '6929864')).toBe(true);
    expect(isRegistryFillOf(fill, '12-345-67')).toBe(false);
    expect(isRegistryFillOf(null, '69-298-64')).toBe(false);
  });
});

describe('findRegistryFill', () => {
  it('tells what to put into the empty details', async () => {
    const form: PlateForm = formWith('69-298-64', { model: '3 ספורט' });
    const fetcher: typeof fetch = fetcherOf(answerWith([MAZDA_RECORD]));

    expect(await findRegistryFill('69-298-64', (): PlateForm => form, { fetcher })).toEqual({
      plate: '6929864',
      details: { manufacturer: 'מאזדה', year: '2008', vehicleCode: '0292' },
    });
  });

  it('does not ask when the form has all the details', async () => {
    const form: PlateForm = formWith('69-298-64', MAZDA);
    const fetcher: typeof fetch = fetcherOf(answerWith([MAZDA_RECORD]));

    expect(await findRegistryFill('69-298-64', (): PlateForm => form, { fetcher })).toBeNull();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('drops the answer when the plate changed during the wait', async () => {
    let form: PlateForm = formWith('69-298-64');
    const fetcher: typeof fetch = vi.fn(async (): Promise<Response> => {
      form = formWith('12-345-67');
      return answerWith([MAZDA_RECORD]);
    });

    expect(await findRegistryFill('69-298-64', (): PlateForm => form, { fetcher })).toBeNull();
  });

  it('returns null when the registry does not know the plate', async () => {
    const form: PlateForm = formWith('12-345-67');

    expect(await findRegistryFill('12-345-67', (): PlateForm => form, { fetcher: fetcherOf(answerWith([])) })).toBeNull();
  });
});
