/**
 * Helpers for the v0.2.0 well-known agent-skills discovery schema.
 *
 * Spec: https://github.com/cloudflare/agent-skills-discovery-rfc
 * Schema URI: https://schemas.agentskills.io/discovery/0.2.0/schema.json
 *
 * Key differences from v0.1.0 (the legacy `files: string[]` shape):
 *  - top-level `$schema` field declares the schema version
 *  - each skill entry has `type` ("skill-md" | "archive"), `url`, and `digest`
 *    instead of `files: string[]`
 *  - `digest` is the SHA-256 of the artifact's raw bytes,
 *    formatted as `sha256:{64 lowercase hex chars}`
 *
 * This module is intentionally side-effect-free and dependency-free so it can
 * be unit-tested without a network or filesystem.
 */
import { createHash } from 'crypto';

/**
 * The opaque schema URI for v0.2.0.
 * Clients MUST match this string against the index `$schema` field.
 */
export const V02_SCHEMA_URI = 'https://schemas.agentskills.io/discovery/0.2.0/schema.json';

/**
 * Skill name validation regex matching the Agent Skills spec:
 *  - 1 to 64 characters
 *  - lowercase alphanumeric and hyphens only
 *  - MUST NOT start or end with a hyphen
 *  - MUST NOT contain consecutive hyphens
 *
 * Single-character names must be a single alphanumeric.
 */
const NAME_REGEX = /^[a-z0-9]([a-z0-9-]{0,62}[a-z0-9])?$/;
const CONSECUTIVE_HYPHENS = /--/;

/**
 * Lowercase hex sha256 digest format: `sha256:` followed by 64 hex chars.
 */
const DIGEST_REGEX = /^sha256:[a-f0-9]{64}$/;

/** Allowed `type` values for v0.2.0 entries. */
export type V02SkillType = 'skill-md' | 'archive';

/**
 * A v0.2.0 well-known skill index entry.
 * `digest` is the SHA-256 of the artifact's raw bytes.
 */
export interface WellKnownSkillEntryV02 {
  name: string;
  type: V02SkillType;
  description: string;
  url: string;
  digest: string;
}

/**
 * Top-level v0.2.0 index shape.
 */
export interface WellKnownIndexV02 {
  $schema: string;
  skills: WellKnownSkillEntryV02[];
}

/**
 * True iff the parsed index declares the v0.2.0 schema URI.
 *
 * The `$schema` URI is opaque per the spec — clients MUST string-match it
 * against known schema URIs. An unrecognized URI is NOT v0.2.0.
 */
export function isV02Schema(index: unknown): boolean {
  if (!index || typeof index !== 'object') return false;
  const schema = (index as Record<string, unknown>)['$schema'];
  return schema === V02_SCHEMA_URI;
}

/**
 * Validate a skill name per the Agent Skills naming spec.
 * Exposed for testing.
 */
export function isValidSkillName(name: string): boolean {
  if (!name || name.length < 1 || name.length > 64) return false;
  if (CONSECUTIVE_HYPHENS.test(name)) return false;
  return NAME_REGEX.test(name);
}

/**
 * Validate a single v0.2.0 skill entry.
 * Returns true iff every required field is present, well-formed,
 * and the `type` is recognized.
 */
export function isValidSkillEntryV02(entry: unknown): entry is WellKnownSkillEntryV02 {
  if (!entry || typeof entry !== 'object') return false;
  const e = entry as Record<string, unknown>;

  if (typeof e['name'] !== 'string' || !isValidSkillName(e['name'] as string)) return false;
  if (e['type'] !== 'skill-md' && e['type'] !== 'archive') return false;
  if (typeof e['description'] !== 'string' || (e['description'] as string).length === 0) {
    return false;
  }
  if (typeof e['url'] !== 'string' || (e['url'] as string).length === 0) return false;
  if (typeof e['digest'] !== 'string' || !DIGEST_REGEX.test(e['digest'] as string)) return false;

  return true;
}

/**
 * Validate the top-level v0.2.0 index shape.
 *
 * The index is valid iff:
 *  - `$schema` matches `V02_SCHEMA_URI`
 *  - `skills` is an array
 *  - every entry passes `isValidSkillEntryV02`
 *
 * Mixed valid/invalid arrays are rejected — the spec requires the WHOLE
 * index to be well-formed before the client uses it.
 */
export function isValidV02Index(index: unknown): index is WellKnownIndexV02 {
  if (!isV02Schema(index)) return false;
  const i = index as Record<string, unknown>;
  if (!Array.isArray(i['skills'])) return false;
  for (const entry of i['skills'] as unknown[]) {
    if (!isValidSkillEntryV02(entry)) return false;
  }
  return true;
}

/**
 * Resolve a v0.2.0 entry's `url` field per RFC 3986 §5 using the index URL
 * as the base URI.
 *
 * - Absolute URL (scheme://host/...): returned as-is
 * - Path-absolute (/foo/bar): resolved against the index origin
 * - Relative (foo/bar): resolved against the index URL DIRECTORY
 *
 * @param indexUrl the absolute URL of `index.json`
 * @param entryUrl the `url` field from a skill entry
 * @returns the absolute URL of the artifact
 */
export function resolveArtifactUrl(indexUrl: string, entryUrl: string): string {
  // `URL` already implements RFC 3986 §5 reference resolution when
  // `entryUrl` is absolute, path-absolute, or relative.
  return new URL(entryUrl, indexUrl).toString();
}

/**
 * Compute the SHA-256 of raw bytes and format as `sha256:{lowercase-hex}` —
 * matching the format the v0.2.0 spec mandates.
 */
export function computeArtifactDigest(bytes: Uint8Array): string {
  const hex = createHash('sha256').update(bytes).digest('hex');
  return `sha256:${hex}`;
}

/**
 * Verify an artifact's bytes match the entry's declared digest.
 *
 * Returns `true` on match. Returns `false` on:
 *  - digest mismatch (corrupted or tampered content)
 *  - malformed declared digest (defense in depth — already rejected by
 *    `isValidSkillEntryV02`, but defensive callers may pass through here)
 */
export function verifyArtifactDigest(declaredDigest: string, bytes: Uint8Array): boolean {
  if (!DIGEST_REGEX.test(declaredDigest)) return false;
  return computeArtifactDigest(bytes) === declaredDigest;
}
