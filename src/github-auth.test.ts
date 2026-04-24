import { describe, it, expect } from 'vitest';
import { isOptedOut, resolveGitHubToken } from './github-auth.ts';

const NEVER_RUN = (): string => {
  throw new Error('gh auth token must not be invoked in this test');
};

describe('isOptedOut', () => {
  it('returns false for an empty env', () => {
    expect(isOptedOut({})).toBe(false);
  });

  it('returns false when SKILLS_NO_GH_AUTH is unset', () => {
    expect(isOptedOut({ HOME: '/home/user' })).toBe(false);
  });

  it('returns true for SKILLS_NO_GH_AUTH=1', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: '1' })).toBe(true);
  });

  it('returns true for SKILLS_NO_GH_AUTH=true (case-insensitive)', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'true' })).toBe(true);
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'TRUE' })).toBe(true);
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'True' })).toBe(true);
  });

  it('returns true for SKILLS_NO_GH_AUTH=yes', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'yes' })).toBe(true);
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'YES' })).toBe(true);
  });

  it('trims whitespace before comparing', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: '  1  ' })).toBe(true);
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: ' true\n' })).toBe(true);
  });

  it('returns false for SKILLS_NO_GH_AUTH=0', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: '0' })).toBe(false);
  });

  it('returns false for SKILLS_NO_GH_AUTH=false', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'false' })).toBe(false);
  });

  it('returns false for an empty string', () => {
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: '' })).toBe(false);
  });

  it('returns false for an unknown truthy-ish value', () => {
    // Strict allowlist — random values are NOT treated as opt-out so a
    // user typo does not silently change behavior.
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'maybe' })).toBe(false);
    expect(isOptedOut({ SKILLS_NO_GH_AUTH: 'on' })).toBe(false);
  });
});

describe('resolveGitHubToken', () => {
  it('prefers GITHUB_TOKEN over GH_TOKEN over gh CLI', () => {
    const token = resolveGitHubToken({
      env: { GITHUB_TOKEN: 'gh_a', GH_TOKEN: 'gh_b' },
      runGhAuthToken: NEVER_RUN,
    });
    expect(token).toBe('gh_a');
  });

  it('uses GH_TOKEN when GITHUB_TOKEN is unset', () => {
    const token = resolveGitHubToken({
      env: { GH_TOKEN: 'gh_b' },
      runGhAuthToken: NEVER_RUN,
    });
    expect(token).toBe('gh_b');
  });

  it('falls back to gh CLI when no env var is set', () => {
    const token = resolveGitHubToken({
      env: {},
      runGhAuthToken: () => 'gh_cli_token\n',
    });
    expect(token).toBe('gh_cli_token');
  });

  it('does NOT invoke gh auth token when SKILLS_NO_GH_AUTH=1', () => {
    const token = resolveGitHubToken({
      env: { SKILLS_NO_GH_AUTH: '1' },
      runGhAuthToken: NEVER_RUN,
    });
    expect(token).toBeNull();
  });

  it('still uses GITHUB_TOKEN when SKILLS_NO_GH_AUTH=1', () => {
    // Opt-out only disables the gh CLI fallback. Explicit env-var tokens
    // still work — the user opted out of credential discovery, not auth.
    const token = resolveGitHubToken({
      env: { GITHUB_TOKEN: 'gh_a', SKILLS_NO_GH_AUTH: '1' },
      runGhAuthToken: NEVER_RUN,
    });
    expect(token).toBe('gh_a');
  });

  it('still uses GH_TOKEN when SKILLS_NO_GH_AUTH=1', () => {
    const token = resolveGitHubToken({
      env: { GH_TOKEN: 'gh_b', SKILLS_NO_GH_AUTH: '1' },
      runGhAuthToken: NEVER_RUN,
    });
    expect(token).toBe('gh_b');
  });

  it('returns null when gh auth token throws (gh not installed / not authenticated)', () => {
    const token = resolveGitHubToken({
      env: {},
      runGhAuthToken: () => {
        throw new Error('command not found: gh');
      },
    });
    expect(token).toBeNull();
  });

  it('returns null when gh auth token returns an empty string', () => {
    const token = resolveGitHubToken({
      env: {},
      runGhAuthToken: () => '',
    });
    expect(token).toBeNull();
  });

  it('returns null when gh auth token returns only whitespace', () => {
    const token = resolveGitHubToken({
      env: {},
      runGhAuthToken: () => '   \n',
    });
    expect(token).toBeNull();
  });

  it('trims trailing newlines from gh auth token output', () => {
    const token = resolveGitHubToken({
      env: {},
      runGhAuthToken: () => 'real_token\n',
    });
    expect(token).toBe('real_token');
  });

  it('respects SKILLS_NO_GH_AUTH=true (string form)', () => {
    const token = resolveGitHubToken({
      env: { SKILLS_NO_GH_AUTH: 'true' },
      runGhAuthToken: NEVER_RUN,
    });
    expect(token).toBeNull();
  });

  it('does not opt out for SKILLS_NO_GH_AUTH=0', () => {
    const token = resolveGitHubToken({
      env: { SKILLS_NO_GH_AUTH: '0' },
      runGhAuthToken: () => 'gh_cli',
    });
    // 0 is not a recognized opt-out value, so gh CLI runs and returns the token
    expect(token).toBe('gh_cli');
  });
});
