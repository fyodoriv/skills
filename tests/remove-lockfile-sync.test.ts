import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { removeCommand } from '../src/remove.ts';
import * as agentsModule from '../src/agents.ts';

// Regression tests for GitHub issue #808: `skills remove <name>` must
// update `skills-lock.json` so the lockfile doesn't end up describing a
// skill that no longer exists on disk.

vi.mock('../src/agents.ts', async () => {
  const actual = await vi.importActual('../src/agents.ts');
  return {
    ...actual,
    detectInstalledAgents: vi.fn(),
  };
});

describe('removeCommand updates skills-lock.json (issue #808)', () => {
  let tempDir: string;
  let oldCwd: string;

  beforeEach(async () => {
    tempDir = await resolve(join(tmpdir(), 'skills-remove-lockfile-test-' + Date.now()));
    await mkdir(tempDir, { recursive: true });
    oldCwd = process.cwd();
    process.chdir(tempDir);

    // Minimal project-scoped agent dir structure.
    await mkdir(join(tempDir, '.agents/skills'), { recursive: true });
    await mkdir(join(tempDir, '.claude/skills'), { recursive: true });
  });

  afterEach(async () => {
    process.chdir(oldCwd);
    await rm(tempDir, { recursive: true, force: true });
  });

  it('removes the skill entry from skills-lock.json after project-scope remove', async () => {
    const skillName = 'lock-tracked-skill';
    const canonicalPath = join(tempDir, '.agents/skills', skillName);
    const claudePath = join(tempDir, '.claude/skills', skillName);

    // Seed: canonical skill dir + agent symlink + a lockfile entry that
    // mirrors what `skills add` would have produced.
    await mkdir(canonicalPath, { recursive: true });
    await writeFile(join(canonicalPath, 'SKILL.md'), '# Test');
    await symlink(canonicalPath, claudePath, 'junction');

    const lockBefore = {
      version: 1,
      skills: {
        [skillName]: {
          source: 'owner/repo',
          sourceType: 'github',
          computedHash: 'aaaaaaaa',
        },
        'other-skill': {
          source: 'owner/other',
          sourceType: 'github',
          computedHash: 'bbbbbbbb',
        },
      },
    };
    await writeFile(
      join(tempDir, 'skills-lock.json'),
      JSON.stringify(lockBefore, null, 2) + '\n',
      'utf-8'
    );

    vi.mocked(agentsModule.detectInstalledAgents).mockResolvedValue(['claude-code']);

    await removeCommand([skillName], { yes: true });

    const lockContent = await readFile(join(tempDir, 'skills-lock.json'), 'utf-8');
    const lockAfter = JSON.parse(lockContent) as {
      version: number;
      skills: Record<string, unknown>;
    };

    // Removed entry is gone.
    expect(lockAfter.skills[skillName]).toBeUndefined();
    // Unrelated entry is preserved verbatim.
    expect(lockAfter.skills['other-skill']).toEqual(lockBefore.skills['other-skill']);
    // Version is preserved.
    expect(lockAfter.version).toBe(1);
  });

  it('does not crash when removing a skill that has no lockfile entry', async () => {
    const skillName = 'untracked-skill';
    const canonicalPath = join(tempDir, '.agents/skills', skillName);
    const claudePath = join(tempDir, '.claude/skills', skillName);

    await mkdir(canonicalPath, { recursive: true });
    await writeFile(join(canonicalPath, 'SKILL.md'), '# Test');
    await symlink(canonicalPath, claudePath, 'junction');

    // skills-lock.json exists but doesn't list this skill.
    const lockBefore = {
      version: 1,
      skills: {
        'other-skill': {
          source: 'owner/other',
          sourceType: 'github',
          computedHash: 'cccccccc',
        },
      },
    };
    await writeFile(
      join(tempDir, 'skills-lock.json'),
      JSON.stringify(lockBefore, null, 2) + '\n',
      'utf-8'
    );

    vi.mocked(agentsModule.detectInstalledAgents).mockResolvedValue(['claude-code']);

    // Should not throw.
    await expect(removeCommand([skillName], { yes: true })).resolves.not.toThrow();

    const lockContent = await readFile(join(tempDir, 'skills-lock.json'), 'utf-8');
    const lockAfter = JSON.parse(lockContent) as { skills: Record<string, unknown> };
    expect(lockAfter.skills['other-skill']).toEqual(lockBefore.skills['other-skill']);
  });

  it('does not touch skills-lock.json when the project has no lockfile at all', async () => {
    const skillName = 'no-lockfile-skill';
    const canonicalPath = join(tempDir, '.agents/skills', skillName);
    const claudePath = join(tempDir, '.claude/skills', skillName);

    await mkdir(canonicalPath, { recursive: true });
    await writeFile(join(canonicalPath, 'SKILL.md'), '# Test');
    await symlink(canonicalPath, claudePath, 'junction');

    vi.mocked(agentsModule.detectInstalledAgents).mockResolvedValue(['claude-code']);

    await removeCommand([skillName], { yes: true });

    // Local lockfile should not be auto-created just from running remove.
    await expect(readFile(join(tempDir, 'skills-lock.json'), 'utf-8')).rejects.toThrow();
  });
});
