import { describe, it, expect } from 'vitest';
import { createHash } from 'crypto';
import {
  V02_SCHEMA_URI,
  isV02Schema,
  isValidSkillName,
  isValidSkillEntryV02,
  isValidV02Index,
  resolveArtifactUrl,
  computeArtifactDigest,
  verifyArtifactDigest,
} from './wellknown-v02-schema.ts';

/**
 * These tests mirror the v0.2.0 examples from the cloudflare/agent-skills-discovery-rfc
 * spec and the bug reports in vercel-labs/skills#985 and #949.
 */

describe('isV02Schema', () => {
  it('returns true for the canonical $schema URI', () => {
    expect(isV02Schema({ $schema: V02_SCHEMA_URI, skills: [] })).toBe(true);
  });

  it('returns false for v0.1.0 indexes (no $schema field)', () => {
    expect(isV02Schema({ skills: [{ name: 'x', description: 'y', files: ['SKILL.md'] }] })).toBe(
      false
    );
  });

  it('returns false for unrecognized $schema URIs (forward-incompat versions)', () => {
    expect(
      isV02Schema({
        $schema: 'https://schemas.agentskills.io/discovery/0.3.0/schema.json',
        skills: [],
      })
    ).toBe(false);
  });

  it('returns false for null/undefined/non-object input', () => {
    expect(isV02Schema(null)).toBe(false);
    expect(isV02Schema(undefined)).toBe(false);
    expect(isV02Schema('string')).toBe(false);
    expect(isV02Schema(42)).toBe(false);
  });
});

describe('isValidSkillName', () => {
  it('accepts canonical multi-character names', () => {
    expect(isValidSkillName('mockaton')).toBe(true);
    expect(isValidSkillName('code-review')).toBe(true);
    expect(isValidSkillName('a-b-c')).toBe(true);
    expect(isValidSkillName('git-workflow')).toBe(true);
  });

  it('accepts a single alphanumeric character', () => {
    expect(isValidSkillName('a')).toBe(true);
    expect(isValidSkillName('z')).toBe(true);
    expect(isValidSkillName('0')).toBe(true);
    expect(isValidSkillName('9')).toBe(true);
  });

  it('rejects names with leading hyphen', () => {
    expect(isValidSkillName('-leading')).toBe(false);
  });

  it('rejects names with trailing hyphen', () => {
    expect(isValidSkillName('trailing-')).toBe(false);
  });

  it('rejects names with consecutive hyphens', () => {
    expect(isValidSkillName('a--b')).toBe(false);
    expect(isValidSkillName('foo--bar--baz')).toBe(false);
  });

  it('rejects names with uppercase letters', () => {
    expect(isValidSkillName('Foo')).toBe(false);
    expect(isValidSkillName('CODE-REVIEW')).toBe(false);
  });

  it('rejects names with disallowed characters', () => {
    expect(isValidSkillName('foo.bar')).toBe(false);
    expect(isValidSkillName('foo_bar')).toBe(false);
    expect(isValidSkillName('foo bar')).toBe(false);
    expect(isValidSkillName('foo/bar')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidSkillName('')).toBe(false);
  });

  it('rejects names exceeding 64 characters', () => {
    expect(isValidSkillName('a'.repeat(64))).toBe(true);
    expect(isValidSkillName('a'.repeat(65))).toBe(false);
  });
});

