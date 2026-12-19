import type {
  IssueStreamTicketInputDto,
  IssueStreamTicketResponseDto,
} from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";
import { issueRealtimeTicket, type ApiCallResult } from "./api-client";
import {
  buildRealtimeStreamUrl,
  resolvePublicApiUrl,
  type PublicApiUrlResult,
} from "./env";
import { NO_STORE_HEADERS } from "./origin";
import {
  jsonError,
  requireSameOrigin,
  resolveWorkspaceRouteContext,
} from "./route-helpers";
import { isRecord } from "./shared";

const TICKET_RATE_LIMIT_MAX = 30;
const TICKET_RATE_LIMIT_WINDOW_MS = 60_000;
const TICKET_RATE_LIMIT_MAX_KEYS = 10_000;
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTRA_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
};

export interface TicketRateLimiter {
  readonly check: (
    key: string,
    nowMs: number,
  ) =>
    | { readonly allowed: true }
    | { readonly allowed: false; readonly retryAfterSeconds: number };
}

export function createTicketRateLimiter(
  maxRequests: number = TICKET_RATE_LIMIT_MAX,
  windowMs: number = TICKET_RATE_LIMIT_WINDOW_MS,
  maxKeys: number = TICKET_RATE_LIMIT_MAX_KEYS,
): TicketRateLimiter {
  const hitsByKey = new Map<string, number[]>();

  const pruneExpired = (cutoff: number): void => {
    for (const [k, timestamps] of hitsByKey) {
      const last = timestamps[timestamps.length - 1];
      if (last === undefined || last <= cutoff) {
        hitsByKey.delete(k);
      }
    }
  };

  return {
    check(key: string, nowMs: number) {
      const cutoff = nowMs - windowMs;
      const existing = hitsByKey.get(key) ?? [];
      const recent = existing.filter((ts) => ts > cutoff);
      if (recent.length >= maxRequests) {
        hitsByKey.delete(key);
        hitsByKey.set(key, recent);
        const oldest = recent[0] ?? nowMs;
        const retryAfterSeconds = Math.max(
          1,
          Math.ceil((oldest + windowMs - nowMs) / 1000),
        );
        return { allowed: false, retryAfterSeconds };
      }
      if (!hitsByKey.has(key) && hitsByKey.size >= maxKeys) {
        pruneExpired(cutoff);
        while (hitsByKey.size >= maxKeys) {
          const oldestKey = hitsByKey.keys().next().value;
          if (oldestKey === undefined) break;
          hitsByKey.delete(oldestKey);
        }
      }
      recent.push(nowMs);
      hitsByKey.delete(key);
      hitsByKey.set(key, recent);
      return { allowed: true };
    },
  };
}

const defaultTicketLimiter = createTicketRateLimiter();

export interface RealtimeTicketRouteDeps {
  readonly resolveContext?: typeof resolveWorkspaceRouteContext;
  readonly issueTicket?: (
    accessToken: string,
    workspaceId: string,
    input: IssueStreamTicketInputDto,
    options?: { readonly signal?: AbortSignal | undefined },
  ) => Promise<ApiCallResult<IssueStreamTicketResponseDto>>;
  readonly resolvePublicUrl?: () => PublicApiUrlResult;
  readonly rateLimiter?: TicketRateLimiter;
  readonly now?: () => number;
}

