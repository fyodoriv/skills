import { parseFrontmatter } from '../frontmatter.ts';
import { sanitizeMetadata } from '../sanitize.ts';
import type { HostProvider, ProviderMatch, RemoteSkill } from './types.ts';
import {
  isValidV02Index,
  resolveArtifactUrl,
  verifyArtifactDigest,
  type WellKnownIndexV02,
  type WellKnownSkillEntryV02,
} from './wellknown-v02-schema.ts';

/**
 * Represents the index.json structure for well-known skills (v0.1.0).
 */
export interface WellKnownIndex {
  skills: WellKnownSkillEntry[];
}

/**
 * Represents a skill entry in the index.json (v0.1.0).
 */
export interface WellKnownSkillEntry {
  /** Skill identifier. Must match the directory name. */
  name: string;
  /** Brief description of what the skill does. */
  description: string;
  /** Array of all files in the skill directory. */
  files: string[];
}

/**
 * Represents a skill with all its files fetched from a well-known endpoint.
 *
 * For v0.2.0 `type: "skill-md"` entries, `files` is a single-element map
 * `{ "SKILL.md": <verified-content> }` and `indexEntry` is normalized to the
 * v0.1.0 shape with `files: ["SKILL.md"]`.
 */
export interface WellKnownSkill extends RemoteSkill {
  /** All files in the skill, keyed by relative path */
  files: Map<string, string>;
  /** The entry from the index.json (v0.1.0 shape; v0.2.0 entries are normalized) */
  indexEntry: WellKnownSkillEntry;
}

/**
 * Result of `fetchIndex` — discriminated by `schemaVersion` so callers can
 * dispatch on the parsed schema without re-running detection.
 *
 * `indexUrl` is the absolute URL of the actual `index.json` that was fetched
 * (used as the base URI for resolving v0.2.0 entries' `url` field per RFC 3986).
 */
export type FetchIndexResult =
  | {
      schemaVersion: 'v0.1.0';
      index: WellKnownIndex;
      indexUrl: string;
      resolvedBaseUrl: string;
      resolvedWellKnownPath: string;
    }
  | {
      schemaVersion: 'v0.2.0';
      index: WellKnownIndexV02;
      indexUrl: string;
      resolvedBaseUrl: string;
      resolvedWellKnownPath: string;
    };

/**
 * Well-known skills provider using RFC 8615 well-known URIs.
 *
 * Organizations can publish skills at:
 * https://example.com/.well-known/agent-skills/  (preferred)
 * https://example.com/.well-known/skills/         (legacy fallback)
 *
 * The provider first checks /.well-known/agent-skills/index.json,
 * then falls back to /.well-known/skills/index.json.
 *
 * URL formats supported:
 * - https://example.com (discovers all skills from root)
 * - https://example.com/docs (discovers from /docs/.well-known/agent-skills/)
 * - https://example.com/.well-known/agent-skills (discovers all skills)
 * - https://example.com/.well-known/agent-skills/skill-name (specific skill)
 * - https://example.com/.well-known/skills (legacy fallback)
 *
 * The source identifier is "wellknown/{hostname}" or "wellknown/{hostname}/path".
 */
export class WellKnownProvider implements HostProvider {
  readonly id = 'well-known';
  readonly displayName = 'Well-Known Skills';

  private readonly WELL_KNOWN_PATHS = ['.well-known/agent-skills', '.well-known/skills'] as const;
  private readonly INDEX_FILE = 'index.json';

  /**
   * Check if a URL could be a well-known skills endpoint.
   * This is a fallback provider - it matches any HTTP(S) URL that is not
   * a recognized pattern (GitHub, GitLab, owner/repo shorthand, etc.)
   */
  match(url: string): ProviderMatch {
    // Must be a valid HTTP(S) URL
    if (!url.startsWith('http://') && !url.startsWith('https://')) {
      return { matches: false };
    }

    // Parse URL to extract hostname
    try {
      const parsed = new URL(url);

      // Exclude known git hosts that have their own handling
      const excludedHosts = ['github.com', 'gitlab.com', 'huggingface.co'];
      if (excludedHosts.includes(parsed.hostname)) {
        return { matches: false };
      }

      return {
        matches: true,
        sourceIdentifier: `wellknown/${parsed.hostname}`,
      };
    } catch {
      return { matches: false };
    }
  }