describe('isValidSkillEntryV02', () => {
  // Real example from issue #985 (mockaton case)
  const mockatonEntry = {
    name: 'mockaton',
    type: 'skill-md',
    description: 'How to handle HTTP API mocks with Mockaton',
    url: '/.well-known/agent-skills/mockaton/SKILLS.md',
    digest: 'sha256:afe84596861e679b7b0ef2cbe0860173a3dcda4859b4a092894335387547e50f',
  };

  // Real example from issue #985 comment (createos.nodeops.network case)
  const createosEntry = {
    name: 'createos',
    type: 'archive',
    description: 'CreateOS deployment skill',
    url: '/.well-known/agent-skills/createos.tar.gz',
    digest: 'sha256:7b1d617af990870f6d5247a2df3d3b652722f31444cdf6939129f670285ca8f3',
  };

  it('accepts a valid skill-md entry (real-world mockaton case)', () => {
    expect(isValidSkillEntryV02(mockatonEntry)).toBe(true);
  });

  it('accepts a valid archive entry (real-world createos case)', () => {
    expect(isValidSkillEntryV02(createosEntry)).toBe(true);
  });

  it('rejects entries with a v0.1.0 shape (missing type/url/digest, has files)', () => {
    expect(
      isValidSkillEntryV02({
        name: 'old-shape',
        description: 'Has the legacy files array',
        files: ['SKILL.md'],
      })
    ).toBe(false);
  });

  it('rejects entries with an unrecognized type', () => {
    expect(isValidSkillEntryV02({ ...mockatonEntry, type: 'mintlify' })).toBe(false);
    expect(isValidSkillEntryV02({ ...mockatonEntry, type: 'tar.gz' })).toBe(false);
  });

  it('rejects entries missing required fields', () => {
    const { name: _n, ...noName } = mockatonEntry;
    const { type: _t, ...noType } = mockatonEntry;
    const { description: _d, ...noDesc } = mockatonEntry;
    const { url: _u, ...noUrl } = mockatonEntry;
    const { digest: _g, ...noDigest } = mockatonEntry;
    expect(isValidSkillEntryV02(noName)).toBe(false);
    expect(isValidSkillEntryV02(noType)).toBe(false);
    expect(isValidSkillEntryV02(noDesc)).toBe(false);
    expect(isValidSkillEntryV02(noUrl)).toBe(false);
    expect(isValidSkillEntryV02(noDigest)).toBe(false);
  });

  it('rejects entries with a malformed digest (wrong algorithm)', () => {
    expect(
      isValidSkillEntryV02({
        ...mockatonEntry,
        digest: 'md5:afe84596861e679b7b0ef2cbe0860173',
      })
    ).toBe(false);
  });

  it('rejects entries with a malformed digest (uppercase hex)', () => {
    expect(
      isValidSkillEntryV02({
        ...mockatonEntry,
        digest: 'sha256:AFE84596861E679B7B0EF2CBE0860173A3DCDA4859B4A092894335387547E50F',
      })
    ).toBe(false);
  });

  it('rejects entries with a malformed digest (wrong hex length)', () => {
    expect(
      isValidSkillEntryV02({
        ...mockatonEntry,
        digest: 'sha256:afe84596861e679b',
      })
    ).toBe(false);
  });

  it('rejects entries with empty url or description', () => {
    expect(isValidSkillEntryV02({ ...mockatonEntry, url: '' })).toBe(false);
    expect(isValidSkillEntryV02({ ...mockatonEntry, description: '' })).toBe(false);
  });

  it('rejects entries with invalid skill name', () => {
    expect(isValidSkillEntryV02({ ...mockatonEntry, name: '-bad' })).toBe(false);
    expect(isValidSkillEntryV02({ ...mockatonEntry, name: 'CAPS' })).toBe(false);
  });
});

describe('isValidV02Index', () => {
  const validIndex = {
    $schema: V02_SCHEMA_URI,
    skills: [
      {
        name: 'mockaton',
        type: 'skill-md',
        description: 'mocks',
        url: '/.well-known/agent-skills/mockaton/SKILL.md',
        digest: 'sha256:afe84596861e679b7b0ef2cbe0860173a3dcda4859b4a092894335387547e50f',
      },
    ],
  };

  it('accepts a valid v0.2.0 index', () => {
    expect(isValidV02Index(validIndex)).toBe(true);
  });

  it('accepts an empty skills array', () => {
    expect(isValidV02Index({ $schema: V02_SCHEMA_URI, skills: [] })).toBe(true);
  });

  it('rejects an index without $schema', () => {
    const { $schema: _s, ...noSchema } = validIndex;
    expect(isValidV02Index(noSchema)).toBe(false);
  });

  it('rejects an index with an unrecognized $schema', () => {
    expect(
      isValidV02Index({
        ...validIndex,
        $schema: 'https://example.com/schemas/skills/0.3.0.json',
      })
    ).toBe(false);
  });

  it('rejects an index where skills is not an array', () => {
    expect(isValidV02Index({ $schema: V02_SCHEMA_URI, skills: 'not-an-array' })).toBe(false);
    expect(isValidV02Index({ $schema: V02_SCHEMA_URI, skills: { a: 1 } })).toBe(false);
  });

  it('rejects an index when ANY entry is invalid (whole-index strict)', () => {
    expect(
      isValidV02Index({
        $schema: V02_SCHEMA_URI,
        skills: [
          validIndex.skills[0],
          {
            name: 'bad',
            type: 'wrong-type',
            description: 'x',
            url: 'y',
            digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
          },
        ],
      })
    ).toBe(false);
  });
});

