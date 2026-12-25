import { createHash } from "node:crypto";
import {
  AGENT_PRESETS_BY_SLUG,
  NECH_COMPANY,
  WAITLIST_CONFIRM_ACTION,
  WAITLIST_LINK_HOURS,
  type WaitlistSignup,
} from "@nech/contracts";
import { isRecord } from "@nech/runtime";

export interface ResendCall {
  readonly method: "GET" | "POST" | "PATCH";
  readonly path: string;
  readonly body?: unknown;
  readonly idempotencyKey?: string;
}

export type ResendWriteOutcome = "accepted" | "duplicate" | "refused";

export interface WaitlistDestination {
  readonly segmentId: string;
  readonly newsTopicId: string;
}

export interface WaitlistClaim extends WaitlistSignup {
  readonly submittedAtMs: number;
}

export interface WaitlistContact {
  readonly appliedClaimMs: number | null;
  readonly isUnsubscribed: boolean;
}

export interface WaitlistJoinInput {
  readonly contact: WaitlistContact | "absent";
  readonly claim: WaitlistClaim;
  readonly destination: WaitlistDestination;
}

export interface WaitlistConfirmInput extends WaitlistJoinInput {
  readonly confirmedAtMs: number;
}

const JOINED_EVENT = "waitlist.joined";
const CLAIM_MARKER = "waitlist_submitted_at";
const REPEATED_KEY_ERRORS: ReadonlySet<unknown> = new Set([
  "invalid_idempotent_request",
  "concurrent_idempotent_requests",
]);
const HTML_ESCAPES: Readonly<Record<string, string>> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char] ?? char);
}

function toHtmlParagraph(text: string): string {
  return `<p>${escapeHtml(text)}</p>`;
}

function contactPath(email: string): string {
  return `/contacts/${encodeURIComponent(email)}`;
}

function listOrNone(items: readonly string[], separator: string): string {
  return items.length === 0 ? "none" : items.join(separator);
}

function describeClaim({ email, agents }: WaitlistClaim): readonly string[] {
  const names = agents.map((slug) => AGENT_PRESETS_BY_SLUG[slug].displayName);
  return [
    `Someone asked to add ${email} to the Nech waiting list.`,
    "If you confirm, you get news about Nech from Comonad Limited and your invitation to sign up. You can unsubscribe any time.",
    `Agents chosen on the form: ${listOrNone(names, ", ")}.`,
  ];
}

function describeCompany(): string {
  const { legalName, registeredIn, companyNumber, registeredOffice } =
    NECH_COMPANY;
  return `${legalName}. Registered in ${registeredIn}, number ${companyNumber}. Registered office: ${registeredOffice}.`;
}

export function buildConfirmationEmail(input: {
  readonly from: string;
  readonly confirmUrl: string;
  readonly claim: WaitlistClaim;
}): ResendCall {
  const { from, confirmUrl, claim } = input;
  const facts = describeClaim(claim);
  const action = `Open this page and press "${WAITLIST_CONFIRM_ACTION}"`;
  const closing = `The link works for ${WAITLIST_LINK_HOURS} hours. If you did not ask for this, ignore this email and you do not join the list.`;
  const company = describeCompany();
  return {
    method: "POST",
    path: "/emails",
    idempotencyKey: `waitlist.confirm/${sha256Hex(claim.email)}`,
    body: {
      from,
      to: [claim.email],
      reply_to: [NECH_COMPANY.contactEmail],
      subject: "Confirm your place on the Nech waiting list",
      text: [...facts, `${action}:\n${confirmUrl}`, closing, company].join(
        "\n\n",
      ),
      html: [
        ...facts.map(toHtmlParagraph),
        `<p><a href="${escapeHtml(confirmUrl)}">${escapeHtml(action)}</a></p>`,
        toHtmlParagraph(closing),
        toHtmlParagraph(company),
      ].join("\n"),
    },
  };
}

export function readResendWrite(
  status: number,
  body: unknown,
): ResendWriteOutcome {
  if (!isRecord(body)) return "refused";
  if (status >= 200 && status < 300) return "accepted";
  return status === 409 && REPEATED_KEY_ERRORS.has(body.name)
    ? "duplicate"
    : "refused";
}

export function buildContactLookup(email: string): ResendCall {
  return { method: "GET", path: contactPath(email) };
}

export type NewsChoice = "opt_in" | "opt_out";

export function buildNewsLookup(email: string): ResendCall {
  return { method: "GET", path: `${contactPath(email)}/topics?limit=100` };
}

