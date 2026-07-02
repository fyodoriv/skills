/**
 * Regression tests for https://github.com/vercel-labs/skills/issues/806:
 *
 * `computedHash` written to `skills-lock.json` must be verifiable against the
 * files present in the install target. Before the fix, the hash function in
 * `local-lock.ts` and the copy filter in `installer.ts` used different rules,
 * so hashing the installed directory produced a different digest than the one
 * recorded in the lock file.
 *
 * These tests install a skill containing files that the installer drops
 * (`metadata.json`, dotfiles, `__pycache__`, `__pypackages__`) and assert that
 * the hash computed from the source matches the hash computed from the
 * installed copy.
 */

import { describe, it, expect } from 'vitest';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { installSkillForAgent } from '../src/installer.ts';
import { computeSkillFolderHash } from '../src/local-lock.ts';

async function makeSkillSource(root: string, name: string): Promise<string> {
  const dir = join(root, 'source', 'skill');
  await mkdir(dir, { recursive: true });

  // Real skill content.
  await writeFile(
    join(dir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: test\n---\n# ${name}\n`,
    'utf-8'
  );
  await mkdir(join(dir, 'scripts'), { recursive: true });
  await writeFile(join(dir, 'scripts', 'run.py'), 'print("hi")\n', 'utf-8');

  // Files the installer drops; these MUST NOT affect the hash.
  await writeFile(join(dir, 'metadata.json'), '{"repo-only": true}', 'utf-8');
  await writeFile(join(dir, '.DS_Store'), 'mac-junk', 'utf-8');
  await writeFile(join(dir, '.env'), 'SECRET=1', 'utf-8');
  await mkdir(join(dir, '.github', 'workflows'), { recursive: true });
  await writeFile(join(dir, '.github', 'workflows', 'ci.yml'), 'name: ci\n', 'utf-8');
  await mkdir(join(dir, '__pycache__'), { recursive: true });
  await writeFile(join(dir, '__pycache__', 'run.cpython-312.pyc'), 'bytecode', 'utf-8');
  await mkdir(join(dir, '__pypackages__', '3.12', 'lib'), { recursive: true });
  await writeFile(join(dir, '__pypackages__', '3.12', 'lib', 'pkg.py'), '', 'utf-8');
  await mkdir(join(dir, 'node_modules', 'foo'), { recursive: true });
  await writeFile(join(dir, 'node_modules', 'foo', 'index.js'), 'module.exports={};\n', 'utf-8');

  return dir;
}

describe('issue #806: computedHash matches installed files', () => {
  it('hash of source matches hash of installed copy (copy mode)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hash-806-'));
    const projectDir = join(root, 'project');
    await mkdir(projectDir, { recursive: true });
    const skillName = 'hash-806-copy';

    try {
      const skillDir = await makeSkillSource(root, skillName);

      const result = await installSkillForAgent(
        { name: skillName, description: 'test', path: skillDir },
        'amp',
        { cwd: projectDir, mode: 'copy', global: false }
      );

      expect(result.success).toBe(true);

      const hashSource = await computeSkillFolderHash(skillDir);
      const hashInstalled = await computeSkillFolderHash(result.path);

      expect(hashInstalled).toBe(hashSource);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it('hash of source matches hash of canonical copy (symlink mode)', async () => {
    const root = await mkdtemp(join(tmpdir(), 'hash-806-'));
    const projectDir = join(root, 'project');
    await mkdir(projectDir, { recursive: true });
    const skillName = 'hash-806-symlink';

    try {
      const skillDir = await makeSkillSource(root, skillName);

      const result = await installSkillForAgent(
        { name: skillName, description: 'test', path: skillDir },
        'amp',
        { cwd: projectDir, mode: 'symlink', global: false }
      );

      expect(result.success).toBe(true);
      const canonical = result.canonicalPath ?? result.path;

      const hashSource = await computeSkillFolderHash(skillDir);
      const hashInstalled = await computeSkillFolderHash(canonical);

      expect(hashInstalled).toBe(hashSource);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