  /**
   * Fetch the skills index from a well-known endpoint.
   * Tries /.well-known/agent-skills/index.json first, then falls back to
   * /.well-known/skills/index.json. For each path, tries path-relative
   * first, then root .well-known.
   *
   * Detects the schema version from the parsed JSON:
   *  - v0.2.0 if the top-level `$schema` matches the canonical URI
   *    (https://schemas.agentskills.io/discovery/0.2.0/schema.json)
   *  - v0.1.0 otherwise (legacy `files: string[]` shape)
   *
   * v0.2.0 indexes are returned with `schemaVersion: 'v0.2.0'` and the raw
   * index. v0.1.0 indexes are returned with `schemaVersion: 'v0.1.0'`.
   */
  async fetchIndex(baseUrl: string): Promise<FetchIndexResult | null> {
    try {
      const parsed = new URL(baseUrl);
      const basePath = parsed.pathname.replace(/\/$/, ''); // Remove trailing slash

      // Build list of URLs to try:
      // For each well-known path (agent-skills first, then skills fallback),
      // try path-relative first, then root .well-known
      const urlsToTry: Array<{
        indexUrl: string;
        baseUrl: string;
        wellKnownPath: string;
      }> = [];

      for (const wellKnownPath of this.WELL_KNOWN_PATHS) {
        // Path-relative: https://example.com/docs/.well-known/agent-skills/index.json
        urlsToTry.push({
          indexUrl: `${parsed.protocol}//${parsed.host}${basePath}/${wellKnownPath}/${this.INDEX_FILE}`,
          baseUrl: `${parsed.protocol}//${parsed.host}${basePath}`,
          wellKnownPath,
        });

        // Also try root if we have a path
        if (basePath && basePath !== '') {
          urlsToTry.push({
            indexUrl: `${parsed.protocol}//${parsed.host}/${wellKnownPath}/${this.INDEX_FILE}`,
            baseUrl: `${parsed.protocol}//${parsed.host}`,
            wellKnownPath,
          });
        }
      }

      for (const { indexUrl, baseUrl: resolvedBase, wellKnownPath } of urlsToTry) {
        try {
          const response = await fetch(indexUrl);

          if (!response.ok) {
            continue;
          }

          const raw = (await response.json()) as unknown;

          // First, check for v0.2.0 — the spec mandates clients string-match
          // the `$schema` URI against known schema URIs. If valid, return.
          if (isValidV02Index(raw)) {
            return {
              schemaVersion: 'v0.2.0',
              index: raw,
              indexUrl,
              resolvedBaseUrl: resolvedBase,
              resolvedWellKnownPath: wellKnownPath,
            };
          }

          // Otherwise, validate v0.1.0 shape (legacy files-based).
          // Per spec: indexes WITHOUT `$schema` are treated as v0.1.0.
          // Indexes WITH an unrecognized `$schema` SHOULD be skipped.
          if (raw && typeof raw === 'object' && !('$schema' in raw) && this.isValidV01Index(raw)) {
            return {
              schemaVersion: 'v0.1.0',
              index: raw as WellKnownIndex,
              indexUrl,
              resolvedBaseUrl: resolvedBase,
              resolvedWellKnownPath: wellKnownPath,
            };
          }
        } catch {
          // Try next URL
          continue;
        }
      }

      return null;
    } catch {
      return null;
    }
  }

  /**
   * Validate the v0.1.0 index shape (legacy: every entry has `files: string[]`).
   * Returns false on any malformed entry.
   */
  private isValidV01Index(raw: unknown): boolean {
    if (!raw || typeof raw !== 'object') return false;
    const r = raw as Record<string, unknown>;
    if (!Array.isArray(r['skills'])) return false;
    for (const entry of r['skills'] as unknown[]) {
      if (!this.isValidSkillEntry(entry)) return false;
    }
    return true;
  }

