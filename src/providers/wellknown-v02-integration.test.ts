import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { createHash } from 'crypto';
import { WellKnownProvider } from './wellknown.ts';
import { V02_SCHEMA_URI } from './wellknown-v02-schema.ts';

/**
 * Integration tests for WellKnownProvider v0.2.0 schema support.
 * Uses a mocked global fetch to simulate well-known server responses.
 *
 * Reproduces the bugs reported in vercel-labs/skills#985 (mockaton.com case)
 * and vercel-labs/skills#949 (RFC 0.2 schema mismatch).
 */

const SKILL_MD_BODY = `---
name: mockaton
description: How to handle HTTP API mocks with Mockaton
---

# Mockaton

This is the body of the SKILL.md.
`;

function sha256Hex(s: string | Uint8Array): string {
  const bytes = typeof s === 'string' ? new TextEncoder().encode(s) : s;
  return createHash('sha256').update(bytes).digest('hex');
}

describe('WellKnownProvider v0.2.0 integration', () => {
  let provider: WellKnownProvider;
  let fetchMock: ReturnType<typeof vi.fn>;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    provider = new WellKnownProvider();
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  /**
   * Fluent helper: respond to a GET with the given JSON body and 200 OK.
   */
  function mockJson(url: string, body: unknown): void {
    fetchMock.mockImplementation(async (requestUrl: string) => {
      if (requestUrl === url) {
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 404 });
    });
  }

  describe('fetchIndex', () => {
    it('detects v0.2.0 schema and returns the typed result', async () => {
      const indexUrl = 'https://mockaton.com/.well-known/agent-skills/index.json';
      mockJson(indexUrl, {
        $schema: V02_SCHEMA_URI,
        skills: [
          {
            name: 'mockaton',
            type: 'skill-md',
            description: 'How to handle HTTP API mocks with Mockaton',
            url: '/.well-known/agent-skills/mockaton/SKILL.md',
            digest: `sha256:${sha256Hex(SKILL_MD_BODY)}`,
          },
        ],
      });

      const result = await provider.fetchIndex('https://mockaton.com');

      expect(result).not.toBeNull();
      expect(result?.schemaVersion).toBe('v0.2.0');
      expect(result?.indexUrl).toBe(indexUrl);
      expect(result?.index.skills).toHaveLength(1);
    });

    it('detects v0.1.0 schema (no $schema field) and returns the typed result', async () => {
      const indexUrl = 'https://example.com/.well-known/agent-skills/index.json';
      mockJson(indexUrl, {
        skills: [
          {
            name: 'sample',
            description: 'A sample skill',
            files: ['SKILL.md'],
          },
        ],
      });

      const result = await provider.fetchIndex('https://example.com');

      expect(result).not.toBeNull();
      expect(result?.schemaVersion).toBe('v0.1.0');
      expect(result?.indexUrl).toBe(indexUrl);
    });

    it('rejects unrecognized $schema URIs (forward-incompat versions)', async () => {
      const indexUrl = 'https://example.com/.well-known/agent-skills/index.json';
      mockJson(indexUrl, {
        $schema: 'https://schemas.agentskills.io/discovery/0.99.0/schema.json',
        skills: [
          {
            name: 'futureskill',
            type: 'skill-md',
            description: 'Future schema',
            url: '/.well-known/agent-skills/futureskill/SKILL.md',
            digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
          },
        ],
      });

      const result = await provider.fetchIndex('https://example.com');
      // SHOULD NOT process unrecognized schemas (per RFC §Versioning)
      expect(result).toBeNull();
    });

    it('rejects v0.1.0 indexes that include a non-canonical $schema', async () => {
      const indexUrl = 'https://example.com/.well-known/agent-skills/index.json';
      mockJson(indexUrl, {
        $schema: 'https://example.com/custom-schema.json',
        skills: [
          {
            name: 'sample',
            description: 'A v0.1.0-shaped skill but with custom $schema',
            files: ['SKILL.md'],
          },
        ],
      });

      const result = await provider.fetchIndex('https://example.com');
      expect(result).toBeNull();
    });
  });

  describe('fetchAllSkills (v0.2.0 skill-md)', () => {
    it('fetches and verifies a v0.2.0 skill-md entry (regression for #985)', async () => {
      const indexUrl = 'https://mockaton.com/.well-known/agent-skills/index.json';
      const skillMdUrl = 'https://mockaton.com/.well-known/agent-skills/mockaton/SKILL.md';
      const correctDigest = `sha256:${sha256Hex(SKILL_MD_BODY)}`;

      fetchMock.mockImplementation(async (requestUrl: string) => {
        if (requestUrl === indexUrl) {
          return new Response(
            JSON.stringify({
              $schema: V02_SCHEMA_URI,
              skills: [
                {
                  name: 'mockaton',
                  type: 'skill-md',
                  description: 'How to handle HTTP API mocks with Mockaton',
                  url: '/.well-known/agent-skills/mockaton/SKILL.md',
                  digest: correctDigest,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (requestUrl === skillMdUrl) {
          return new Response(SKILL_MD_BODY, {
            status: 200,
            headers: { 'Content-Type': 'text/markdown' },
          });
        }
        return new Response(null, { status: 404 });
      });

      const skills = await provider.fetchAllSkills('https://mockaton.com');

      expect(skills).toHaveLength(1);
      const skill = skills[0]!;
      expect(skill.name).toBe('mockaton');
      expect(skill.description).toBe('How to handle HTTP API mocks with Mockaton');
      expect(skill.installName).toBe('mockaton');
      expect(skill.files.size).toBe(1);
      expect(skill.files.get('SKILL.md')).toBe(SKILL_MD_BODY);
      // Normalized indexEntry uses the v0.1.0 shape so downstream consumers work
      expect(skill.indexEntry.files).toEqual(['SKILL.md']);
    });

    it('rejects content with a digest mismatch (tampered or corrupted)', async () => {
      const indexUrl = 'https://example.com/.well-known/agent-skills/index.json';
      const skillMdUrl = 'https://example.com/.well-known/agent-skills/sample/SKILL.md';
      const wrongDigest = `sha256:${sha256Hex('different content')}`;

      fetchMock.mockImplementation(async (requestUrl: string) => {
        if (requestUrl === indexUrl) {
          return new Response(
            JSON.stringify({
              $schema: V02_SCHEMA_URI,
              skills: [
                {
                  name: 'sample',
                  type: 'skill-md',
                  description: 'A sample',
                  url: '/.well-known/agent-skills/sample/SKILL.md',
                  digest: wrongDigest,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (requestUrl === skillMdUrl) {
          return new Response(SKILL_MD_BODY, {
            status: 200,
            headers: { 'Content-Type': 'text/markdown' },
          });
        }
        return new Response(null, { status: 404 });
      });

      // Suppress console.warn (digest mismatch warning expected)
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const skills = await provider.fetchAllSkills('https://example.com');

      expect(skills).toHaveLength(0);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('digest mismatch'));
    });

    it('skips archive entries with a warning (not yet supported)', async () => {
      const indexUrl = 'https://createos.nodeops.network/.well-known/agent-skills/index.json';
      mockJson(indexUrl, {
        $schema: V02_SCHEMA_URI,
        skills: [
          {
            name: 'createos',
            type: 'archive',
            description: 'CreateOS deployment',
            url: '/.well-known/agent-skills/createos.tar.gz',
            digest: 'sha256:7b1d617af990870f6d5247a2df3d3b652722f31444cdf6939129f670285ca8f3',
          },
        ],
      });

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const skills = await provider.fetchAllSkills('https://createos.nodeops.network');

      expect(skills).toHaveLength(0);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringMatching(/archive type not yet supported/));
    });

    it('handles a mixed v0.2.0 index (skill-md installed, archive skipped)', async () => {
      const indexUrl = 'https://example.com/.well-known/agent-skills/index.json';
      const skillMdUrl = 'https://example.com/.well-known/agent-skills/mockaton/SKILL.md';

      fetchMock.mockImplementation(async (requestUrl: string) => {
        if (requestUrl === indexUrl) {
          return new Response(
            JSON.stringify({
              $schema: V02_SCHEMA_URI,
              skills: [
                {
                  name: 'mockaton',
                  type: 'skill-md',
                  description: 'mocks',
                  url: '/.well-known/agent-skills/mockaton/SKILL.md',
                  digest: `sha256:${sha256Hex(SKILL_MD_BODY)}`,
                },
                {
                  name: 'wrangler',
                  type: 'archive',
                  description: 'wrangler bundle',
                  url: '/.well-known/agent-skills/wrangler.tar.gz',
                  digest: 'sha256:0000000000000000000000000000000000000000000000000000000000000000',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (requestUrl === skillMdUrl) {
          return new Response(SKILL_MD_BODY, {
            status: 200,
            headers: { 'Content-Type': 'text/markdown' },
          });
        }
        return new Response(null, { status: 404 });
      });

      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const skills = await provider.fetchAllSkills('https://example.com');

      expect(skills).toHaveLength(1);
      expect(skills[0]!.name).toBe('mockaton');
    });
  });

  describe('fetchAllSkills (v0.1.0 backward compat)', () => {
    it('continues to work with v0.1.0 indexes (no $schema, files-based)', async () => {
      const indexUrl = 'https://legacy.example.com/.well-known/agent-skills/index.json';
      const skillMdUrl = 'https://legacy.example.com/.well-known/agent-skills/legacy/SKILL.md';

      fetchMock.mockImplementation(async (requestUrl: string) => {
        if (requestUrl === indexUrl) {
          return new Response(
            JSON.stringify({
              skills: [
                {
                  name: 'legacy',
                  description: 'A legacy skill',
                  files: ['SKILL.md'],
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (requestUrl === skillMdUrl) {
          return new Response(
            `---
name: legacy
description: A legacy skill
---

# Legacy
`,
            { status: 200, headers: { 'Content-Type': 'text/markdown' } }
          );
        }
        return new Response(null, { status: 404 });
      });

      const skills = await provider.fetchAllSkills('https://legacy.example.com');

      expect(skills).toHaveLength(1);
      expect(skills[0]!.name).toBe('legacy');
    });
  });
});
