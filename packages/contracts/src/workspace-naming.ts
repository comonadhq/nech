import {
  CURATED_BRAND_TERMS,
  NECH_IMPERSONATION_TERMS,
  PROFANITY_TERMS,
  SYSTEM_ROUTE_SLUGS,
} from "./workspace-naming-terms";

export const MIN_WORKSPACE_SLUG_LENGTH = 2;
export const MAX_WORKSPACE_SLUG_LENGTH = 63;
export const MAX_WORKSPACE_NAME_CODE_POINTS = 120;
export const WORKSPACE_URL_HOST = "app.nech.ai";

export const WORKSPACE_SLUG_CANONICAL_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const WORKSPACE_SLUG_INPUT_CANONICAL_PATTERN =
  /^\s*[a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*\s*$/;
export const WORKSPACE_SLUG_LEGACY_PATTERN = /^[a-z0-9][a-z0-9-]{1,62}$/;
export const WORKSPACE_SLUG_LEGACY_INPUT_PATTERN =
  /^\s*[a-zA-Z0-9][a-zA-Z0-9-]{1,62}\s*$/;

export type WorkspaceNamingRejection =
  "slug_format" | "slug_blocked" | "name_format" | "name_blocked";

export interface WorkspaceNamingInput {
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}

export interface NormalizedWorkspaceNaming {
  readonly slug?: string | undefined;
  readonly name?: string | undefined;
}

export type WorkspaceNamingResult =
  | { readonly ok: true; readonly value: NormalizedWorkspaceNaming }
  | { readonly ok: false; readonly rejection: WorkspaceNamingRejection };

const SYSTEM_ROUTE_SET: ReadonlySet<string> = new Set(SYSTEM_ROUTE_SLUGS);
const NECH_IMPERSONATION_SET: ReadonlySet<string> = new Set(
  NECH_IMPERSONATION_TERMS,
);
const CURATED_BRAND_SET: ReadonlySet<string> = new Set(CURATED_BRAND_TERMS);
const PROFANITY_SET: ReadonlySet<string> = new Set(PROFANITY_TERMS);

const COMBINING_DIACRITICS_PATTERN = /[\u0300-\u036F]+/g;

const SPECIAL_LATIN_FOLDS: Readonly<Record<string, string>> = {
  ß: "ss",
  ẞ: "ss",
  ø: "o",
  Ø: "o",
  ł: "l",
  Ł: "l",
  ı: "i",
  İ: "i",
  æ: "ae",
  Æ: "ae",
  œ: "oe",
  Œ: "oe",
  đ: "d",
  Đ: "d",
};

const SPECIAL_LATIN_PATTERN = /[ßẞøØłŁıİæÆœŒđĐ]/g;

export function countCodePoints(value: string): number {
  return Array.from(value).length;
}

function trimAsciiSpaces(value: string): string {
  return value.replace(/^ +| +$/g, "");
}

export function foldWorkspaceText(value: string): string {
  const mapped = value.replace(
    SPECIAL_LATIN_PATTERN,
    (ch) => SPECIAL_LATIN_FOLDS[ch] ?? ch,
  );
  return mapped
    .normalize("NFKD")
    .replace(COMBINING_DIACRITICS_PATTERN, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function hasDisallowedWorkspaceNameChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (
      code <= 0x1f ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x200b ||
      code === 0x200c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

function hasVisibleWorkspaceNameChar(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0);
    if (code === undefined) continue;
    if (code === 0x200d || code === 0xfe0e || code === 0xfe0f) continue;
    if (!/\s/.test(ch)) return true;
  }
  return false;
}

export function normalizeWorkspaceNameStructurally(
  raw: string,
): string | undefined {
  if (hasDisallowedWorkspaceNameChars(raw)) return undefined;
  if (countCodePoints(raw) > MAX_WORKSPACE_NAME_CODE_POINTS) return undefined;
  const trimmed = raw.trim();
  const length = countCodePoints(trimmed);
  if (length < 1 || length > MAX_WORKSPACE_NAME_CODE_POINTS) return undefined;
  if (!hasVisibleWorkspaceNameChar(trimmed)) return undefined;
  return trimmed;
}

export function normalizeLegacyWorkspaceSlugStructurally(
  raw: string,
): string | undefined {
  if (hasDisallowedWorkspaceNameChars(raw)) return undefined;
  if (countCodePoints(raw) > MAX_WORKSPACE_SLUG_LENGTH) return undefined;
  const normalized = trimAsciiSpaces(raw).toLowerCase();
  if (
    normalized.length < MIN_WORKSPACE_SLUG_LENGTH ||
    normalized.length > MAX_WORKSPACE_SLUG_LENGTH ||
    !WORKSPACE_SLUG_LEGACY_PATTERN.test(normalized)
  ) {
    return undefined;
  }
  return normalized;
}

function hasProfaneTokens(tokens: readonly string[], compact: string): boolean {
  if (
    tokens.length > 1 &&
    tokens.every((token) => token.length === 1) &&
    PROFANITY_SET.has(compact)
  ) {
    return true;
  }
  for (const token of tokens) {
    if (PROFANITY_SET.has(token)) return true;
  }
  return false;
}

function isBlockedSlug(normalizedSlug: string): boolean {
  if (SYSTEM_ROUTE_SET.has(normalizedSlug)) return true;
  const compact = normalizedSlug.replace(/-/g, "");
  if (NECH_IMPERSONATION_SET.has(compact) || CURATED_BRAND_SET.has(compact)) {
    return true;
  }
  return hasProfaneTokens(normalizedSlug.split("-"), compact);
}

function isBlockedName(cleanedName: string): boolean {
  const folded = foldWorkspaceText(cleanedName);
  if (folded === "") return false;
  const compact = folded.replace(/ /g, "");
  if (NECH_IMPERSONATION_SET.has(compact) || CURATED_BRAND_SET.has(compact)) {
    return true;
  }
  return hasProfaneTokens(folded.split(" "), compact);
}

export function parseWorkspaceNaming(
  input: WorkspaceNamingInput,
): WorkspaceNamingResult {
  let normalizedSlug: string | undefined;
  if (input.slug !== undefined) {
    if (
      hasDisallowedWorkspaceNameChars(input.slug) ||
      countCodePoints(input.slug) > MAX_WORKSPACE_SLUG_LENGTH
    ) {
      return { ok: false, rejection: "slug_format" };
    }
    const candidate = trimAsciiSpaces(input.slug).toLowerCase();
    if (
      candidate.length < MIN_WORKSPACE_SLUG_LENGTH ||
      candidate.length > MAX_WORKSPACE_SLUG_LENGTH ||
      !WORKSPACE_SLUG_CANONICAL_PATTERN.test(candidate)
    ) {
      return { ok: false, rejection: "slug_format" };
    }
    if (isBlockedSlug(candidate)) {
      return { ok: false, rejection: "slug_blocked" };
    }
    normalizedSlug = candidate;
  }

  let normalizedName: string | undefined;
  if (input.name !== undefined) {
    const candidate = normalizeWorkspaceNameStructurally(input.name);
    if (candidate === undefined) {
      return { ok: false, rejection: "name_format" };
    }
    if (isBlockedName(candidate)) {
      return { ok: false, rejection: "name_blocked" };
    }
    normalizedName = candidate;
  }

  return {
    ok: true,
    value: {
      ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
      ...(normalizedName !== undefined ? { name: normalizedName } : {}),
    },
  };
}

export function describeWorkspaceNamingRejection(
  rejection: WorkspaceNamingRejection,
): string {
  switch (rejection) {
    case "slug_format":
      return "workspace slug must be 2 to 63 lowercase letters, digits, or single interior hyphens";
    case "slug_blocked":
      return "workspace slug is not allowed";
    case "name_format":
      return "workspace name must be 1 to 120 visible characters without control characters";
    case "name_blocked":
      return "workspace name is not allowed";
  }
}

export function slugifyWorkspaceName(name: string): string {
  const folded = foldWorkspaceText(name);
  return folded
    .replace(/ +/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_WORKSPACE_SLUG_LENGTH)
    .replace(/^-+|-+$/g, "");
}

export function formatWorkspaceUrl(slug: string): string {
  const normalized = trimAsciiSpaces(slug).toLowerCase();
  return `${WORKSPACE_URL_HOST}/w/${normalized}`;
}