  /**
   * Validate a skill entry from the index.
   */
  private isValidSkillEntry(entry: unknown): entry is WellKnownSkillEntry {
    if (!entry || typeof entry !== 'object') return false;

    const e = entry as Record<string, unknown>;

    // Required fields
    if (typeof e.name !== 'string' || !e.name) return false;
    if (typeof e.description !== 'string' || !e.description) return false;
    if (!Array.isArray(e.files) || e.files.length === 0) return false;

    // Validate name format (per spec: 1-64 chars, lowercase alphanumeric and hyphens)
    const nameRegex = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
    if (!nameRegex.test(e.name) && e.name.length > 1) {
      // Allow single char names like "a"
      if (e.name.length === 1 && !/^[a-z0-9]$/.test(e.name)) {
        return false;
      }
    }

    // Validate files array
    for (const file of e.files) {
      if (typeof file !== 'string') return false;
      // Files must not start with / or \ or contain .. (path traversal prevention)
      if (file.startsWith('/') || file.startsWith('\\') || file.includes('..')) return false;
    }

    // Must include SKILL.md
    const hasSkillMd = e.files.some((f) => typeof f === 'string' && f.toLowerCase() === 'skill.md');
    if (!hasSkillMd) return false;

    return true;
  }

  /**
   * Fetch a single skill and all its files from a well-known endpoint.
   */
  async fetchSkill(url: string): Promise<RemoteSkill | null> {
    try {
      const parsed = new URL(url);

      // First, fetch the index to get skill metadata
      const result = await this.fetchIndex(url);
      if (!result) {
        return null;
      }

      // Determine which skill to fetch
      let skillName: string | null = null;

      // Check if URL specifies a specific skill (matches both agent-skills and skills paths)
      const pathMatch = parsed.pathname.match(
        /\/.well-known\/(?:agent-skills|skills)\/([^/]+)\/?$/
      );
      if (pathMatch && pathMatch[1] && pathMatch[1] !== 'index.json') {
        skillName = pathMatch[1];
      } else if (result.index.skills.length === 1) {
        // If only one skill in index, use that
        skillName = result.index.skills[0]!.name;
      }

      if (!skillName) {
        // Multiple skills available, return null - caller should use fetchAllSkills
        return null;
      }

      // Find the skill in the index (typed by schema version)
      if (result.schemaVersion === 'v0.1.0') {
        const skillEntry = result.index.skills.find(
          (s: WellKnownSkillEntry) => s.name === skillName
        );
        if (!skillEntry) return null;
        return this.fetchSkillByEntry(
          result.resolvedBaseUrl,
          skillEntry,
          result.resolvedWellKnownPath
        );
      }

      // v0.2.0 path
      const v02Entry = result.index.skills.find(
        (s: WellKnownSkillEntryV02) => s.name === skillName
      );
      if (!v02Entry) return null;
      return this.fetchV02SkillByEntry(result.indexUrl, v02Entry);
    } catch {
      return null;
    }
  }