export function parseNewsChoice(
  status: number,
  body: unknown,
  newsTopicId: string,
): NewsChoice | "unreadable" {
  if (
    status !== 200 ||
    !isRecord(body) ||
    body.object !== "list" ||
    !Array.isArray(body.data)
  )
    return "unreadable";
  const topics: readonly unknown[] = body.data;
  const news = topics.filter(isRecord).find(({ id }) => id === newsTopicId);
  return news?.subscription === "opt_in" || news?.subscription === "opt_out"
    ? news.subscription
    : "unreadable";
}

function isEpochMs(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function parseContactLookup(
  status: number,
  body: unknown,
): WaitlistContact | "absent" | "unreadable" {
  if (!isRecord(body)) return "unreadable";
  if (status === 404 && body.name === "not_found") return "absent";
  if (status !== 200 || body.object !== "contact" || !isRecord(body.properties))
    return "unreadable";
  const isUnsubscribed = body.unsubscribed === true;
  const marker = body.properties[CLAIM_MARKER];
  if (marker === undefined) return { appliedClaimMs: null, isUnsubscribed };
  return isRecord(marker) && marker.type === "number" && isEpochMs(marker.value)
    ? { appliedClaimMs: marker.value, isUnsubscribed }
    : "unreadable";
}

interface ConsentRecord {
  readonly [CLAIM_MARKER]: number;
  readonly waitlist_confirmed_at?: string;
  readonly waitlist_form_version: string;
  readonly waitlist_agents: string;
}

function buildConsentRecord({ claim }: WaitlistJoinInput): ConsentRecord {
  return {
    [CLAIM_MARKER]: claim.submittedAtMs,
    waitlist_form_version: claim.formVersion,
    waitlist_agents: listOrNone(claim.agents, ","),
  };
}

function buildNewsOptIn({ destination }: WaitlistJoinInput) {
  return [{ id: destination.newsTopicId, subscription: "opt_in" }];
}

function buildContactCreate(
  input: WaitlistJoinInput,
  properties: ConsentRecord,
): ResendCall {
  return {
    method: "POST",
    path: "/contacts",
    body: {
      email: input.claim.email,
      segments: [{ id: input.destination.segmentId }],
      topics: buildNewsOptIn(input),
      properties,
    },
  };
}

function buildContactUpdates(
  input: WaitlistJoinInput,
  change: {
    readonly unsubscribed?: false;
    readonly properties: ConsentRecord;
  },
): readonly ResendCall[] {
  const path = contactPath(input.claim.email);
  const segmentId = encodeURIComponent(input.destination.segmentId);
  return [
    { method: "POST", path: `${path}/segments/${segmentId}` },
    { method: "PATCH", path: `${path}/topics`, body: buildNewsOptIn(input) },
    { method: "PATCH", path, body: change },
  ];
}

function buildJoinedEvent({
  email,
  agents,
  submittedAtMs,
}: WaitlistClaim): ResendCall {
  return {
    method: "POST",
    path: "/events/send",
    idempotencyKey: `${JOINED_EVENT}/${sha256Hex(`${submittedAtMs}/${email}`)}`,
    body: {
      event: JOINED_EVENT,
      email,
      payload: { agents: listOrNone(agents, ",") },
    },
  };
}

export function isClaimApplied(
  { appliedClaimMs }: WaitlistContact,
  claim: WaitlistClaim,
): boolean {
  return appliedClaimMs !== null && appliedClaimMs >= claim.submittedAtMs;
}

export interface WaitlistJoinPlan {
  readonly contactWrites: readonly ResendCall[];
  readonly joinedEvent: ResendCall;
}

export function planWaitlistJoin(input: WaitlistJoinInput): WaitlistJoinPlan {
  const properties = buildConsentRecord(input);
  return {
    contactWrites:
      input.contact === "absent"
        ? [buildContactCreate(input, properties)]
        : buildContactUpdates(input, { properties }),
    joinedEvent: buildJoinedEvent(input.claim),
  };
}

export function planWaitlistConfirm(
  input: WaitlistConfirmInput,
): readonly ResendCall[] {
  const { contact, claim } = input;
  const joined = buildJoinedEvent(claim);
  const properties = {
    ...buildConsentRecord(input),
    waitlist_confirmed_at: new Date(input.confirmedAtMs).toISOString(),
  };
  if (contact === "absent")
    return [buildContactCreate(input, properties), joined];
  if (!isClaimApplied(contact, claim))
    return [
      ...buildContactUpdates(input, { unsubscribed: false, properties }),
      joined,
    ];
  return contact.appliedClaimMs === claim.submittedAtMs ? [joined] : [];
}
