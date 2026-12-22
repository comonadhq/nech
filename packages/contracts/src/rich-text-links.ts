import { WORKSPACE_SLUG_LEGACY_PATTERN } from "./workspace-naming";

export const RICH_TEXT_LIMITS = {
  blockDepth: 8,
  markDepth: 8,
  tableColumns: 32,
  destinationLength: 2048,
  destinationParens: 32,
  nodes: 4000,
  bareUrlLabel: 64,
} as const;

export const WORKFLOW_STATUS_TAGS = [
  "START",
  "PLAN",
  "QUESTION",
  "BLOCKED",
  "PR",
  "REVIEW",
  "CI",
  "MERGED",
  "RELEASED",
  "DONE",
] as const;

export type WorkflowStatusTag = (typeof WORKFLOW_STATUS_TAGS)[number];

export const DEFAULT_WORKSPACE_ORIGINS: readonly string[] = [
  "https://app.nech.ai",
  "http://localhost:3700",
  "http://127.0.0.1:3700",
];

export type WorkspaceHref = `/w/${string}`;
export type ExternalHref =
  `https:${string}` | `http:${string}` | `mailto:${string}`;

export interface RichMentionAtom {
  readonly start: number;
  readonly end: number;
  readonly label: string;
  readonly participantId: string | null;
}

export type RichTextPolicy =
  | {
      readonly allowInternalWorkspaceLinks: false;
      readonly workspaceOrigins: readonly string[];
      readonly hasResolvedOrigin?: boolean | undefined;
      readonly plainMentionLabels?: ReadonlyMap<string, string> | undefined;
    }
  | {
      readonly allowInternalWorkspaceLinks: true;
      readonly workspaceOrigins: readonly string[];
      readonly workspaceSlug: string;
      readonly accessibleChannelSlugs: ReadonlySet<string>;
      readonly mentions: readonly RichMentionAtom[];
      readonly hideRawMentionIds?: boolean | undefined;
      readonly plainMentionLabels?: ReadonlyMap<string, string> | undefined;
    };

export interface RichTextInput {
  readonly text: string;
  readonly policy: RichTextPolicy;
}

export interface RichTextRun {
  readonly kind: "text";
  readonly text: string;
}

export interface RichCodeSpan {
  readonly kind: "code";
  readonly text: string;
}

export interface RichMark<Child> {
  readonly kind: "strong" | "emphasis" | "strikethrough";
  readonly children: readonly Child[];
}

export type RichPhrase = RichTextRun | RichCodeSpan | RichMark<RichPhrase>;

export type RichInline =
  | RichTextRun
  | RichCodeSpan
  | RichMark<RichInline>
  | {
      readonly kind: "external_link";
      readonly href: ExternalHref;
      readonly children: readonly RichPhrase[];
      readonly hostHint?: string | undefined;
    }
  | {
      readonly kind: "workspace_link";
      readonly href: WorkspaceHref;
      readonly children: readonly RichPhrase[];
      readonly hostHint?: string | undefined;
    }
  | {
      readonly kind: "channel_link";
      readonly href: WorkspaceHref;
      readonly text: string;
    }
  | {
      readonly kind: "mention";
      readonly href: WorkspaceHref;
      readonly participantId: string;
      readonly text: string;
      readonly label: string;
    }
  | {
      readonly kind: "status";
      readonly tag: WorkflowStatusTag;
    };

export type RichAlign = "left" | "center" | "right" | null;
export type RichCell = readonly RichInline[];

export type RichBlock =
  | { readonly kind: "paragraph"; readonly children: readonly RichInline[] }
  | {
      readonly kind: "heading";
      readonly level: number;
      readonly children: readonly RichInline[];
    }
  | {
      readonly kind: "code_block";
      readonly language: string | null;
      readonly info: string | null;
      readonly text: string;
    }
  | { readonly kind: "quote"; readonly blocks: readonly RichBlock[] }
  | {
      readonly kind: "list";
      readonly start: number | null;
      readonly items: readonly (readonly RichBlock[])[];
    }
  | {
      readonly kind: "table";
      readonly align: readonly RichAlign[];
      readonly header: readonly RichCell[];
      readonly rows: readonly (readonly RichCell[])[];
    }
  | { readonly kind: "rule" };

