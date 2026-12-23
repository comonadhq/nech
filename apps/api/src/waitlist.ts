import type { SecretCipher } from "@nech/auth";
import {
  NECH_WEBSITE_URL,
  parseWaitlistConfirmToken,
  parseWaitlistIntake,
  WAITLIST_CONFIRM_PATH,
  WAITLIST_EMAIL_FIRST_VERSION,
  WAITLIST_HTTP_STATUS,
  WAITLIST_LIMITS,
  WAITLIST_SIGNUP_PATH,
  type WaitlistConfirmReply,
  type WaitlistSignupReply,
} from "@nech/contracts";
import { parseCanonicalPublicOrigin } from "@nech/domain";
import type { createLogger } from "@nech/observability/logger";
import {
  buildConfirmationEmail,
  buildContactLookup,
  buildNewsLookup,
  isClaimApplied,
  parseContactLookup,
  parseNewsChoice,
  planWaitlistConfirm,
  planWaitlistJoin,
  readResendWrite,
  type NewsChoice,
  type ResendCall,
  type ResendWriteOutcome,
  type WaitlistClaim,
  type WaitlistContact,
  type WaitlistDestination,
} from "@nech/protocols";
import {
  createEgressFetch,
  EgressFetchError,
  isRecord,
  type SharedRateLimitPort,
} from "@nech/runtime";
import type { Context, Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { resolveClientIp, routeLimit } from "./ip-limit";
import { openWaitlistToken, sealWaitlistToken } from "./waitlist-token";

type Env = Readonly<Record<string, string | undefined>>;
type ResendFetch = (url: string, init: RequestInit) => Promise<Response>;
type WaitlistReply = WaitlistSignupReply | WaitlistConfirmReply;

export interface ResendAnswer {
  readonly status: number;
  readonly body: unknown;
}

export interface WaitlistService {
  readonly from: string;
  readonly destination: WaitlistDestination;
  readonly send: (call: ResendCall) => Promise<ResendAnswer>;
}

export interface WaitlistRouteDeps {
  readonly waitlist?: WaitlistService | undefined;
  readonly websiteOrigin?: string | undefined;
  readonly secretCipher?: SecretCipher | undefined;
  readonly sharedLimiter?: SharedRateLimitPort | undefined;
  readonly trustProxy?: boolean | undefined;
  readonly now?: (() => Date) | undefined;
  readonly logger?: Pick<ReturnType<typeof createLogger>, "warn"> | undefined;
}

interface ResendExchange {
  readonly answer: ResendAnswer;
  readonly isAnswerLost: boolean;
}

type ResendWriteResult = ResendWriteOutcome | "unknown";
type EgressFailureTag = EgressFetchError["failure"]["_tag"];

interface AdmittedRequest {
  readonly service: WaitlistService;
  readonly cipher: SecretCipher;
  readonly websiteOrigin: string;
  readonly dailyEmails: ReturnType<typeof routeLimit>;
  readonly dailyJoins: ReturnType<typeof routeLimit>;
  readonly logger: WaitlistRouteDeps["logger"];
  readonly nowMs: number;
  readonly body: unknown;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const CONFIRM_PAGE_PATH = "/waitlist/confirm";
const RESEND_USER_AGENT = "waiting-list/1.0";
const RESEND_ERROR_NAME = /^[A-Za-z_]{1,64}$/;
const REQUIRED_ENV = [
  "NECH_RESEND_API_KEY",
  "NECH_WAITLIST_FROM",
  "NECH_WAITLIST_SEGMENT_ID",
  "NECH_WAITLIST_NEWS_TOPIC_ID",
] as const;
const LOSES_ANSWER: Readonly<Record<EgressFailureTag, boolean>> = {
  BodyRefused: false,
  DestinationRejected: false,
  EgressDnsError: false,
  MethodRefused: false,
  OriginRefused: false,
  RedirectRefused: false,
  EgressTimeout: true,
  EgressTransportError: true,
  ResponseBodyTooLarge: true,
};

export const RESEND_EGRESS = {
  origin: "https://api.resend.com",
  methods: ["GET", "POST", "PATCH"],
  maxRequestBytes: 16_384,
  maxResponseBytes: 65_536,
  socketTimeoutMs: 5_000,
  totalTimeoutMs: 5_000,
} as const;

function createResendSender(
  apiKey: string,
  fetchResend: ResendFetch,
): WaitlistService["send"] {
  return async ({ method, path, body, idempotencyKey }) => {
    const headers = new Headers({
      authorization: `Bearer ${apiKey}`,
      "user-agent": RESEND_USER_AGENT,
    });
    if (idempotencyKey !== undefined)
      headers.set("idempotency-key", idempotencyKey);
    if (body !== undefined) headers.set("content-type", "application/json");
    const response = await fetchResend(`${RESEND_EGRESS.origin}${path}`, {
      method,
      headers,
      body: body === undefined ? null : JSON.stringify(body),
    });
    const answer: unknown = await response.json().catch(() => null);
    return { status: response.status, body: answer };
  };
}

export function createWaitlistServiceFromEnv(
  env: Env,
  fetchResend: ResendFetch = createEgressFetch([RESEND_EGRESS]),
): WaitlistService | undefined {
  const missing = REQUIRED_ENV.filter((name) => !env[name]?.trim());
  if (missing.length === REQUIRED_ENV.length) return undefined;
  const apiKey = env.NECH_RESEND_API_KEY?.trim();
  const from = env.NECH_WAITLIST_FROM?.trim();
  const segmentId = env.NECH_WAITLIST_SEGMENT_ID?.trim();
  const newsTopicId = env.NECH_WAITLIST_NEWS_TOPIC_ID?.trim();
  if (!apiKey || !from || !segmentId || !newsTopicId)
    throw new Error(`missing ${missing.join(", ")}`);
  return {
    from,
    destination: { segmentId, newsTopicId },
    send: createResendSender(apiKey, fetchResend),
  };
}

export function parseWebsiteOrigin(env: Env): string {
  const parsed = parseCanonicalPublicOrigin(
    env.NECH_WEBSITE_ORIGIN?.trim() || NECH_WEBSITE_URL,
    "NECH_WEBSITE_ORIGIN",
    env.NODE_ENV === "production",
  );
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
}

async function askResend(
  { service }: AdmittedRequest,
  call: ResendCall,
): Promise<ResendExchange> {
  try {
    const answer = await service.send(call);
    const isUnreadableSuccess =
      answer.status >= 200 && answer.status < 300 && !isRecord(answer.body);
    return {
      answer,
      isAnswerLost: isUnreadableSuccess || answer.status >= 500,
    };
  } catch (error) {
    const tag = error instanceof EgressFetchError ? error.failure._tag : null;
    return {
      answer: { status: 0, body: { name: tag ?? "no_answer" } },
      isAnswerLost: tag === null || LOSES_ANSWER[tag],
    };
  }
}

function logRefusal(
  { logger }: AdmittedRequest,
  { status, body }: ResendAnswer,
): void {
  const name = isRecord(body) ? body.name : undefined;
  const error =
    typeof name === "string" && RESEND_ERROR_NAME.test(name)
      ? name
      : "unreadable";
  logger?.warn("Waiting list vendor call refused", { status, error });
}

async function writeToResend(
  request: AdmittedRequest,
  call: ResendCall,
): Promise<ResendWriteResult> {
  const { answer, isAnswerLost } = await askResend(request, call);
  const outcome = readResendWrite(answer.status, answer.body);
  if (outcome !== "refused") return outcome;
  logRefusal(request, answer);
  return isAnswerLost ? "unknown" : "refused";
}

function isWritten(result: ResendWriteResult): boolean {
  return result === "accepted" || result === "duplicate";
}

async function readWaitlistContact(
  request: AdmittedRequest,
  email: string,
): Promise<WaitlistContact | "absent" | "unreadable"> {
  const { answer } = await askResend(request, buildContactLookup(email));
  const contact = parseContactLookup(answer.status, answer.body);
  if (contact === "unreadable") logRefusal(request, answer);
  return contact;
}

async function readNewsChoice(
  request: AdmittedRequest,
  email: string,
): Promise<NewsChoice | "unreadable"> {
  const { answer } = await askResend(request, buildNewsLookup(email));
  const { newsTopicId } = request.service.destination;
  const choice = parseNewsChoice(answer.status, answer.body, newsTopicId);
  if (choice === "unreadable") logRefusal(request, answer);
  return choice;
}

async function applyWaitlistCalls(
  request: AdmittedRequest,
  calls: readonly ResendCall[],
): Promise<"applied" | "unavailable"> {
  for (const call of calls)
    if (!isWritten(await writeToResend(request, call))) return "unavailable";
  return "applied";
}

function sendConfirmation(
  request: AdmittedRequest,
  claim: WaitlistClaim,
): Promise<ResendWriteResult> {
  const { service, cipher, websiteOrigin } = request;
  const token = sealWaitlistToken(cipher, claim);
  const email = buildConfirmationEmail({
    from: service.from,
    confirmUrl: `${websiteOrigin}${CONFIRM_PAGE_PATH}?token=${token}`,
    claim,
  });
  return writeToResend(request, email);
}

async function requestConfirmation(
  request: AdmittedRequest,
  claim: WaitlistClaim,
): Promise<WaitlistSignupReply> {
  const charge = await request.dailyEmails.reserve("all", request.nowMs);
  if (charge.retryAfterSeconds > 0) {
    request.logger?.warn("Waiting list daily email budget is full");
    return { status: "unavailable" };
  }
  const result = await sendConfirmation(request, claim);
  if (result === "duplicate" || result === "refused") await charge.release();
  return { status: isWritten(result) ? "check_email" : "unavailable" };
}

type WaitlistStanding = "new" | "on_the_list" | "left" | "unreadable";

async function readStanding(
  request: AdmittedRequest,
  email: string,
  contact: WaitlistContact | "absent",
): Promise<WaitlistStanding> {
  if (contact === "absent") return "new";
  if (contact.isUnsubscribed) return "left";
  if (contact.appliedClaimMs === null) return "new";
  const choice = await readNewsChoice(request, email);
  switch (choice) {
    case "opt_in":
      return "on_the_list";
    case "opt_out":
      return "left";
    case "unreadable":
      return choice;
    default:
      return choice satisfies never;
  }
}

async function addToWaitlist(
  request: AdmittedRequest,
  claim: WaitlistClaim,
  contact: WaitlistContact | "absent",
): Promise<WaitlistSignupReply> {
  const { contactWrites, joinedEvent } = planWaitlistJoin({
    contact,
    claim,
    destination: request.service.destination,
  });
  if ((await applyWaitlistCalls(request, contactWrites)) === "unavailable")
    return { status: "unavailable" };
  await applyWaitlistCalls(request, [joinedEvent]);
  return { status: "joined" };
}

async function joinWaitlist(
  request: AdmittedRequest,
  claim: WaitlistClaim,
): Promise<WaitlistSignupReply> {
  if ((await request.dailyJoins("all", request.nowMs)) > 0) {
    request.logger?.warn("Waiting list daily join budget is full");
    return { status: "unavailable" };
  }
  const contact = await readWaitlistContact(request, claim.email);
  const standing =
    contact === "unreadable"
      ? contact
      : await readStanding(request, claim.email, contact);
  if (contact !== "unreadable" && standing === "new")
    return addToWaitlist(request, claim, contact);
  if (standing === "unreadable") return { status: "unavailable" };
  if (standing === "left") await sendConfirmation(request, claim);
  return { status: "joined" };
}

async function confirmWaitlistClaim(
  request: AdmittedRequest,
  claim: WaitlistClaim,
): Promise<WaitlistConfirmReply> {
  const contact = await readWaitlistContact(request, claim.email);
  if (contact === "unreadable") return { status: "unavailable" };
  if (contact !== "absent" && isClaimApplied(contact, claim)) {
    const choice = contact.isUnsubscribed
      ? "opt_out"
      : await readNewsChoice(request, claim.email);
    if (choice === "unreadable") return { status: "unavailable" };
    if (choice === "opt_out") return { status: "link_expired" };
  }
  const calls = planWaitlistConfirm({
    contact,
    claim,
    destination: request.service.destination,
    confirmedAtMs: request.nowMs,
  });
  return (await applyWaitlistCalls(request, calls)) === "applied"
    ? { status: "confirmed", agents: claim.agents }
    : { status: "unavailable" };
}

async function answerSignup(
  request: AdmittedRequest,
): Promise<WaitlistSignupReply> {
  const intake = parseWaitlistIntake(request.body);
  switch (intake.kind) {
    case "invalid_email":
      return { status: "invalid_email" };
    case "trapped":
      return {
        status:
          intake.formVersion === WAITLIST_EMAIL_FIRST_VERSION
            ? "check_email"
            : "joined",
      };
    case "signup": {
      const claim = { ...intake.signup, submittedAtMs: request.nowMs };
      return claim.formVersion === WAITLIST_EMAIL_FIRST_VERSION
        ? requestConfirmation(request, claim)
        : joinWaitlist(request, claim);
    }
    default:
      return intake satisfies never;
  }
}

async function answerConfirm(
  request: AdmittedRequest,
): Promise<WaitlistConfirmReply> {
  const token = parseWaitlistConfirmToken(request.body);
  if (token === null) return { status: "invalid_request" };
  const claim = openWaitlistToken(request.cipher, token, request.nowMs);
  return claim === null
    ? { status: "link_expired" }
    : confirmWaitlistClaim(request, claim);
}

async function readJsonBody(request: Request): Promise<unknown> {
  const read = await readBoundedRequestBody(request, WAITLIST_LIMITS.bodyBytes);
  if (!read.ok) return undefined;
  try {
    return JSON.parse(new TextDecoder().decode(read.bytes));
  } catch {
    return undefined;
  }
}

function isWebsiteRequest(c: Context, websiteOrigin: string): boolean {
  return c.req.header("origin") === websiteOrigin;
}

function refuseOrigin(c: Context): Response {
  return c.json(
    { error: { code: "FORBIDDEN", message: "origin not allowed" } },
    403,
  );
}

function sendReply(c: Context, reply: WaitlistReply): Response {
  return c.json(reply, WAITLIST_HTTP_STATUS[reply.status]);
}

export function mountWaitlistOriginHeaders(
  app: Hono,
  websiteOrigin: string = NECH_WEBSITE_URL,
): void {
  for (const path of [WAITLIST_SIGNUP_PATH, WAITLIST_CONFIRM_PATH])
    app.use(path, async (c, next) => {
      c.header("Cache-Control", "no-store");
      c.header("Vary", "Origin");
      if (isWebsiteRequest(c, websiteOrigin))
        c.header("Access-Control-Allow-Origin", websiteOrigin);
      await next();
    });
}

export function mountWaitlistRoutes(app: Hono, deps: WaitlistRouteDeps): void {
  const websiteOrigin = deps.websiteOrigin ?? NECH_WEBSITE_URL;
  const dailyEmails = routeLimit(deps.sharedLimiter, "waitlist-email", {
    maxRequests: WAITLIST_LIMITS.emailsPerDay,
    windowMs: DAY_MS,
  });

  const dailyJoins = routeLimit(deps.sharedLimiter, "waitlist-join", {
    maxRequests: WAITLIST_LIMITS.joinsPerDay,
    windowMs: DAY_MS,
  });

  function mountRoute(
    path: string,
    limitIp: ReturnType<typeof routeLimit>,
    answer: (request: AdmittedRequest) => Promise<WaitlistReply>,
  ): void {
    app.options(path, (c) => {
      if (!isWebsiteRequest(c, websiteOrigin)) return refuseOrigin(c);
      c.header("Access-Control-Allow-Methods", "POST");
      c.header("Access-Control-Allow-Headers", "Content-Type");
      return c.body(null, 204);
    });
    app.post(path, async (c) => {
      if (!isWebsiteRequest(c, websiteOrigin)) return refuseOrigin(c);
      const { waitlist: service, secretCipher: cipher, logger } = deps;
      if (!service || !cipher) return sendReply(c, { status: "not_open" });
      const nowMs = deps.now?.().getTime() ?? Date.now();
      const clientIp = resolveClientIp(c, deps.trustProxy ?? false);
      const retryAfterSeconds = await limitIp(clientIp, nowMs);
      if (retryAfterSeconds > 0) {
        c.header("Retry-After", String(retryAfterSeconds));
        return sendReply(c, { status: "rate_limited" });
      }
      const body = await readJsonBody(c.req.raw);
      return sendReply(
        c,
        await answer({
          service,
          cipher,
          websiteOrigin,
          dailyEmails,
          dailyJoins,
          logger,
          nowMs,
          body,
        }),
      );
    });
  }

  mountRoute(
    WAITLIST_SIGNUP_PATH,
    routeLimit(deps.sharedLimiter, "waitlist-signup", {
      maxRequests: WAITLIST_LIMITS.signupsPerHour,
      windowMs: HOUR_MS,
    }),
    answerSignup,
  );
  mountRoute(
    WAITLIST_CONFIRM_PATH,
    routeLimit(deps.sharedLimiter, "waitlist-confirm", {
      maxRequests: WAITLIST_LIMITS.confirmsPerHour,
      windowMs: HOUR_MS,
    }),
    answerConfirm,
  );
}
