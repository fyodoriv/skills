/**
 * Shared exclusion rules for files and directories inside a skill.
 *
 * Both the installer (`copyDirectory` in `installer.ts`) and the hash
 * computation (`computeSkillFolderHash` in `local-lock.ts`) must apply the
 * SAME filter so the `computedHash` written to `skills-lock.json` can be
 * verified against the files actually present on disk after install. See
 * https://github.com/vercel-labs/skills/issues/806.
 */

const EXCLUDE_FILES = new Set(['metadata.json']);

const EXCLUDE_DIRS = new Set(['.git', 'node_modules', '__pycache__', '__pypackages__']);

/**
 * Returns true when a directory entry should be skipped by both `copyDirectory`
 * (during install) and `computeSkillFolderHash` (during lock-file hashing).
 *
 * Rules:
 *   - `metadata.json` — repository-only skill metadata, never part of the
 *     installed skill.
 *   - Anything starting with `.` — dotfiles / dot-directories such as
 *     `.DS_Store`, `.github`, `.vscode`, `.env`, `.cache`. Skills do not
 *     ship these to agent directories.
 *   - Directories matching `EXCLUDE_DIRS` — VCS and runtime artifacts
 *     (`.git`, `node_modules`, `__pycache__`, `__pypackages__`). Files
 *     with these exact names are allowed; only directories are excluded.
 */
export function isExcludedFromInstall(name: string, isDirectory: boolean = false): boolean {
  if (EXCLUDE_FILES.has(name)) return true;
  if (name.startsWith('.')) return true;
  if (isDirectory && EXCLUDE_DIRS.has(name)) return true;
  return false;
}
