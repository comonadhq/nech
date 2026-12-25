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

export const REPORT_TAGS = [...WORKFLOW_STATUS_TAGS, "STEP"] as const;

export type ReportTag = (typeof REPORT_TAGS)[number];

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
      readonly bare?: true | undefined;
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
      readonly tag: ReportTag;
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
const HOST_LABEL_PART =
  /^[a-z0-9\u00A0-\uFFFF](?:[a-z0-9\u00A0-\uFFFF-]{0,61}[a-z0-9\u00A0-\uFFFF])?$/i;
const DOMAIN_SEPARATOR = /[.\u3002\uFF0E\uFF61]/;
const IPV6_LITERAL_HOST = /^\[[0-9a-f:.]+\]$/i;

function isDomainSeparator(ch: string | undefined): boolean {
  return ch !== undefined && DOMAIN_SEPARATOR.test(ch);
}
const WEB_SCHEME_PREFIX = /^https?:\/\//i;
const MAILTO_SCHEME_PREFIX = /^mailto:/i;
const PORT_DIGITS = /^\d{1,5}$/;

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
  while (end > 0 && isDomainSeparator(lower[end - 1])) {
    end -= 1;
  }
  const trimmed = end === lower.length ? lower : lower.slice(0, end);
  if (IPV6_LITERAL_HOST.test(trimmed)) {
    const parsed = parseUrl(`https://${trimmed}/`);
    if (parsed !== null) {
      return parsed.hostname;
    }
  }
  return trimmed;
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

function normalizeMailtoDomain(rawDomain: string): string | null {
  const decoded = safeDecodeSegment(rawDomain) ?? rawDomain;
  if (decoded === "" || decoded.includes("/") || decoded.includes("@")) {
    return null;
  }
  const parsed = parseUrl(`https://${decoded}`);
  if (
    parsed === null ||
    parsed.username !== "" ||
    parsed.password !== "" ||
    parsed.port !== "" ||
    parsed.pathname !== "/" ||
    parsed.search !== "" ||
    parsed.hash !== ""
  ) {
    return null;
  }
  return normalizeHost(parsed.hostname);
}

function normalizeMailtoHref(url: ParsedUrlLike): ExternalHref | null {
  if (url.protocol !== "mailto:" || !/^[^\s@]+@[^\s@]+$/.test(url.pathname)) {
    return null;
  }
  const at = url.pathname.indexOf("@");
  const local = url.pathname.slice(0, at);
  const domain = url.pathname.slice(at + 1);
  const normalizedDomain = normalizeMailtoDomain(domain);
  if (normalizedDomain === null) {
    return `mailto:${url.href.slice(7)}`;
  }
  return `mailto:${local}@${normalizedDomain}${url.search}${url.hash}`;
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
    case "mailto:": {
      const normalized = normalizeMailtoHref(url);
      return normalized !== null
        ? { kind: "external", href: normalized }
        : REFUSED;
    }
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

export type SmartLinkKind =
  | "github_pr"
  | "github_issue"
  | "github_discussion"
  | "github_commit"
  | "gitlab_mr"
  | "gitlab_issue"
  | "linear_issue"
  | "web"
  | "mailto"
  | "raw";

export interface SmartLinkLabel {
  readonly label: string;
  readonly kind: SmartLinkKind;
  readonly compact: boolean;
}

export const SMART_LINK_MAX_LABEL = 48;

const GITHUB_PR_PATH =
  /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)\/?$/;
const GITHUB_ISSUE_PATH =
  /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)\/?$/;
const GITHUB_DISCUSSION_PATH =
  /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/discussions\/(\d+)\/?$/;
const GITHUB_COMMIT_PATH =
  /^\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/commit\/([0-9a-f]{7,40})\/?$/i;
const GITLAB_MR_PATH =
  /^\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)\/-\/merge_requests\/(\d+)\/?$/;