export type RichLinkDecision =
  | { readonly kind: "external"; readonly href: ExternalHref }
  | { readonly kind: "workspace"; readonly href: WorkspaceHref }
  | { readonly kind: "withheld" }
  | { readonly kind: "refused" };

const REFUSED: RichLinkDecision = { kind: "refused" };
const BIDI_OR_INVISIBLE_TEST =
  /[\u061C\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
const BIDI_OR_INVISIBLE_REPLACE =
  /[\u061C\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
function hasUnsafeRawChars(raw: string): boolean {
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f || code === 0x5c) {
      return true;
    }
  }
  return false;
}
const RAW_MENTION_IN_URL_PATTERN =
  /nech(?:\\?:|%3[aA])p(?:\\?:|%3[aA])[0-9A-Fa-f]{8}-(?:[0-9A-Fa-f]{4}-){3}[0-9A-Fa-f]{12}/;
const URL_LIKE_LABEL =
  /^(?:https?:\/\/)?([a-z0-9\u00A0-\uFFFF](?:[a-z0-9\u00A0-\uFFFF-]{0,61}[a-z0-9\u00A0-\uFFFF])?(?:\.[a-z0-9\u00A0-\uFFFF](?:[a-z0-9\u00A0-\uFFFF-]{0,61}[a-z0-9\u00A0-\uFFFF])?)+)\.?(?::\d{1,5})?(?:[/?#].*)?$/i;
const EXPLICIT_SCHEME_HOST =
  /^https?:\/\/(\[[0-9a-f:.]+\]|[a-z0-9\u00A0-\uFFFF](?:[a-z0-9\u00A0-\uFFFF-]{0,61}[a-z0-9\u00A0-\uFFFF])?)\.?(?::\d{1,5})?(?:[/?#].*)?$/i;

interface ParsedUrlLike {
  readonly href: string;
  readonly origin: string;
  readonly protocol: string;
  readonly host: string;
  readonly hostname: string;
  readonly port: string;
  readonly username: string;
  readonly password: string;
  readonly pathname: string;
  readonly search: string;
  readonly hash: string;
}

declare const URL: new (input: string, base?: string) => ParsedUrlLike;

function parseUrl(raw: string, base?: string): ParsedUrlLike | null {
  try {
    return new URL(raw, base);
  } catch {
    return null;
  }
}

function safeDecodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function normalizeHost(hostname: string): string {
  const lower = hostname.toLowerCase();
  let end = lower.length;
  while (end > 0 && lower[end - 1] === ".") {
    end -= 1;
  }
  return end === lower.length ? lower : lower.slice(0, end);
}

function extractRawPath(raw: string): string {
  let start = 0;
  if (!raw.startsWith("/")) {
    const schemeEnd = raw.indexOf("://");
    if (schemeEnd >= 0) {
      const authorityStart = schemeEnd + 3;
      let authorityEnd = raw.length;
      const slash = raw.indexOf("/", authorityStart);
      const q = raw.indexOf("?", authorityStart);
      const h = raw.indexOf("#", authorityStart);
      if (slash >= 0 && slash < authorityEnd) authorityEnd = slash;
      if (q >= 0 && q < authorityEnd) authorityEnd = q;
      if (h >= 0 && h < authorityEnd) authorityEnd = h;
      if (raw[authorityEnd] !== "/") return "";
      start = authorityEnd;
    }
  }
  let end = raw.length;
  const q = raw.indexOf("?", start);
  const h = raw.indexOf("#", start);
  if (q >= 0 && q < end) end = q;
  if (h >= 0 && h < end) end = h;
  return raw.slice(start, end);
}

function hasRawOrEncodedDotSegment(rawPath: string): boolean {
  if (rawPath === "") return false;
  for (const segment of rawPath.split("/")) {
    if (segment === "." || segment === "..") return true;
    const decoded = safeDecodeSegment(segment);
    if (decoded === null) continue;
    for (const part of decoded.split(/[/\\]/)) {
      if (part === "." || part === "..") {
        return true;
      }
    }
  }
  return false;
}

function normalizeOrigin(url: ParsedUrlLike): string {
  const host = normalizeHost(url.hostname);
  return `${url.protocol}//${host}${url.port === "" ? "" : `:${url.port}`}`;
}

function workspaceOriginSet(policy: RichTextPolicy): ReadonlySet<string> {
  const origins = new Set<string>();
  for (const origin of DEFAULT_WORKSPACE_ORIGINS) {
    const parsed = parseUrl(origin);
    if (parsed !== null) origins.add(normalizeOrigin(parsed));
  }
  for (const origin of policy.workspaceOrigins) {
    const parsed = parseUrl(origin);
    if (parsed !== null) origins.add(normalizeOrigin(parsed));
  }
  return origins;
}

function workspaceHostSet(policy: RichTextPolicy): ReadonlySet<string> {
  const hosts = new Set<string>();
  for (const origin of DEFAULT_WORKSPACE_ORIGINS) {
    const parsed = parseUrl(origin);
    if (parsed !== null) hosts.add(normalizeHost(parsed.hostname));
  }
  for (const origin of policy.workspaceOrigins) {
    const parsed = parseUrl(origin);
    if (parsed !== null) hosts.add(normalizeHost(parsed.hostname));
  }
  return hosts;
}

function collapseSlashes(pathname: string): string {
  return pathname.replace(/\/+/g, "/");
}

function hasWorkspacePrefixSegment(pathname: string): boolean {
  const parts = collapseSlashes(pathname).split("/");
  if (parts.length < 3 || parts[0] !== "") return false;
  const prefix = safeDecodeSegment(parts[1] ?? "");
  return prefix !== null && prefix.toLowerCase() === "w";
}

function parseWorkspaceTail(pathname: string): string | null {
  const parts = collapseSlashes(pathname).split("/");
  if (parts.length < 3 || parts[0] !== "") return null;
  const prefix = safeDecodeSegment(parts[1] ?? "");
  if (prefix === null || prefix.toLowerCase() !== "w") return null;
  const rawSlug = parts[2] ?? "";
  const decodedSlug = safeDecodeSegment(rawSlug);
  if (decodedSlug === null) return null;
  if (!WORKSPACE_SLUG_LEGACY_PATTERN.test(decodedSlug)) return null;
  const rest = parts.slice(3).join("/");
  return rest.length > 0 ? `${decodedSlug}/${rest}` : decodedSlug;
}

function workspaceDecision(
  url: ParsedUrlLike,
  policy: RichTextPolicy,
): RichLinkDecision | null {
  const tail = parseWorkspaceTail(url.pathname);
  if (tail === null) return null;
  if (!policy.allowInternalWorkspaceLinks) return { kind: "withheld" };
  return { kind: "workspace", href: `/w/${tail}${url.search}${url.hash}` };
}

export function shouldHideRawMentionIds(policy: RichTextPolicy): boolean {
  return (
    !policy.allowInternalWorkspaceLinks || policy.hideRawMentionIds === true
  );
}

function hasRawMentionToken(raw: string): boolean {
  if (RAW_MENTION_IN_URL_PATTERN.test(raw)) return true;
  const decoded = safeDecodeSegment(raw);
  return decoded !== null && RAW_MENTION_IN_URL_PATTERN.test(decoded);
}

export function sanitizeLinkLabelText(raw: string): string {
  return raw.replace(BIDI_OR_INVISIBLE_REPLACE, "");
}

export function resolveRichLink(
  raw: string,
  policy: RichTextPolicy,
): RichLinkDecision {
  if (
    raw === "" ||
    raw.length > RICH_TEXT_LIMITS.destinationLength ||
    hasUnsafeRawChars(raw) ||
    BIDI_OR_INVISIBLE_TEST.test(raw) ||
    (shouldHideRawMentionIds(policy) && hasRawMentionToken(raw))
  ) {
    return REFUSED;
  }

  if (raw.startsWith("/")) {
    if (raw.startsWith("//")) return REFUSED;
    if (hasRawOrEncodedDotSegment(extractRawPath(raw))) return REFUSED;
    const url = parseUrl(raw, "https://nech.invalid");
    if (url === null || url.origin !== "https://nech.invalid") return REFUSED;
    return workspaceDecision(url, policy) ?? REFUSED;
  }

  if (!/^(?:https?:\/\/|mailto:)/i.test(raw)) return REFUSED;

  const url = parseUrl(raw);
  if (url === null || url.username !== "" || url.password !== "") {
    return REFUSED;
  }

  switch (url.protocol) {
    case "mailto:":
      return /^[^\s@]+@[^\s@]+$/.test(url.pathname)
        ? { kind: "external", href: `mailto:${url.href.slice(7)}` }
        : REFUSED;
    case "https:":
    case "http:": {
      if (hasRawOrEncodedDotSegment(extractRawPath(raw))) return REFUSED;
      if (!policy.allowInternalWorkspaceLinks) {
        const host = normalizeHost(url.hostname);
        if (
          workspaceHostSet(policy).has(host) &&
          hasWorkspacePrefixSegment(url.pathname)
        ) {
          return { kind: "withheld" };
        }
        if (
          policy.workspaceOrigins.length === 0 ||
          policy.hasResolvedOrigin === false
        ) {
          const unknownOriginWorkspace = workspaceDecision(url, policy);
          if (unknownOriginWorkspace !== null) return unknownOriginWorkspace;
        }
      } else if (workspaceOriginSet(policy).has(normalizeOrigin(url))) {
        const internal = workspaceDecision(url, policy);
        if (internal !== null) return internal;
      }
      if (url.protocol === "https:") {
        return { kind: "external", href: `https:${url.href.slice(6)}` };
      }
      return { kind: "external", href: `http:${url.href.slice(5)}` };
    }
    default:
      return REFUSED;
  }
}

export function shortenUrlLabel(url: string): string {
  const clean = sanitizeLinkLabelText(url);
  const parsed = parseUrl(clean);
  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:")
  ) {
    const points = Array.from(clean);
    if (points.length <= RICH_TEXT_LIMITS.bareUrlLabel) return clean;
    const atIndex = clean.indexOf("@");
    if (parsed?.protocol === "mailto:" && atIndex > 0) {
      const domain = clean.slice(atIndex);
      const domainPoints = Array.from(domain);
      const localBudget =
        RICH_TEXT_LIMITS.bareUrlLabel - domainPoints.length - 1;
      if (localBudget >= 8) {
        return `${Array.from(clean.slice(0, atIndex)).slice(0, localBudget).join("")}…${domain}`;
      }
      return clean;
    }
    return `${points.slice(0, 40).join("")}…${points.slice(-23).join("")}`;
  }

  const origin = `${parsed.protocol}//${parsed.host}`;
  const tail =
    parsed.pathname === "/" && parsed.search === "" && parsed.hash === ""
      ? ""
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const full = `${origin}${tail}`;
  const fullPoints = Array.from(full);
  if (fullPoints.length <= RICH_TEXT_LIMITS.bareUrlLabel) {
    return full;
  }
  const originPoints = Array.from(origin);
  const remaining = RICH_TEXT_LIMITS.bareUrlLabel - originPoints.length;
  if (remaining <= 4) {
    return tail === "" ? origin : `${origin}/…`;
  }
  const tailPoints = Array.from(tail);
  const headLen = Math.max(1, Math.floor((remaining - 1) * 0.6));
  const endLen = Math.max(1, remaining - 1 - headLen);
  return `${origin}${tailPoints.slice(0, headLen).join("")}…${tailPoints.slice(-endLen).join("")}`;
}

const LABEL_TOKEN_LEADING_PUNCT = /^[([{<"'`«“‘]+/;
const LABEL_TOKEN_TRAILING_PUNCT = /[}>"'`»”’.,;:!?。，、]/;

function trimLabelToken(token: string): string {
  const withoutLead = token.replace(LABEL_TOKEN_LEADING_PUNCT, "");
  let end = withoutLead.length;
  let extraParens = 0;
  let extraBrackets = 0;
  for (const ch of withoutLead) {
    if (ch === ")") extraParens += 1;
    else if (ch === "(") extraParens -= 1;
    else if (ch === "]") extraBrackets += 1;
    else if (ch === "[") extraBrackets -= 1;
  }
  while (end > 0) {
    const ch = withoutLead[end - 1] ?? "";
    if (ch === ")" && extraParens > 0) {
      extraParens -= 1;
    } else if (ch === "]" && extraBrackets > 0) {
      extraBrackets -= 1;
    } else if (!LABEL_TOKEN_TRAILING_PUNCT.test(ch)) {
      break;
    }
    end -= 1;
  }
  return withoutLead.slice(0, end);
}

function matchLabelHost(candidate: string): string | undefined {
  return (
    URL_LIKE_LABEL.exec(candidate)?.[1] ??
    EXPLICIT_SCHEME_HOST.exec(candidate)?.[1]
  );
}

function extractLabelHosts(token: string): string[] {
  const trimmed = trimLabelToken(token);
  if (trimmed === "") return [];
  const hosts: string[] = [];
  const direct = matchLabelHost(trimmed);
  if (direct !== undefined) {
    hosts.push(normalizeHost(direct));
  }
  if (!trimmed.includes(",") && !trimmed.includes(";")) {
    return hosts;
  }
  for (const part of trimmed.split(/[,;]+/)) {
    const cleanPart = trimLabelToken(part);
    const match = matchLabelHost(cleanPart);
    if (match !== undefined) {
      hosts.push(normalizeHost(match));
    }
  }
  return hosts;
}

export function detectLinkHostHint(
  labelText: string,
  href: ExternalHref | WorkspaceHref,
): string | undefined {
  const cleaned = sanitizeLinkLabelText(labelText).trim();
  if (cleaned === "") return undefined;
  let targetHost: string | null = null;
  if (!href.startsWith("/w/") && !href.startsWith("mailto:")) {
    const parsedTarget = parseUrl(href);
    if (parsedTarget === null) return undefined;
    targetHost = normalizeHost(parsedTarget.hostname);
  }
  for (const token of cleaned.split(/\s+/)) {
    for (const labelHost of extractLabelHosts(token)) {
      if (targetHost === null) {
        return href;
      }
      if (labelHost !== targetHost) {
        return targetHost;
      }
    }
  }
  return undefined;
}

export function trimBareUrl(raw: string): string {
  let end = raw.length;
  let extraParens = 0;
  let extraBrackets = 0;
  for (const ch of raw) {
    if (ch === ")") extraParens += 1;
    else if (ch === "(") extraParens -= 1;
    else if (ch === "]") extraBrackets += 1;
    else if (ch === "[") extraBrackets -= 1;
  }
  while (end > 0) {
    const ch = raw[end - 1] ?? "";
    if (ch === ")" && extraParens > 0) {
      extraParens -= 1;
    } else if (ch === "]" && extraBrackets > 0) {
      extraBrackets -= 1;
    } else if (ch === ".") {
      if (
        end >= 2 &&
        raw[end - 2] === "." &&
        (end === 2 || raw[end - 3] === "/")
      ) {
        break;
      }
    } else if (!/[?!,:;*_~'"。，、）」]/.test(ch)) {
      break;
    }
    end -= 1;
  }
  return raw.slice(0, end);
}

export function isWorkflowStatusTag(
  value: string | undefined,
): value is WorkflowStatusTag {
  return WORKFLOW_STATUS_TAGS.some((tag) => tag === value);
}
