import { isAgentPresetSlug, type AgentPresetSlug } from "./agent-preset-slugs";

export const WAITLIST_SIGNUP_PATH = "/v1/waitlist";
export const WAITLIST_CONFIRM_PATH = "/v1/waitlist/confirm";
export const WAITLIST_EMAIL_FIRST_VERSION = "2026-12-23";
export const WAITLIST_FORM_VERSION = "2026-12-23.2";
export const WAITLIST_FORM_VERSIONS = [
  WAITLIST_EMAIL_FIRST_VERSION,
  WAITLIST_FORM_VERSION,
] as const;

export const WAITLIST_LIMITS = {
  emailCharacters: 254,
  bodyBytes: 4_096,
  linkLifetimeMs: 86_400_000,
  signupsPerHour: 10,
  confirmsPerHour: 30,
  emailsPerDay: 80,
  joinsPerDay: 1_000,
} as const;

export const WAITLIST_CONFIRM_ACTION = "Confirm my address";

export const WAITLIST_LINK_HOURS = WAITLIST_LIMITS.linkLifetimeMs / 3_600_000;

export type WaitlistFormVersion = (typeof WAITLIST_FORM_VERSIONS)[number];

export interface WaitlistSignup {
  readonly email: string;
  readonly agents: readonly AgentPresetSlug[];
  readonly formVersion: WaitlistFormVersion;
}

export interface WaitlistSignupRequest extends WaitlistSignup {
  readonly website: string;
}

export interface WaitlistConfirmRequest {
  readonly token: string;
}

export type WaitlistIntake =
  | { readonly kind: "signup"; readonly signup: WaitlistSignup }
  | {
      readonly kind: "trapped";
      readonly formVersion: WaitlistFormVersion | null;
    }
  | { readonly kind: "invalid_email" };

export type WaitlistRefusal =
  | { readonly status: "not_open" }
  | { readonly status: "rate_limited" }
  | { readonly status: "unavailable" };

export type WaitlistSignupReply =
  | { readonly status: "joined" }
  | { readonly status: "check_email" }
  | { readonly status: "invalid_email" }
  | WaitlistRefusal;

export type WaitlistConfirmReply =
  | {
      readonly status: "confirmed";
      readonly agents: readonly AgentPresetSlug[];
    }
  | { readonly status: "invalid_request" }
  | { readonly status: "link_expired" }
  | WaitlistRefusal;

export const WAITLIST_HTTP_STATUS = {
  joined: 200,
  check_email: 202,
  confirmed: 200,
  invalid_email: 400,
  invalid_request: 400,
  link_expired: 410,
  rate_limited: 429,
  not_open: 503,
  unavailable: 503,
} as const satisfies Record<
  (WaitlistSignupReply | WaitlistConfirmReply)["status"],
  number
>;

const EMAIL_PATTERN =
  /^(?=[^@]{1,64}@)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?=[0-9-]*[A-Za-z])[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?$/;

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEmail(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const address = raw.trim();
  return address.length <= WAITLIST_LIMITS.emailCharacters &&
    EMAIL_PATTERN.test(address)
    ? address.toLowerCase()
    : null;
}

function isAgentSlug(value: unknown): value is AgentPresetSlug {
  return typeof value === "string" && isAgentPresetSlug(value);
}

function parseAgents(raw: unknown): readonly AgentPresetSlug[] | null {
  return Array.isArray(raw) && raw.every(isAgentSlug)
    ? [...new Set(raw)]
    : null;
}

function parseFormVersion(raw: unknown): WaitlistFormVersion | null {
  return WAITLIST_FORM_VERSIONS.find((version) => version === raw) ?? null;
}

export function parseWaitlistIntake(raw: unknown): WaitlistIntake {
  if (!isRecord(raw) || typeof raw.website !== "string")
    return { kind: "invalid_email" };
  const formVersion = parseFormVersion(raw.formVersion);
  if (raw.website !== "") return { kind: "trapped", formVersion };
  const email = parseEmail(raw.email);
  const agents = parseAgents(raw.agents);
  if (email === null || agents === null || formVersion === null)
    return { kind: "invalid_email" };
  return { kind: "signup", signup: { email, agents, formVersion } };
}

export function parseWaitlistConfirmToken(raw: unknown): string | null {
  return isRecord(raw) && typeof raw.token === "string" && raw.token !== ""
    ? raw.token
    : null;
}

export function parseWaitlistSignupReply(raw: unknown): WaitlistSignupReply {
  const status = isRecord(raw) ? raw.status : null;
  switch (status) {
    case "joined":
    case "check_email":
    case "invalid_email":
    case "not_open":
    case "rate_limited":
      return { status };
    default:
      return { status: "unavailable" };
  }
}

export function parseWaitlistConfirmReply(raw: unknown): WaitlistConfirmReply {
  if (!isRecord(raw)) return { status: "unavailable" };
  const { status } = raw;
  switch (status) {
    case "confirmed": {
      const agents = parseAgents(raw.agents);
      return agents === null ? { status: "unavailable" } : { status, agents };
    }
    case "invalid_request":
    case "link_expired":
    case "not_open":
    case "rate_limited":
      return { status };
    default:
      return { status: "unavailable" };
  }
}
