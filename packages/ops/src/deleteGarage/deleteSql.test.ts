import { describe, expect, it } from 'vitest';
import { buildDeleteGarageSql, isUuid } from './deleteSql.ts';

const GARAGE = '6033975C-f419-4494-a5ff-6fdd2904c88a';

describe('the delete statement of a garage', () => {
  it('names the garage one time, in lower case, and no other value', () => {
    const sql = buildDeleteGarageSql(GARAGE, false);

    expect(sql.match(/6033975c-f419-4494-a5ff-6fdd2904c88a/g)).toHaveLength(1);
    expect(sql).not.toContain('6033975C');
  });

  it('is one DO block, so that the database does all of it or none of it', () => {
    const sql = buildDeleteGarageSql(GARAGE, false);

    expect(sql.startsWith('do $delete_garage$')).toBe(true);
    expect(sql.endsWith('$delete_garage$;')).toBe(true);
    expect(sql.match(/\$delete_garage\$/g)).toHaveLength(2);
  });

  it('refuses a garage with issued documents, unless the caller permits it', () => {
    expect(buildDeleteGarageSql(GARAGE, false)).toContain('if not false');
    expect(buildDeleteGarageSql(GARAGE, true)).toContain('if not true');
  });

  it('refuses a value that is not a garage id', () => {
    expect(() => buildDeleteGarageSql("x'; drop table garages; --", false)).toThrow(/Not a garage id/);
    expect(() => buildDeleteGarageSql('', false)).toThrow(/Not a garage id/);
    expect(() => buildDeleteGarageSql(`${GARAGE} or true`, false)).toThrow(/Not a garage id/);
  });

  it('knows a UUID', () => {
    expect(isUuid(GARAGE)).toBe(true);
    expect(isUuid('6033975c')).toBe(false);
  });
});
