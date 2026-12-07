import { describe, expect, it } from 'vitest';
import {
  backupFileName,
  backupFolderName,
  expiredBackupFiles,
  isAllowedOrigin,
  parseOriginList,
  signState,
  verifyState,
  type ConnectState,
  type DriveFile,
} from './driveBackup';

const SECRET = 'test-secret';
const NOW = Date.parse('2026-12-07T21:00:00Z');

const state: ConnectState = {
  garageId: 'garage-1',
  userId: 'user-1',
  origin: 'https://app.example',
  expiresAt: NOW + 60_000,
};

describe('connect state', () => {
  it('comes back unchanged when the signature is correct', async () => {
    const token = await signState(state, SECRET);

    expect(await verifyState(token, SECRET, NOW)).toEqual(state);
  });

  it('is refused when another secret signed it', async () => {
    const token = await signState(state, 'another-secret');

    expect(await verifyState(token, SECRET, NOW)).toBeNull();
  });

  it('is refused when somebody changes the garage', async () => {
    const token = await signState(state, SECRET);
    const forged = await signState({ ...state, garageId: 'garage-2' }, 'another-secret');
    const mixed = `${forged.split('.')[0]}.${token.split('.')[1]}`;

    expect(await verifyState(mixed, SECRET, NOW)).toBeNull();
  });

  it('is refused after it expires', async () => {
    const token = await signState(state, SECRET);

    expect(await verifyState(token, SECRET, state.expiresAt + 1)).toBeNull();
  });

  it('is refused when it is not a token', async () => {
    expect(await verifyState('nonsense', SECRET, NOW)).toBeNull();
    expect(await verifyState('a.b', SECRET, NOW)).toBeNull();
  });
});

describe('return origins', () => {
  const allowed = parseOriginList(' https://app.example/ , http://localhost:5173 ,, ');

  it('reads the list from the setting text', () => {
    expect(allowed).toEqual(['https://app.example', 'http://localhost:5173']);
  });

  it('accepts an address from the list', () => {
    expect(isAllowedOrigin('https://app.example', allowed)).toBe(true);
    expect(isAllowedOrigin('http://localhost:5173/', allowed)).toBe(true);
  });

  it('refuses an address that is not in the list', () => {
    expect(isAllowedOrigin('https://evil.example', allowed)).toBe(false);
    expect(isAllowedOrigin('https://app.example.evil.example', allowed)).toBe(false);
  });

  it('refuses a request with no address, also when the list is empty', () => {
    expect(isAllowedOrigin('', allowed)).toBe(false);
    expect(isAllowedOrigin('', [])).toBe(false);
  });
});

describe('backup file name', () => {
  it('holds the date and the time in Israel in winter', () => {
    expect(backupFileName(new Date('2026-12-07T21:00:00Z'))).toBe('garagiox-backup-2026-12-07-2300.json.gz');
  });

  it('holds the date and the time in Israel in summer', () => {
    expect(backupFileName(new Date('2026-07-01T20:00:00Z'))).toBe('garagiox-backup-2026-07-01-2300.json.gz');
  });

  it('uses the Israel date after midnight UTC', () => {
    expect(backupFileName(new Date('2026-12-07T22:30:00Z'))).toBe('garagiox-backup-2026-12-08-0030.json.gz');
  });
});

describe('backup folder name', () => {
  it('holds the garage name', () => {
    expect(backupFolderName(' מוסך שרון ')).toBe('Garagiox - גיבוי - מוסך שרון');
  });

  it('has a fallback for a garage with no name', () => {
    expect(backupFolderName('  ')).toBe('Garagiox - גיבוי');
  });
});

describe('expired backup files', () => {
  const file = (name: string, createdTime: string): DriveFile => ({ id: name, name, createdTime });

  it('returns only our files that are older than the keep period', () => {
    const files: DriveFile[] = [
      file('garagiox-backup-2026-11-01-2300.json.gz', '2026-11-01T21:00:00Z'),
      file('garagiox-backup-2026-12-06-2300.json.gz', '2026-12-06T21:00:00Z'),
      file('holiday-photos.zip', '2020-01-01T00:00:00Z'),
    ];

    expect(expiredBackupFiles(files, NOW).map((expired) => expired.name))
      .toEqual(['garagiox-backup-2026-11-01-2300.json.gz']);
  });

  it('keeps a file whose date Google did not give', () => {
    const files: DriveFile[] = [file('garagiox-backup-2026-01-01-2300.json.gz', '')];

    expect(expiredBackupFiles(files, NOW)).toEqual([]);
  });
});
