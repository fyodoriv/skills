import { describe, it, expect } from 'vitest';
import {
  buildLocalUpdateAddArgs,
  buildUpdateInstallSource,
  formatSourceInput,
} from './update-source.ts';

describe('update-source', () => {
  describe('formatSourceInput', () => {
    it('appends ref fragment when provided', () => {
      expect(formatSourceInput('https://github.com/owner/repo.git', 'feature/install')).toBe(
        'https://github.com/owner/repo.git#feature/install'
      );
    });

    it('returns source unchanged when ref is missing', () => {
      expect(formatSourceInput('https://github.com/owner/repo.git')).toBe(
        'https://github.com/owner/repo.git'
      );
    });
  });

  describe('buildUpdateInstallSource', () => {
    it('builds root-level install source without trailing slash', () => {
      const result = buildUpdateInstallSource({
        source: 'owner/repo',
        sourceUrl: 'https://github.com/owner/repo.git',
        ref: 'feature/install',
        skillPath: 'SKILL.md',
      });
      expect(result).toBe('owner/repo#feature/install');
    });

    it('builds nested skill install source with ref', () => {
      const result = buildUpdateInstallSource({
        source: 'owner/repo',
        sourceUrl: 'https://github.com/owner/repo.git',
        ref: 'feature/install',
        skillPath: 'skills/my-skill/SKILL.md',
      });
      expect(result).toBe('owner/repo/skills/my-skill#feature/install');
    });

    it('falls back to sourceUrl when skillPath is missing', () => {
      const result = buildUpdateInstallSource({
        source: 'owner/repo',
        sourceUrl: 'https://github.com/owner/repo.git',
        ref: 'feature/install',
      });
      expect(result).toBe('https://github.com/owner/repo.git#feature/install');
    });
  });

  // Regression guard for #982 — project-scope `skills update <name>` must
  // narrow the re-install to the named skill. Without `-s <name>` the local
  // lock's bare-repo `installUrl` would re-install every sibling skill in
  // the source repo.
  describe('buildLocalUpdateAddArgs', () => {
    it('passes -s <skill-name> so a bare repo URL does not expand to every skill in the source', () => {
      expect(buildLocalUpdateAddArgs('Ben2pc/g-claude-code-plugins', 'deep-review')).toEqual([
        'add',
        'Ben2pc/g-claude-code-plugins',
        '-s',
        'deep-review',
        '-y',
      ]);
    });

    it('preserves the full install URL including ref', () => {
      expect(buildLocalUpdateAddArgs('owner/repo#feature/my-branch', 'only-this-skill')).toEqual([
        'add',
        'owner/repo#feature/my-branch',
        '-s',
        'only-this-skill',
        '-y',
      ]);
    });
  });
});
