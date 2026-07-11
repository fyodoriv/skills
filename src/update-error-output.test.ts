import { describe, it, expect } from 'vitest';
import {
  formatUpdateFailureMessage,
  MAX_OUTPUT_LINES,
  MAX_OUTPUT_LINE_CHARS,
} from './update-error-output.ts';

describe('formatUpdateFailureMessage', () => {
  it('always emits the existing "Failed to update <name>" header line first', () => {
    const lines = formatUpdateFailureMessage('my-skill', { status: 1, stderr: 'boom' });
    expect(lines[0]).toBe('✗ Failed to update my-skill');
  });

  it('surfaces stderr verbatim when the subprocess exits non-zero', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: 'fatal: not a git repository\nrun "git init" first',
      stdout: '',
    });
    expect(lines).toEqual([
      '✗ Failed to update my-skill',
      '    fatal: not a git repository',
      '    run "git init" first',
    ]);
  });

  it('falls back to stdout when stderr is empty (CLIs that log errors to stdout)', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: '',
      stdout: 'authentication required',
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    authentication required']);
  });

  it('reports the exit code when both stderr and stdout are empty', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 137,
      stderr: '',
      stdout: '',
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    Exit code: 137']);
  });

  it('reports a spawn-level error (e.g. ENOENT) above any captured output', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: null,
      error: new Error('spawn /no/such/node ENOENT'),
      // stderr/stdout absent because the subprocess never ran
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    spawn /no/such/node ENOENT']);
  });

  it('reports the killing signal when the subprocess was terminated', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: null,
      signal: 'SIGKILL',
      stderr: 'partial output',
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    Killed by signal: SIGKILL']);
  });

  it('strips terminal escape codes from captured output (CWE-150 defense)', () => {
    // \x1b[31m is the SGR red-foreground sequence; sanitizeMetadata removes it.
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: '\x1b[31mFATAL\x1b[0m: bad credentials',
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    FATAL: bad credentials']);
  });

  it('accepts Buffer for captured stderr/stdout', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: Buffer.from('utf-8 buffer error', 'utf-8'),
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    utf-8 buffer error']);
  });

  it('skips empty lines inside captured output', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: 'first\n\n\nsecond\n   \nthird',
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    first', '    second', '    third']);
  });

  it(`bounds output to ${MAX_OUTPUT_LINES} lines and reports the overflow count`, () => {
    const overflowing = Array.from({ length: MAX_OUTPUT_LINES + 5 }, (_, i) => `line ${i + 1}`);
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: overflowing.join('\n'),
    });
    expect(lines).toHaveLength(MAX_OUTPUT_LINES + 2);
    expect(lines[0]).toBe('✗ Failed to update my-skill');
    expect(lines[MAX_OUTPUT_LINES]).toBe(`    line ${MAX_OUTPUT_LINES}`);
    expect(lines[MAX_OUTPUT_LINES + 1]).toBe('    … (5 more line(s) omitted)');
  });

  it(`truncates a single line longer than ${MAX_OUTPUT_LINE_CHARS} chars with an ellipsis`, () => {
    const long = 'a'.repeat(MAX_OUTPUT_LINE_CHARS + 100);
    const lines = formatUpdateFailureMessage('my-skill', { status: 1, stderr: long });
    const truncated = `    ${'a'.repeat(MAX_OUTPUT_LINE_CHARS - 1)}…`;
    expect(lines).toEqual(['✗ Failed to update my-skill', truncated]);
  });

  it('does not append "Exit code: 0" when status is 0 with no output (defensive — should not happen)', () => {
    const lines = formatUpdateFailureMessage('my-skill', { status: 0, stderr: '', stdout: '' });
    expect(lines).toEqual(['✗ Failed to update my-skill']);
  });

  it('preserves Windows-style \\r\\n line endings by stripping the carriage return', () => {
    const lines = formatUpdateFailureMessage('my-skill', {
      status: 1,
      stderr: 'first\r\nsecond\r\n',
    });
    expect(lines).toEqual(['✗ Failed to update my-skill', '    first', '    second']);
  });
});
