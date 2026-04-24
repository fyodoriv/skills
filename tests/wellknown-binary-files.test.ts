/**
 * Regression tests for issue #953:
 * "npx skills add corrupts binary files from well-known sources and can
 *  increase file size"
 *
 * The `well-known` flow used to call `await response.text()` and write the
 * resulting string back to disk with `'utf-8'` encoding. Any non-UTF-8
 * bytes (executables, images, fonts, archives) were replaced with
 * U+FFFD before writing, mangling the file and inflating its size.
 *
 * After the fix, every fetched file is held as raw `Uint8Array` and
 * written byte-for-byte. These tests mock `fetch` so we don't depend on
 * a live well-known endpoint, and assert byte-level round-trip.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { existsSync, mkdirSync, rmSync, readFileSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { WellKnownProvider } from '../src/providers/wellknown.ts';
import { installWellKnownSkillForAgent } from '../src/installer.ts';

// A short byte sequence with high-bit + control bytes that, when treated
// as UTF-8 text and re-encoded, produces a different byte sequence.
const BINARY_PAYLOAD = new Uint8Array([
  0x7f,
  0x45,
  0x4c,
  0x46, // ELF magic — start of any Linux executable
  0x00,
  0x80,
  0xff,
  0xfe, // mixed control / high-bit bytes
  0xc0,
  0xc1,
  0xf5,
  0xfe, // bytes that are *invalid* in UTF-8 (no leading 1)
  0xed,
  0xa0,
  0x80, // surrogate-half — invalid UTF-8
  0x00, // embedded NUL
]);

// SKILL.md content as bytes (UTF-8 — but kept as bytes through the pipeline).
const SKILL_MD_CONTENT = `---
name: binary-test-skill
description: A skill with a binary asset
---

# Binary Test Skill
`;
const SKILL_MD_BYTES = new TextEncoder().encode(SKILL_MD_CONTENT);

function mockFetch(routes: Record<string, Uint8Array>) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input.toString();
    const bytes = routes[url];
    if (!bytes) {
      return new Response(null, { status: 404 });
    }
    // Wrap in a Response with an arrayBuffer that returns the exact bytes.
    return new Response(bytes, { status: 200 });
  });
}

describe('WellKnownProvider binary files (issue #953)', () => {
  let originalFetch: typeof fetch;

  beforeEach(() => {
    originalFetch = globalThis.fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('preserves binary bytes through fetchSkillByEntry — no corruption, no size growth', async () => {
    const baseUrl = 'https://example.com';
    const wellKnownPath = '.well-known/agent-skills';
    const skillName = 'binary-test-skill';
    const skillBaseUrl = `${baseUrl}/${wellKnownPath}/${skillName}`;
    const binaryFilePath = 'scripts/native-binary';

    globalThis.fetch = mockFetch({
      [`${skillBaseUrl}/SKILL.md`]: SKILL_MD_BYTES,
      [`${skillBaseUrl}/${binaryFilePath}`]: BINARY_PAYLOAD,
    }) as unknown as typeof fetch;

    const provider = new WellKnownProvider();
    const skill = await provider.fetchSkillByEntry(
      baseUrl,
      {
        name: skillName,
        description: 'A skill with a binary asset',
        files: ['SKILL.md', binaryFilePath],
      },
      wellKnownPath
    );

    expect(skill).not.toBeNull();
    expect(skill!.files.size).toBe(2);

    // SKILL.md round-trips as bytes.
    const skillMd = skill!.files.get('SKILL.md')!;
    expect(skillMd).toBeInstanceOf(Uint8Array);
    expect(Array.from(skillMd)).toEqual(Array.from(SKILL_MD_BYTES));

    // The binary file's bytes must be exactly preserved — same length,
    // same content, no replacement characters or encoding-induced growth.
    const binaryStored = skill!.files.get(binaryFilePath)!;
    expect(binaryStored).toBeInstanceOf(Uint8Array);
    expect(binaryStored.length).toBe(BINARY_PAYLOAD.length);
    expect(Array.from(binaryStored)).toEqual(Array.from(BINARY_PAYLOAD));
  });

  it('writes binary bytes to disk byte-for-byte through installWellKnownSkillForAgent', async () => {
    const baseUrl = 'https://example.com';
    const wellKnownPath = '.well-known/agent-skills';
    const skillName = 'binary-test-skill';
    const skillBaseUrl = `${baseUrl}/${wellKnownPath}/${skillName}`;
    const binaryFilePath = 'scripts/native-binary';

    globalThis.fetch = mockFetch({
      [`${skillBaseUrl}/SKILL.md`]: SKILL_MD_BYTES,
      [`${skillBaseUrl}/${binaryFilePath}`]: BINARY_PAYLOAD,
    }) as unknown as typeof fetch;

    const provider = new WellKnownProvider();
    const skill = await provider.fetchSkillByEntry(
      baseUrl,
      {
        name: skillName,
        description: 'A skill with a binary asset',
        files: ['SKILL.md', binaryFilePath],
      },
      wellKnownPath
    );
    expect(skill).not.toBeNull();

    const cwd = join(tmpdir(), `skills-953-${Date.now()}`);
    mkdirSync(cwd, { recursive: true });
    try {
      const result = await installWellKnownSkillForAgent(skill!, 'claude-code', {
        global: false,
        cwd,
        mode: 'copy',
      });
      expect(result.success).toBe(true);

      // Binary file bytes must match — read the disk and compare.
      const onDisk = readFileSync(join(result.path, binaryFilePath));
      expect(onDisk.length).toBe(BINARY_PAYLOAD.length);
      expect(Array.from(onDisk)).toEqual(Array.from(BINARY_PAYLOAD));

      // SKILL.md also matches.
      const skillMdOnDisk = readFileSync(join(result.path, 'SKILL.md'));
      expect(Array.from(skillMdOnDisk)).toEqual(Array.from(SKILL_MD_BYTES));
    } finally {
      if (existsSync(cwd)) rmSync(cwd, { recursive: true, force: true });
    }
  });

  it('does not inflate file size for binary content', async () => {
    // The original bug also reported file-size growth: re-encoding broken
    // UTF-8 as UTF-8 *adds* bytes for replacement chars (3 bytes per
    // U+FFFD instead of the 1-byte invalid input). This test guards
    // against any future regression where the bytes are accidentally
    // re-decoded somewhere.
    const baseUrl = 'https://example.com';
    const wellKnownPath = '.well-known/agent-skills';
    const skillName = 'binary-test-skill';
    const skillBaseUrl = `${baseUrl}/${wellKnownPath}/${skillName}`;
    const binaryFilePath = 'large-binary.bin';

    // 4 KB of mostly-invalid-UTF-8 bytes.
    const large = new Uint8Array(4096);
    for (let i = 0; i < large.length; i++) {
      large[i] = (i * 7 + 13) & 0xff;
    }

    globalThis.fetch = mockFetch({
      [`${skillBaseUrl}/SKILL.md`]: SKILL_MD_BYTES,
      [`${skillBaseUrl}/${binaryFilePath}`]: large,
    }) as unknown as typeof fetch;

    const provider = new WellKnownProvider();
    const skill = await provider.fetchSkillByEntry(
      baseUrl,
      {
        name: skillName,
        description: 'A skill with a 4KB binary asset',
        files: ['SKILL.md', binaryFilePath],
      },
      wellKnownPath
    );
    expect(skill).not.toBeNull();

    const cwd = join(tmpdir(), `skills-953-size-${Date.now()}`);
    mkdirSync(cwd, { recursive: true });
    try {
      const result = await installWellKnownSkillForAgent(skill!, 'claude-code', {
        global: false,
        cwd,
        mode: 'copy',
      });
      expect(result.success).toBe(true);

      const onDisk = readFileSync(join(result.path, binaryFilePath));
      expect(onDisk.length).toBe(large.length); // Exactly 4096, not larger.
      expect(Array.from(onDisk)).toEqual(Array.from(large));
    } finally {
      if (existsSync(cwd)) rmSync(cwd, { recursive: true, force: true });
    }
  });
});
