/**
 * Regression tests for issue #886:
 *   "Local install from .agent/skills/ deletes source SKILL.md when source
 *    overlaps canonical directory"
 *
 * The bug: `installSkillForAgent` always called
 * `cleanAndCreateDirectory(canonicalDir)` before `copyDirectory(skill.path,
 * canonicalDir)`. When `skill.path` and `canonicalDir` resolved to the same
 * physical directory, the user's source files were `rm -rf`'d before they
 * could be copied — leaving an empty directory and an unhappy user.
 *
 * After the fix, an `isSamePath()` guard skips the clean+copy when source
 * and target are the same physical location. The skill is already in place;
 * the rest of the flow (per-agent symlinks) proceeds as normal.
 */

import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { installSkillForAgent } from '../src/installer.ts';

const SKILL_MD_CONTENT = `---
name: my-skill
description: A skill that lives at the canonical location and stays there.
---

# My Skill

This file should survive an install operation that targets its own location.
`;

async function setupSourceAtCanonical(cwd: string): Promise<string> {
  // Place the skill at the canonical project location (.agents/skills/<name>)
  // so that source path == canonical path during install.
  const skillDir = join(cwd, '.agents', 'skills', 'my-skill');
  await mkdir(skillDir, { recursive: true });
  await writeFile(join(skillDir, 'SKILL.md'), SKILL_MD_CONTENT, 'utf-8');
  await writeFile(join(skillDir, 'extra.md'), 'extra content', 'utf-8');
  return skillDir;
}

describe('installer: do not delete source when it overlaps canonical (issue #886)', () => {
  it('preserves source files when installing from .agents/skills/<name> (symlink mode)', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'skills-886-symlink-'));
    try {
      const sourceSkillPath = await setupSourceAtCanonical(cwd);

      const result = await installSkillForAgent(
        {
          name: 'my-skill',
          description: 'a',
          path: sourceSkillPath,
          frontmatter: { name: 'my-skill', description: 'a' },
        },
        'claude-code',
        { global: false, cwd, mode: 'symlink' }
      );

      expect(result.success).toBe(true);

      // The source SKILL.md must still exist with its original content.
      const stillThere = await readFile(join(sourceSkillPath, 'SKILL.md'), 'utf-8');
      expect(stillThere).toBe(SKILL_MD_CONTENT);

      // Sibling files in the source directory must also survive.
      const extra = await readFile(join(sourceSkillPath, 'extra.md'), 'utf-8');
      expect(extra).toBe('extra content');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('preserves source files when installing in copy mode targeting same path', async () => {
    // Universal agents (e.g. `codex`) install directly to `.agents/skills/`
    // — so when the source already lives there, copy-mode would otherwise
    // wipe + re-copy the same files. The guard must short-circuit instead.
    const cwd = await mkdtemp(join(tmpdir(), 'skills-886-copy-'));
    try {
      const sourceSkillPath = await setupSourceAtCanonical(cwd);

      const result = await installSkillForAgent(
        {
          name: 'my-skill',
          description: 'a',
          path: sourceSkillPath,
          frontmatter: { name: 'my-skill', description: 'a' },
        },
        'codex', // universal agent → agentDir == .agents/skills/<name>
        { global: false, cwd, mode: 'copy' }
      );

      expect(result.success).toBe(true);

      const stillThere = await readFile(join(sourceSkillPath, 'SKILL.md'), 'utf-8');
      expect(stillThere).toBe(SKILL_MD_CONTENT);

      const extra = await readFile(join(sourceSkillPath, 'extra.md'), 'utf-8');
      expect(extra).toBe('extra content');
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });

  it('still works for the normal case where source != canonical', async () => {
    // Sanity check: the new guard must not break the typical install.
    const cwd = await mkdtemp(join(tmpdir(), 'skills-886-normal-'));
    try {
      // Source lives outside .agents/skills/ — the typical case.
      const sourceDir = join(cwd, 'my-source-repo', 'my-skill');
      await mkdir(sourceDir, { recursive: true });
      await writeFile(join(sourceDir, 'SKILL.md'), SKILL_MD_CONTENT, 'utf-8');

      const result = await installSkillForAgent(
        {
          name: 'my-skill',
          description: 'a',
          path: sourceDir,
          frontmatter: { name: 'my-skill', description: 'a' },
        },
        'claude-code',
        { global: false, cwd, mode: 'symlink' }
      );

      expect(result.success).toBe(true);

      // Source remains intact (we copy, we don't move).
      const sourceStillThere = await readFile(join(sourceDir, 'SKILL.md'), 'utf-8');
      expect(sourceStillThere).toBe(SKILL_MD_CONTENT);

      // Canonical copy created.
      const canonicalCopy = await readFile(
        join(cwd, '.agents', 'skills', 'my-skill', 'SKILL.md'),
        'utf-8'
      );
      expect(canonicalCopy).toBe(SKILL_MD_CONTENT);
    } finally {
      await rm(cwd, { recursive: true, force: true });
    }
  });
});
