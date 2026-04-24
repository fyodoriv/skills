import { describe, it, expect } from 'vitest';
import { resolveLockEntrySource } from '../src/install.ts';
import type { LocalSkillLockEntry } from '../src/local-lock.ts';

describe('resolveLockEntrySource', () => {
  it('returns source for github entries (no sourceUrl)', () => {
    const entry: LocalSkillLockEntry = {
      source: 'vercel-labs/skills',
      sourceType: 'github',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('vercel-labs/skills');
  });

  it('appends ref with `#` separator for github entries', () => {
    const entry: LocalSkillLockEntry = {
      source: 'org/repo',
      ref: 'feature/x',
      sourceType: 'github',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('org/repo#feature/x');
  });

  // #666: well-known entries store hostname in `source` (for telemetry) and
  // the full URL in `sourceUrl`. Without using `sourceUrl`, experimental_install
  // misclassifies the hostname as a git source and clone fails.
  it('prefers sourceUrl over source for well-known entries (fixes #666)', () => {
    const entry: LocalSkillLockEntry = {
      source: 'react-spectrum.adobe.com',
      sourceUrl: 'https://react-spectrum.adobe.com',
      sourceType: 'well-known',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('https://react-spectrum.adobe.com');
  });

  it('preserves subpath in sourceUrl for well-known entries (fixes #666)', () => {
    const entry: LocalSkillLockEntry = {
      source: 'mintlify.com',
      sourceUrl: 'https://mintlify.com/docs',
      sourceType: 'well-known',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('https://mintlify.com/docs');
  });

  // Backward-compat: lock files written before #666 had no sourceUrl. Recover
  // the well-known URL by prepending `https://` so old lock files restore.
  it('recovers well-known URL from hostname-only source (legacy lock, fixes #666)', () => {
    const entry: LocalSkillLockEntry = {
      source: 'react-spectrum.adobe.com',
      sourceType: 'well-known',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('https://react-spectrum.adobe.com');
  });

  it('does not double-prefix when legacy well-known source already starts with http (fixes #666)', () => {
    // Defensive: in case some path wrote the URL into `source` directly.
    const entry: LocalSkillLockEntry = {
      source: 'https://react-spectrum.adobe.com',
      sourceType: 'well-known',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('https://react-spectrum.adobe.com');
  });

  it('does not prefix `https://` for non-well-known sources (fixes #666)', () => {
    // Github shorthand `org/repo` must NOT become `https://org/repo` — the
    // recovery logic is well-known-specific.
    const entry: LocalSkillLockEntry = {
      source: 'vercel-labs/skills',
      sourceType: 'github',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('vercel-labs/skills');
  });

  it('combines well-known sourceUrl with ref correctly', () => {
    const entry: LocalSkillLockEntry = {
      source: 'mintlify.com',
      sourceUrl: 'https://mintlify.com/docs',
      ref: 'v1.2',
      sourceType: 'well-known',
      computedHash: 'abc',
    };
    expect(resolveLockEntrySource(entry)).toBe('https://mintlify.com/docs#v1.2');
  });
});
