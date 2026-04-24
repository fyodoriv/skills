import simpleGit from 'simple-git';
import { join, normalize, resolve, sep } from 'path';
import { mkdtemp, rm } from 'fs/promises';
import { tmpdir } from 'os';

const CLONE_TIMEOUT_MS = 60000; // 60 seconds

export class GitCloneError extends Error {
  readonly url: string;
  readonly isTimeout: boolean;
  readonly isAuthError: boolean;
  readonly isGitMissing: boolean;

  constructor(
    message: string,
    url: string,
    isTimeout = false,
    isAuthError = false,
    isGitMissing = false
  ) {
    super(message);
    this.name = 'GitCloneError';
    this.url = url;
    this.isTimeout = isTimeout;
    this.isAuthError = isAuthError;
    this.isGitMissing = isGitMissing;
  }
}

/**
 * Detects whether a clone error was caused by `git` missing from PATH.
 * Node's child_process spawn raises `ENOENT` when the command isn't found.
 * Surfacing this explicitly lets the CLI render an actionable message instead
 * of a raw stack trace (see upstream issue #1010 — reporter hit this on
 * Windows without git installed). Exported for testing and for callers that
 * want to branch on the reason.
 */
export function isGitMissingError(errorMessage: string): boolean {
  return /spawn\s+git\s+ENOENT/iu.test(errorMessage) || /git[^a-z0-9]+ENOENT/iu.test(errorMessage);
}

export async function cloneRepo(url: string, ref?: string): Promise<string> {
  const tempDir = await mkdtemp(join(tmpdir(), 'skills-'));
  const git = simpleGit({
    timeout: { block: CLONE_TIMEOUT_MS },
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: '0',
      // Skills are text files (HTML/MD/JSON) and never LFS-tracked. Registry
      // repos frequently track unrelated large media (test fixtures, demos,
      // docs videos) via LFS. Downloading those during clone adds tens or
      // hundreds of MB of bandwidth for files the installer never reads, and
      // is the main reason `skills add` times out against larger registries
      // (e.g. heygen-com/hyperframes, see upstream report #300).
      GIT_LFS_SKIP_SMUDGE: '1',
    },
  });
  const cloneOptions = ref ? ['--depth', '1', '--branch', ref] : ['--depth', '1'];

  try {
    await git.clone(url, tempDir, cloneOptions);
    return tempDir;
  } catch (error) {
    // Clean up temp dir on failure
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});

    const errorMessage = error instanceof Error ? error.message : String(error);
    const isTimeout = errorMessage.includes('block timeout') || errorMessage.includes('timed out');
    const isAuthError =
      errorMessage.includes('Authentication failed') ||
      errorMessage.includes('could not read Username') ||
      errorMessage.includes('Permission denied') ||
      errorMessage.includes('Repository not found');
    const isMissingGit = isGitMissingError(errorMessage);

    if (isMissingGit) {
      throw new GitCloneError(
        `git is not installed or not on PATH. \`skills add\` needs git to clone \`${url}\`.\n` +
          `  - macOS: brew install git (or xcode-select --install)\n` +
          `  - Windows: https://git-scm.com/download/win\n` +
          `  - Linux: use your package manager (apt, dnf, pacman, ...)`,
        url,
        false,
        false,
        true
      );
    }

    if (isTimeout) {
      throw new GitCloneError(
        `Clone timed out after 60s. This often happens with private repos that require authentication.\n` +
          `  Ensure you have access and your SSH keys or credentials are configured:\n` +
          `  - For SSH: ssh-add -l (to check loaded keys)\n` +
          `  - For HTTPS: gh auth status (if using GitHub CLI)`,
        url,
        true,
        false
      );
    }

    if (isAuthError) {
      throw new GitCloneError(
        `Authentication failed for ${url}.\n` +
          `  - For private repos, ensure you have access\n` +
          `  - For SSH: Check your keys with 'ssh -T git@github.com'\n` +
          `  - For HTTPS: Run 'gh auth login' or configure git credentials`,
        url,
        false,
        true
      );
    }

    throw new GitCloneError(`Failed to clone ${url}: ${errorMessage}`, url, false, false);
  }
}

export async function cleanupTempDir(dir: string): Promise<void> {
  // Validate that the directory path is within tmpdir to prevent deletion of arbitrary paths
  const normalizedDir = normalize(resolve(dir));
  const normalizedTmpDir = normalize(resolve(tmpdir()));

  if (!normalizedDir.startsWith(normalizedTmpDir + sep) && normalizedDir !== normalizedTmpDir) {
    throw new Error('Attempted to clean up directory outside of temp directory');
  }

  await rm(dir, { recursive: true, force: true });
}