  /**
   * Fetch a skill by its index entry.
   * @param baseUrl - The base URL (e.g., https://example.com or https://example.com/docs)
   * @param entry - The skill entry from index.json
   * @param wellKnownPath - The resolved well-known path prefix (e.g., '.well-known/agent-skills')
   */
  async fetchSkillByEntry(
    baseUrl: string,
    entry: WellKnownSkillEntry,
    wellKnownPath?: string
  ): Promise<WellKnownSkill | null> {
    try {
      const resolvedPath = wellKnownPath ?? this.WELL_KNOWN_PATHS[0];
      // Build the skill base URL: {baseUrl}/.well-known/agent-skills/{skill-name}
      const skillBaseUrl = `${baseUrl.replace(/\/$/, '')}/${resolvedPath}/${entry.name}`;

      // Fetch SKILL.md first (required)
      const skillMdUrl = `${skillBaseUrl}/SKILL.md`;
      const response = await fetch(skillMdUrl);

      if (!response.ok) {
        return null;
      }

      const content = await response.text();
      const { data } = parseFrontmatter(content);

      // Validate frontmatter has name and description
      if (!data.name || !data.description) {
        return null;
      }

      // Fetch all other files
      const files = new Map<string, string>();
      files.set('SKILL.md', content);

      // Fetch remaining files in parallel
      const otherFiles = entry.files.filter((f) => f.toLowerCase() !== 'skill.md');
      const filePromises = otherFiles.map(async (filePath) => {
        try {
          const fileUrl = `${skillBaseUrl}/${filePath}`;
          const fileResponse = await fetch(fileUrl);
          if (fileResponse.ok) {
            const fileContent = await fileResponse.text();
            return { path: filePath, content: fileContent };
          }
        } catch {
          // Ignore individual file fetch errors
        }
        return null;
      });

      const fileResults = await Promise.all(filePromises);
      for (const result of fileResults) {
        if (result) {
          files.set(result.path, result.content);
        }
      }

      return {
        name: sanitizeMetadata(data.name as string),
        description: sanitizeMetadata(data.description as string),
        content,
        installName: entry.name,
        sourceUrl: skillMdUrl,
        metadata: data.metadata,
        files,
        indexEntry: entry,
      };
    } catch {
      return null;
    }
  }

  /**
   * Fetch all skills from a well-known endpoint.
   *
   * Dispatches per schema version: v0.1.0 entries fan out to
   * `fetchSkillByEntry`; v0.2.0 entries fan out to `fetchV02SkillByEntry`.
   * v0.2.0 `archive` entries are skipped (returned as null) — see
   * `fetchV02SkillByEntry` for the rationale and follow-up issue link.
   */
  async fetchAllSkills(url: string): Promise<WellKnownSkill[]> {
    try {
      const result = await this.fetchIndex(url);
      if (!result) {
        return [];
      }

      let skillPromises: Promise<WellKnownSkill | null>[];

      if (result.schemaVersion === 'v0.1.0') {
        skillPromises = result.index.skills.map((entry: WellKnownSkillEntry) =>
          this.fetchSkillByEntry(result.resolvedBaseUrl, entry, result.resolvedWellKnownPath)
        );
      } else {
        // v0.2.0
        skillPromises = result.index.skills.map((entry: WellKnownSkillEntryV02) =>
          this.fetchV02SkillByEntry(result.indexUrl, entry)
        );
      }

      const results = await Promise.all(skillPromises);

      return results.filter((s: WellKnownSkill | null): s is WellKnownSkill => s !== null);
    } catch {
      return [];
    }
  }

