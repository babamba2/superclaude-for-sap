import { describe, expect, it } from 'vitest';
// @ts-expect-error plain mjs helper without types
import { normalizeTier } from '../../scripts/lib/profile-resolve.mjs';

describe('normalizeTier', () => {
  it('keeps the three canonical tiers (any case, spaces, quotes)', () => {
    expect(normalizeTier('DEV')).toBe('DEV');
    expect(normalizeTier(' qa ')).toBe('QA');
    expect(normalizeTier('"prd"')).toBe('PRD');
  });

  it('treats an unset or empty value as DEV, the documented default', () => {
    for (const v of [undefined, null, '', '   ']) expect(normalizeTier(v)).toBe('DEV');
  });

  it('fails closed: a set but unknown value is PRD, never DEV', () => {
    for (const v of ['QAS', 'PROD', 'production', 'x', 'dve', 'DEV2', '0']) expect(normalizeTier(v)).toBe('PRD');
  });
});