describe('resolveArtifactUrl', () => {
  const indexUrl = 'https://mockaton.com/.well-known/agent-skills/index.json';

  it('resolves path-absolute URLs against the index origin', () => {
    expect(resolveArtifactUrl(indexUrl, '/.well-known/agent-skills/mockaton/SKILL.md')).toBe(
      'https://mockaton.com/.well-known/agent-skills/mockaton/SKILL.md'
    );
  });

  it('returns absolute URLs unchanged', () => {
    expect(
      resolveArtifactUrl(indexUrl, 'https://cdn.example.com/v2/skills/code-review/SKILL.md')
    ).toBe('https://cdn.example.com/v2/skills/code-review/SKILL.md');
  });

  it('resolves relative URLs against the index URL DIRECTORY (not the file)', () => {
    expect(resolveArtifactUrl(indexUrl, 'mockaton/SKILL.md')).toBe(
      'https://mockaton.com/.well-known/agent-skills/mockaton/SKILL.md'
    );
  });

  it('handles path-absolute URLs with a different scheme/host than the index', () => {
    // Path-absolute always resolves against the INDEX origin, not the entry origin.
    expect(
      resolveArtifactUrl('https://example.com/path/index.json', '/skills/mockaton/SKILL.md')
    ).toBe('https://example.com/skills/mockaton/SKILL.md');
  });

  it('handles different protocols (http vs https)', () => {
    expect(resolveArtifactUrl('http://localhost:3000/index.json', '/x/SKILL.md')).toBe(
      'http://localhost:3000/x/SKILL.md'
    );
  });
});

describe('computeArtifactDigest', () => {
  it('computes a sha256 digest formatted as sha256:{hex}', () => {
    const bytes = new TextEncoder().encode('hello world');
    const expected = createHash('sha256').update(bytes).digest('hex');
    expect(computeArtifactDigest(bytes)).toBe(`sha256:${expected}`);
  });

  it('uses lowercase hex (matching spec)', () => {
    const bytes = new TextEncoder().encode('test');
    const result = computeArtifactDigest(bytes);
    expect(result).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(result).not.toMatch(/[A-F]/);
  });

  it('produces a 64-char hex digest', () => {
    const bytes = new TextEncoder().encode('any payload');
    const result = computeArtifactDigest(bytes);
    expect(result.slice('sha256:'.length).length).toBe(64);
  });
});

describe('verifyArtifactDigest', () => {
  it('returns true when bytes match the declared digest', () => {
    const bytes = new TextEncoder().encode('SKILL.md content');
    const declared = computeArtifactDigest(bytes);
    expect(verifyArtifactDigest(declared, bytes)).toBe(true);
  });

  it('returns false when bytes do not match the declared digest', () => {
    const declared = 'sha256:0000000000000000000000000000000000000000000000000000000000000000';
    const bytes = new TextEncoder().encode('SKILL.md content');
    expect(verifyArtifactDigest(declared, bytes)).toBe(false);
  });

  it('returns false when the declared digest is malformed', () => {
    const bytes = new TextEncoder().encode('content');
    expect(verifyArtifactDigest('not-a-digest', bytes)).toBe(false);
    expect(verifyArtifactDigest('sha256:short', bytes)).toBe(false);
  });

  it('returns false even if computed digest happens to equal a malformed declared digest', () => {
    // Sanity: malformed declared digest never validates, even when the
    // hex characters of `computeArtifactDigest()` would coincidentally match.
    const bytes = new TextEncoder().encode('content');
    expect(verifyArtifactDigest('SHA256:abc', bytes)).toBe(false); // wrong case prefix
  });
});
