import { describe, it, expect } from 'vitest';
import { isGitMissingError } from '../src/git.ts';

// Regression guard for upstream issue #1010 — when `git` is missing from PATH
// (classic Windows-without-git scenario), `simple-git` surfaces the
// `spawn git ENOENT` system error verbatim. Detecting it in `cloneRepo`
// lets us replace the raw stack trace with an actionable install hint.
describe('isGitMissingError', () => {
  it('detects the canonical simple-git / child_process error shape', () => {
    expect(isGitMissingError('spawn git ENOENT')).toBe(true);
  });

  it('tolerates extra context around the error substring', () => {
    expect(
      isGitMissingError(
        'Failed to clone https://github.com/t4sh/skills4sh.git: Error: spawn git ENOENT\n    at ChildProcess._handle.onexit'
      )
    ).toBe(true);
  });

  it('is case-insensitive and tolerates whitespace variations', () => {
    expect(isGitMissingError('Spawn  git  ENOENT')).toBe(true);
  });

  it('does not false-positive on unrelated ENOENT errors', () => {
    expect(isGitMissingError('ENOENT: no such file or directory')).toBe(false);
    expect(isGitMissingError('spawn npm ENOENT')).toBe(false);
  });

  it('does not false-positive on auth or timeout messages', () => {
    expect(isGitMissingError('Authentication failed')).toBe(false);
    expect(isGitMissingError('block timeout')).toBe(false);
    expect(isGitMissingError('Repository not found')).toBe(false);
  });
});