const GITLAB_ISSUE_PATH =
  /^\/([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)\/-\/issues\/(\d+)\/?$/;
const LINEAR_ISSUE_PATH =
  /^\/[A-Za-z0-9_.-]+\/issue\/([A-Z][A-Z0-9]{0,9}-\d+)(?:\/[^/]*)?\/?$/;

function truncateWithIntactPrefix(
  prefix: string,
  tail: string,
  maxCodePoints: number,
): string {
  const full = `${prefix}${tail}`;
  const fullPoints = Array.from(full);
  if (fullPoints.length <= maxCodePoints) return full;
  const prefixLen = Array.from(prefix).length;
  const remaining = maxCodePoints - prefixLen;
  if (remaining <= 4) {
    return tail === "" ? prefix : `${prefix}/…`;
  }
  const tailPoints = Array.from(tail);
  const headLen = Math.max(1, Math.floor((remaining - 1) * 0.6));
  const endLen = Math.max(1, remaining - 1 - headLen);
  return `${prefix}${tailPoints.slice(0, headLen).join("")}…${tailPoints.slice(-endLen).join("")}`;
}

export function formatSmartLinkLabel(url: string): SmartLinkLabel {
  const clean = sanitizeLinkLabelText(url);
  const parsed = parseUrl(clean);
  if (parsed === null) {
    return { label: clean, kind: "raw", compact: false };
  }
  if (parsed.protocol === "mailto:") {
    return {
      label: normalizeMailtoHref(parsed) ?? clean,
      kind: "mailto",
      compact: false,
    };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { label: clean, kind: "raw", compact: false };
  }

  const isHttps = parsed.protocol === "https:";
  const host = parsed.host;
  const normalizedHost = normalizeHost(parsed.hostname);

  if (
    isHttps &&
    parsed.port === "" &&
    parsed.search === "" &&
    parsed.hash === ""
  ) {
    if (normalizedHost === "github.com") {
      const pr = GITHUB_PR_PATH.exec(parsed.pathname);
      if (pr !== null) {
        return {
          label: `github.com/${pr[1]}/${pr[2]}#${pr[3]}`,
          kind: "github_pr",
          compact: true,
        };
      }
      const issue = GITHUB_ISSUE_PATH.exec(parsed.pathname);
      if (issue !== null) {
        return {
          label: `github.com/${issue[1]}/${issue[2]}#${issue[3]}`,
          kind: "github_issue",
          compact: true,
        };
      }
      const discussion = GITHUB_DISCUSSION_PATH.exec(parsed.pathname);
      if (discussion !== null) {
        return {
          label: `github.com/${discussion[1]}/${discussion[2]}#${discussion[3]}`,
          kind: "github_discussion",
          compact: true,
        };
      }
      const commit = GITHUB_COMMIT_PATH.exec(parsed.pathname);
      if (commit !== null) {
        return {
          label: `github.com/${commit[1]}/${commit[2]}@${(commit[3] ?? "").slice(0, 7).toLowerCase()}`,
          kind: "github_commit",
          compact: true,
        };
      }
    } else if (normalizedHost === "gitlab.com") {
      const mr = GITLAB_MR_PATH.exec(parsed.pathname);
      if (mr !== null) {
        return {
          label: `gitlab.com/${mr[1]}!${mr[2]}`,
          kind: "gitlab_mr",
          compact: true,
        };
      }
      const issue = GITLAB_ISSUE_PATH.exec(parsed.pathname);
      if (issue !== null) {
        return {
          label: `gitlab.com/${issue[1]}#${issue[2]}`,
          kind: "gitlab_issue",
          compact: true,
        };
      }
    } else if (normalizedHost === "linear.app") {
      const issue = LINEAR_ISSUE_PATH.exec(parsed.pathname);
      if (issue !== null) {
        return {
          label: `linear.app/${issue[1]}`,
          kind: "linear_issue",
          compact: true,
        };
      }
    }
  }

  const originPrefix = isHttps ? host : `http://${host}`;
  const tail =
    parsed.pathname === "/" && parsed.search === "" && parsed.hash === ""
      ? ""
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const label = truncateWithIntactPrefix(
    originPrefix,
    tail,
    SMART_LINK_MAX_LABEL,
  );
  return {
    label,
    kind: "web",
    compact: isHttps || label !== `${originPrefix}${tail}`,
  };
}

export function resolveBareSmartLink(
  node: Extract<RichInline, { readonly kind: "external_link" }>,
): SmartLinkLabel | null {
  if (node.bare !== true || node.hostHint !== undefined) return null;
  const smart = formatSmartLinkLabel(node.href);
  if (smart.kind === "mailto" || smart.kind === "raw") return null;
  return smart;
}

export function shortenUrlLabel(url: string): string {
  const clean = sanitizeLinkLabelText(url);
  const parsed = parseUrl(clean);
  if (
    parsed === null ||
    (parsed.protocol !== "https:" && parsed.protocol !== "http:")
  ) {
    const display =
      parsed?.protocol === "mailto:"
        ? (normalizeMailtoHref(parsed) ?? clean)
        : clean;
    const points = Array.from(display);
    if (points.length <= RICH_TEXT_LIMITS.bareUrlLabel) return display;
    const atIndex = display.indexOf("@");
    if (parsed?.protocol === "mailto:" && atIndex > 0) {
      const domain = display.slice(atIndex);
      const domainPoints = Array.from(domain);
      const localBudget =
        RICH_TEXT_LIMITS.bareUrlLabel - domainPoints.length - 1;
      if (localBudget >= 8) {
        return `${Array.from(display.slice(0, atIndex)).slice(0, localBudget).join("")}…${domain}`;
      }
      return display;
    }
    return `${points.slice(0, 40).join("")}…${points.slice(-23).join("")}`;
  }

  const origin = `${parsed.protocol}//${parsed.host}`;
  const tail =
    parsed.pathname === "/" && parsed.search === "" && parsed.hash === ""
      ? ""
      : `${parsed.pathname}${parsed.search}${parsed.hash}`;
  const full = `${origin}${tail}`;
  if (full.length <= RICH_TEXT_LIMITS.bareUrlLabel) {
    return full;
  }
  if (origin.length >= RICH_TEXT_LIMITS.bareUrlLabel) {
    return tail === "" ? origin : `${origin}/…`;
  }
  const fullPoints = Array.from(full);
  if (fullPoints.length <= RICH_TEXT_LIMITS.bareUrlLabel) {
    return full;
  }
  const remaining = RICH_TEXT_LIMITS.bareUrlLabel - origin.length;
  if (remaining <= 4) {
    return tail === "" ? origin : `${origin}/…`;
  }
  const tailPoints = Array.from(tail);
  const headLen = Math.max(1, Math.floor((remaining - 1) * 0.6));
  const endLen = Math.max(1, remaining - 1 - headLen);
  return `${origin}${tailPoints.slice(0, headLen).join("")}…${tailPoints.slice(-endLen).join("")}`;
}

const LABEL_TOKEN_LEADING_PUNCT = /^[([{<"'`«“‘]+/;
const LABEL_TOKEN_TRAILING_PUNCT = /[}>"'`»”’.,;:!?。\uFF0E\uFF61，、]/;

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

interface MailtoLabelHostRef {
  readonly kind: "mailto";
  readonly host: string;
  readonly address: string;
}

type LabelHostRef =
  { readonly kind: "web"; readonly host: string } | MailtoLabelHostRef;

function cutBeforeQueryOrHash(value: string): string {
  let end = value.length;
  const q = value.indexOf("?");
  const h = value.indexOf("#");
  if (q >= 0 && q < end) end = q;
  if (h >= 0 && h < end) end = h;
  return value.slice(0, end);
}

function isValidHost(host: string, allowSingleOrIpv6: boolean): boolean {
  if (host === "") return false;
  if (allowSingleOrIpv6 && IPV6_LITERAL_HOST.test(host)) {
    return parseUrl(`https://${host}/`) !== null;
  }
  const parts = host.split(DOMAIN_SEPARATOR);
  if (!allowSingleOrIpv6 && parts.length < 2) return false;
  for (const part of parts) {
    if (part.length === 0 || part.length > 63 || !HOST_LABEL_PART.test(part)) {
      return false;
    }
  }
  return true;
}

function parseMailtoHost(
  rest: string,
  allowSingleOrIpv6: boolean,
  normalizeDomainToAscii: boolean,
): MailtoLabelHostRef | undefined {
  const addr = cutBeforeQueryOrHash(rest);
  const at = addr.indexOf("@");
  if (at <= 0 || addr.indexOf("@", at + 1) !== -1 || addr.includes("/")) {
    return undefined;
  }
  const rawHost = addr.slice(at + 1);
  const candidate = isDomainSeparator(rawHost[rawHost.length - 1])
    ? rawHost.slice(0, -1)
    : rawHost;
  if (!isValidHost(candidate, allowSingleOrIpv6)) return undefined;
  const host = normalizeHost(candidate);
  const rawLocal = addr.slice(0, at);
  const local = (safeDecodeSegment(rawLocal) ?? rawLocal).toLowerCase();
  const domain = normalizeDomainToAscii
    ? (normalizeMailtoDomain(candidate) ?? host)
    : host;
  return {
    kind: "mailto",
    host: domain,
    address: `${local}@${domain}`,
  };
}

function parseAuthorityHostPart(
  rawHost: string,
  allowSingleOrIpv6: boolean,
): LabelHostRef | undefined {
  let host = rawHost;
  const closeBracket = host.lastIndexOf("]");
  const colon = host.lastIndexOf(":");
  if (colon > closeBracket && PORT_DIGITS.test(host.slice(colon + 1))) {
    host = host.slice(0, colon);
  }
  const candidate = isDomainSeparator(host[host.length - 1])
    ? host.slice(0, -1)
    : host;
  if (!isValidHost(candidate, allowSingleOrIpv6)) return undefined;
  return { kind: "web", host: normalizeHost(candidate) };
}

function parseWebAuthorityHosts(
  rest: string,
  allowSingleOrIpv6: boolean,
): LabelHostRef[] {
  let end = rest.length;
  const slash = rest.indexOf("/");
  const q = rest.indexOf("?");
  const h = rest.indexOf("#");
  if (slash >= 0 && slash < end) end = slash;
  if (q >= 0 && q < end) end = q;
  if (h >= 0 && h < end) end = h;
  const authority = rest.slice(0, end);
  if (allowSingleOrIpv6) {
    const at = authority.lastIndexOf("@");
    if (at >= 0) {
      const refs: LabelHostRef[] = [];
      const userPart = authority.slice(0, at);
      const userColon = userPart.indexOf(":");
      const userHost = parseAuthorityHostPart(
        userColon >= 0 ? userPart.slice(0, userColon) : userPart,
        false,
      );
      if (userHost !== undefined) refs.push(userHost);
      const hostPart = parseAuthorityHostPart(authority.slice(at + 1), true);
      if (hostPart !== undefined) refs.push(hostPart);
      return refs;
    }
  }
  const direct = parseAuthorityHostPart(authority, allowSingleOrIpv6);
  return direct === undefined ? [] : [direct];
}

function matchLabelHosts(candidate: string): LabelHostRef[] {
  if (MAILTO_SCHEME_PREFIX.test(candidate)) {
    const match = parseMailtoHost(candidate.slice(7), true, false);
    return match === undefined ? [] : [match];
  }
  const webPrefix = WEB_SCHEME_PREFIX.exec(candidate)?.[0];
  if (webPrefix !== undefined) {
    return parseWebAuthorityHosts(candidate.slice(webPrefix.length), true);
  }
  if (candidate.startsWith("//")) {
    return parseWebAuthorityHosts(candidate.slice(2), true);
  }
  if (
    candidate.includes("@") &&
    !candidate.includes("/") &&
    !candidate.includes("?") &&
    !candidate.includes("#")
  ) {
    const match = parseMailtoHost(candidate, false, false);
    return match === undefined ? [] : [match];
  }
  return parseWebAuthorityHosts(candidate, false);
}

function extractLabelHosts(token: string): LabelHostRef[] {
  const trimmed = trimLabelToken(token);
  if (trimmed === "") return [];
  const hosts = matchLabelHosts(trimmed);
  if (!trimmed.includes(",") && !trimmed.includes(";")) {
    return hosts;
  }
  for (const part of trimmed.split(/[,;]+/)) {
    const cleanPart = trimLabelToken(part);
    hosts.push(...matchLabelHosts(cleanPart));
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
  let targetMailto: string | null = null;
  let targetMailtoHint: string | null = null;
  if (href.startsWith("mailto:")) {
    targetMailto = parseMailtoHost(href.slice(7), true, true)?.address ?? null;
    const parsedTarget = parseUrl(href);
    targetMailtoHint =
      parsedTarget !== null
        ? (normalizeMailtoHref(parsedTarget) ?? href)
        : href;
  } else if (!href.startsWith("/w/")) {
    const parsedTarget = parseUrl(href);
    if (parsedTarget === null) return undefined;
    targetHost = normalizeHost(parsedTarget.hostname);
  }
  for (const token of cleaned.split(/\s+/)) {
    for (const ref of extractLabelHosts(token)) {
      if (targetMailto !== null) {
        switch (ref.kind) {
          case "mailto":
            if (ref.address !== targetMailto) return targetMailtoHint ?? href;
            break;
          case "web":
            return targetMailtoHint ?? href;
          default: {
            const unhandled: never = ref;
            return unhandled;
          }
        }
        continue;
      }
      if (targetHost === null) {
        return href;
      }
      if (ref.host !== targetHost) {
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
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 41) extraParens += 1;
    else if (code === 40) extraParens -= 1;
    else if (code === 93) extraBrackets += 1;
    else if (code === 91) extraBrackets -= 1;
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

export function isReportTag(value: string | undefined): value is ReportTag {
  return REPORT_TAGS.some((tag) => tag === value);
}
