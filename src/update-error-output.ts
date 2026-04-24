/**
 * Format a failure message for `npx skills update <skill>` when the spawned
 * `skills add` subprocess exits non-zero, is killed by signal, or fails to
 * start.
 *
 * The CLI's update loop spawns one child process per skill with
 * `stdio: ['inherit', 'pipe', 'pipe']`, so stderr/stdout are captured but
 * never surfaced — every failure is reported as a bare `✗ Failed to update
 * <skill>` line with no diagnostic info, even at `--verbose` / `DEBUG=1`.
 * Reporters of #840 explicitly asked for the underlying error message so they
 * can self-diagnose and contribute fixes.
 *
 * This helper produces an array of indented log lines that include:
 *   - the spawn-level error (e.g. `ENOENT: spawn node`)
 *   - the killing signal (e.g. `SIGKILL`)
 *   - non-empty captured stderr (preferred), falling back to stdout
 *   - the exit code as a last resort when no output was captured
 *
 * Output is bounded so a runaway stack trace can't drown the update report.
 *
 * Issue: https://github.com/vercel-labs/skills/issues/840
 */

import { sanitizeMetadata } from './sanitize.ts';

/** Subset of `SpawnSyncReturns` consumed by {@link formatUpdateFailureMessage}. */
export interface UpdateSpawnResult {
  status: number | null;
  signal?: NodeJS.Signals | null;
  stderr?: string | Buffer | null;
  stdout?: string | Buffer | null;
  error?: Error;
}

/** Maximum number of captured-output lines surfaced per failed skill. */
export const MAX_OUTPUT_LINES = 20;

/** Maximum length of a single surfaced output line (post-sanitize). */
export const MAX_OUTPUT_LINE_CHARS = 240;

/**
 * Build the indented log lines that describe a failed update.
 *
 * The first element is always the existing `✗ Failed to update <safeName>`
 * line so callers can swap the previous single-line log for this helper
 * without re-ordering anything else. Subsequent elements are the diagnostic
 * lines, each prefixed with four spaces.
 */
export function formatUpdateFailureMessage(safeName: string, result: UpdateSpawnResult): string[] {
  const lines: string[] = [`✗ Failed to update ${safeName}`];

  // Spawn-level errors (e.g. ENOENT, EACCES) — no subprocess ran, so stderr
  // is empty. The Error message is the only signal we have.
  if (result.error) {
    pushIndented(lines, result.error.message);
    return lines;
  }

  if (result.signal) {
    pushIndented(lines, `Killed by signal: ${result.signal}`);
    return lines;
  }

  const captured = pickCapturedOutput(result.stderr, result.stdout);
  if (captured) {
    appendCapturedLines(lines, captured);
    return lines;
  }

  // Subprocess ran but produced no output and exited non-zero. Surface the
  // status code so the failure is at least diagnosable.
  if (typeof result.status === 'number' && result.status !== 0) {
    pushIndented(lines, `Exit code: ${result.status}`);
  }

  return lines;
}

function pickCapturedOutput(
  stderr: string | Buffer | null | undefined,
  stdout: string | Buffer | null | undefined
): string | null {
  const errClean = normalizeOutput(stderr);
  if (errClean) return errClean;
  return normalizeOutput(stdout);
}

function normalizeOutput(value: string | Buffer | null | undefined): string | null {
  if (value == null) return null;
  const text = typeof value === 'string' ? value : value.toString('utf-8');
  const trimmed = text.replace(/\s+$/g, '');
  return trimmed.length > 0 ? trimmed : null;
}

function appendCapturedLines(target: string[], output: string): void {
  const allLines = output.split(/\r?\n/).filter((line) => line.trim() !== '');
  const overflow = allLines.length > MAX_OUTPUT_LINES;
  const visible = overflow ? allLines.slice(0, MAX_OUTPUT_LINES) : allLines;

  for (const line of visible) {
    pushIndented(target, line);
  }

  if (overflow) {
    target.push(`    … (${allLines.length - MAX_OUTPUT_LINES} more line(s) omitted)`);
  }
}

function pushIndented(target: string[], rawLine: string): void {
  const sanitized = sanitizeMetadata(rawLine);
  const truncated =
    sanitized.length > MAX_OUTPUT_LINE_CHARS
      ? `${sanitized.slice(0, MAX_OUTPUT_LINE_CHARS - 1)}…`
      : sanitized;
  target.push(`    ${truncated}`);
}
