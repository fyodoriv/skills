/**
 * GitHub authentication-token resolution for the skills CLI.
 *
 * Lookup order:
 *   1. `GITHUB_TOKEN` environment variable
 *   2. `GH_TOKEN` environment variable
 *   3. `gh auth token` via `execSync` — unless the user has opted out via
 *      `SKILLS_NO_GH_AUTH=1` (or `=true`)
 *
 * The opt-out flag exists because invoking `gh auth token` triggers Windows
 * Defender / Intune MDM alerts on corporate machines, occasionally locking
 * the device out of its domain. Reporters of vercel-labs/skills#523 (#328)
 * specifically asked for an env-var to disable the gh CLI fallback so they
 * can keep using the CLI without manually exporting `GITHUB_TOKEN` for every
 * shell.
 *
 * Default behavior is unchanged — only users who set `SKILLS_NO_GH_AUTH=1`
 * see the gh CLI invocation suppressed.
 */

import { execSync } from 'child_process';

/** Source for testing — accepts a stubbed env and exec function. */
export interface GitHubAuthDeps {
  env?: NodeJS.ProcessEnv;
  /**
   * Synchronously execute `gh auth token` and return the stdout.
   * Override in tests to avoid spawning a real subprocess.
   */
  runGhAuthToken?: () => string;
}

/**
 * Returns the GitHub token to use for API requests, or `null` if none is
 * available (or the user opted out of the gh CLI fallback).
 */
export function resolveGitHubToken(deps: GitHubAuthDeps = {}): string | null {
  const env = deps.env ?? process.env;
  const runGhAuthToken = deps.runGhAuthToken ?? defaultRunGhAuthToken;

  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;
  if (env.GH_TOKEN) return env.GH_TOKEN;

  if (isOptedOut(env)) return null;

  try {
    const token = runGhAuthToken().trim();
    return token || null;
  } catch {
    return null;
  }
}

/**
 * `true` when the user has set an environment variable that disables the gh
 * CLI fallback. Recognized values: `1`, `true`, `yes` (case-insensitive).
 */
export function isOptedOut(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env.SKILLS_NO_GH_AUTH;
  if (!raw) return false;
  const normalized = raw.trim().toLowerCase();
  return normalized === '1' || normalized === 'true' || normalized === 'yes';
}

function defaultRunGhAuthToken(): string {
  return execSync('gh auth token', {
    encoding: 'utf-8',
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}
