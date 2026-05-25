/**
 * Build spawn arguments for invoking the bundled `skills add` CLI from the
 * `update` command.
 *
 * On Windows we set `shell: true`, which routes the call through `cmd.exe`.
 * cmd.exe splits the command string on whitespace, so a `process.execPath`
 * like `C:\Program Files\nodejs\node.exe` is mis-parsed as just
 * `C:\Program`. The subprocess then fails silently because `stdio` swallows
 * stderr.
 *
 * Quoting the executable path (and any args with whitespace) when running
 * through a shell prevents the split.
 *
 * Issue: https://github.com/vercel-labs/skills/issues/941
 */

export interface UpdateSpawnPlan {
  /** Executable string passed to `spawnSync`. Already quoted when `shell` is true. */
  command: string;
  /** Argument list. Each entry is quoted when needed (only on shell mode). */
  args: string[];
  /** Whether the spawn must go through a shell (Windows only). */
  shell: boolean;
}

export interface UpdateSpawnOptions {
  /** Add the `-g` flag (global update). */
  global: boolean;
  /** Platform override for tests. Defaults to `process.platform`. */
  platform?: NodeJS.Platform;
}

/**
 * Returns the `command`, `args`, and `shell` to pass to `spawnSync` so the
 * bundled CLI is invoked correctly on every platform — including Windows
 * installs whose `process.execPath` contains spaces.
 */
export function buildUpdateSpawnPlan(
  execPath: string,
  cliEntry: string,
  installUrl: string,
  options: UpdateSpawnOptions
): UpdateSpawnPlan {
  const platform = options.platform ?? process.platform;
  const shell = platform === 'win32';

  const baseArgs = [cliEntry, 'add', installUrl];
  if (options.global) baseArgs.push('-g');
  baseArgs.push('-y');

  if (!shell) {
    return { command: execPath, args: baseArgs, shell: false };
  }

  // `shell: true` on Windows joins command + args into a single string and
  // hands it to cmd.exe. Any whitespace in the command or in an argument
  // breaks parsing unless quoted. Quote everything that contains whitespace.
  return {
    command: quoteForShell(execPath),
    args: baseArgs.map(quoteForShell),
    shell: true,
  };
}

function quoteForShell(value: string): string {
  if (!/\s/.test(value)) return value;
  // Escape any pre-existing quotes by doubling them — cmd.exe's convention.
  // (Double quotes inside double-quoted strings are escaped as `""`.)
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}