function parseTicketBody(
  rawText: string,
):
  | { readonly ok: true; readonly input: IssueStreamTicketInputDto }
  | { readonly ok: false; readonly message: string } {
  if (rawText.trim() === "") {
    return { ok: true, input: {} };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, message: "malformed JSON body" };
  }
  if (!isRecord(parsed)) {
    return { ok: false, message: "request body must be a JSON object" };
  }
  for (const key of Object.keys(parsed)) {
    if (key !== "conversationId" && key !== "includeOversight") {
      return { ok: false, message: "unsupported field in ticket request" };
    }
  }
  let includeOversight: boolean | undefined;
  if (parsed.includeOversight !== undefined) {
    if (typeof parsed.includeOversight !== "boolean") {
      return { ok: false, message: "includeOversight must be a boolean" };
    }
    includeOversight = parsed.includeOversight;
  }
  let conversationId: string | undefined;
  if (parsed.conversationId !== undefined) {
    if (
      typeof parsed.conversationId !== "string" ||
      !UUID_PATTERN.test(parsed.conversationId.trim())
    ) {
      return { ok: false, message: "conversationId must be a valid UUID" };
    }
    conversationId = parsed.conversationId.trim().toLowerCase();
  }
  if (includeOversight === true && conversationId !== undefined) {
    return {
      ok: false,
      message: "includeOversight cannot be combined with conversationId",
    };
  }
  return {
    ok: true,
    input: {
      ...(conversationId !== undefined ? { conversationId } : {}),
      ...(includeOversight !== undefined ? { includeOversight } : {}),
    },
  };
}

export async function handleRealtimeTicketPost(
  request: NextRequest,
  workspaceSlug: string,
  deps: RealtimeTicketRouteDeps = {},
): Promise<NextResponse> {
  const denied = requireSameOrigin(request, EXTRA_SECURITY_HEADERS);
  if (denied !== null) return denied;

  if (request.nextUrl.searchParams.size > 0) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "query parameters are not accepted on realtime ticket requests",
      EXTRA_SECURITY_HEADERS,
    );
  }

  let rawText: string;
  try {
    rawText = await request.text();
  } catch {
    return jsonError(
      400,
      "INVALID_INPUT",
      "unable to read request body",
      EXTRA_SECURITY_HEADERS,
    );
  }
  const parsedBody = parseTicketBody(rawText);
  if (!parsedBody.ok) {
    return jsonError(
      400,
      "INVALID_INPUT",
      parsedBody.message,
      EXTRA_SECURITY_HEADERS,
    );
  }

  const publicUrl = (deps.resolvePublicUrl ?? (() => resolvePublicApiUrl()))();
  if (!publicUrl.ok) {
    return jsonError(
      503,
      "STORAGE_UNAVAILABLE",
      "realtime endpoint is not configured",
      EXTRA_SECURITY_HEADERS,
    );
  }

  const resolveCtx = deps.resolveContext ?? resolveWorkspaceRouteContext;
  const ctx = await resolveCtx(workspaceSlug, request.signal);
  if (!ctx.ok) {
    ctx.response.headers.set("Referrer-Policy", "no-referrer");
    return ctx.response;
  }

  const limiter = deps.rateLimiter ?? defaultTicketLimiter;
  const nowMs = (deps.now ?? Date.now)();
  const rateCheck = limiter.check(
    `${ctx.workspaceId}:${ctx.participantId}`,
    nowMs,
  );
  if (!rateCheck.allowed) {
    return jsonError(429, "RATE_LIMITED", "too many realtime ticket requests", {
      ...EXTRA_SECURITY_HEADERS,
      "Retry-After": String(rateCheck.retryAfterSeconds),
    });
  }

  const issueFn = deps.issueTicket ?? issueRealtimeTicket;
  const issued = await issueFn(
    ctx.accessToken,
    ctx.workspaceId,
    parsedBody.input,
    { signal: request.signal },
  );
  if (!issued.ok) {
    return jsonError(
      issued.status,
      issued.code,
      issued.message,
      EXTRA_SECURITY_HEADERS,
    );
  }

  const streamUrl = buildRealtimeStreamUrl(
    publicUrl.origin,
    issued.data.conversationId,
  );

  return NextResponse.json(
    {
      ticket: issued.data.ticket,
      streamUrl,
      workspaceId: ctx.workspaceId,
      expiresAt: issued.data.expiresAt,
      streamExpiresAt: issued.data.streamExpiresAt,
      conversationId: issued.data.conversationId,
      includeOversight: issued.data.includeOversight,
    },
    {
      status: 201,
      headers: { ...NO_STORE_HEADERS, ...EXTRA_SECURITY_HEADERS },
    },
  );
}