  /**
   * Fetch a v0.2.0 skill entry.
   *
   * For `type: "skill-md"`:
   *  1. Resolve the entry URL against the index URL per RFC 3986
   *  2. Fetch raw bytes
   *  3. Verify the SHA-256 digest matches the entry's `digest` field
   *  4. Reject on mismatch (corrupted or tampered)
   *  5. Parse SKILL.md frontmatter for name/description
   *
   * For `type: "archive"`:
   *  Skipped with a stderr warning. Archive support requires tar/zip
   *  decompression with path-traversal and decompression-bomb defenses
   *  (per the v0.2.0 spec § Archive Safety) — tracked as a follow-up.
   *  See vercel-labs/skills#985 / #949.
   *
   * @param indexUrl absolute URL of the index.json (the base URI for resolution)
   * @param entry the v0.2.0 skill entry
   */
  async fetchV02SkillByEntry(
    indexUrl: string,
    entry: WellKnownSkillEntryV02
  ): Promise<WellKnownSkill | null> {
    try {
      if (entry.type === 'archive') {
        // Archive support is a follow-up; skip with a warning instead of
        // silently dropping the entry. Users see WHY the skill wasn't installed.
        console.warn(
          `Skipping skill '${entry.name}': archive type not yet supported. See vercel-labs/skills#985.`
        );
        return null;
      }

      // type === 'skill-md' — single-file fetch with digest verification
      const skillUrl = resolveArtifactUrl(indexUrl, entry.url);
      const response = await fetch(skillUrl);
      if (!response.ok) return null;

      // Read raw bytes for digest verification (NOT response.text() —
      // that decodes UTF-8 and may corrupt content; see fork#14 / #953).
      const buffer = await response.arrayBuffer();
      const bytes = new Uint8Array(buffer);

      if (!verifyArtifactDigest(entry.digest, bytes)) {
        console.warn(
          `Skipping skill '${entry.name}': digest mismatch (declared ${entry.digest}). Content may be corrupted or tampered.`
        );
        return null;
      }

      const content = new TextDecoder('utf-8').decode(bytes);
      const { data } = parseFrontmatter(content);

      // Validate SKILL.md frontmatter has name + description (matching v0.1.0 contract)
      if (!data.name || !data.description) return null;

      const files = new Map<string, string>();
      files.set('SKILL.md', content);

      // Normalize to v0.1.0-shaped indexEntry so downstream consumers
      // (catalog, install, lock-file) keep working unchanged.
      const normalizedEntry: WellKnownSkillEntry = {
        name: entry.name,
        description: entry.description,
        files: ['SKILL.md'],
      };

      return {
        name: sanitizeMetadata(data.name as string),
        description: sanitizeMetadata(data.description as string),
        content,
        installName: entry.name,
        sourceUrl: skillUrl,
        metadata: data.metadata,
        files,
        indexEntry: normalizedEntry,
      };
    } catch {
      return null;
    }
  }

  /**
   * Convert a user-facing URL to a skill URL.
   * For well-known, this extracts the base domain and constructs the proper path.
   * Uses agent-skills as the primary path for new URLs.
   */
  toRawUrl(url: string): string {
    try {
      const parsed = new URL(url);
      // If already pointing to a SKILL.md, return as-is
      if (url.toLowerCase().endsWith('/skill.md')) {
        return url;
      }

      const primaryPath = this.WELL_KNOWN_PATHS[0];

      // Check if URL specifies a skill path (matches both agent-skills and skills)
      const pathMatch = parsed.pathname.match(
        /\/.well-known\/(?:agent-skills|skills)\/([^/]+)\/?$/
      );
      if (pathMatch && pathMatch[1]) {
        const basePath = parsed.pathname.replace(/\/.well-known\/(?:agent-skills|skills)\/.*$/, '');
        return `${parsed.protocol}//${parsed.host}${basePath}/${primaryPath}/${pathMatch[1]}/SKILL.md`;
      }

      // Otherwise, return the index URL (using primary path)
      const basePath = parsed.pathname.replace(/\/$/, '');
      return `${parsed.protocol}//${parsed.host}${basePath}/${primaryPath}/${this.INDEX_FILE}`;
    } catch {
      return url;
    }
  }

  /**
   * Get the source identifier for telemetry/storage.
   * Returns the full hostname with www. stripped.
   * e.g., "https://mintlify.com/docs" → "mintlify.com"
   *       "https://mppx-discovery-skills.vercel.app" → "mppx-discovery-skills.vercel.app"
   *       "https://www.example.com" → "example.com"
   *       "https://docs.lovable.dev" → "docs.lovable.dev"
   */
  getSourceIdentifier(url: string): string {
    try {
      const parsed = new URL(url);
      // Use full hostname, only strip www. prefix
      return parsed.hostname.replace(/^www\./, '');
    } catch {
      return 'unknown';
    }
  }

  /**
   * Check if a URL has a well-known skills index.
   */
  async hasSkillsIndex(url: string): Promise<boolean> {
    const result = await this.fetchIndex(url);
    return result !== null;
  }
}

export const wellKnownProvider = new WellKnownProvider();
