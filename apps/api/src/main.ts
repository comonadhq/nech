import { mountComplianceDownload } from "./compliance";
import {
  parseBillingConfig,
  mountStripeWebhook,
  billingOptions,
  type BillingProviderConfig,
} from "./billing";
import { mountA2aRoutes } from "./a2a";
import { mountAdapterRoutes, type AdapterRouteDeps } from "./adapters";
import { createPgAdapterLookupStore } from "@nech/db";
import {
  createSecretCipher,
  parseSecretKeyRing,
  type CredentialLookupStore,
  type HumanJwtVerifier,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createPgWebhookBindingLookupStore,
  createRlsDb,
  validateRealtimeDirectUrl,
} from "@nech/db";
import { parseCanonicalPublicOrigin } from "@nech/domain";
import {
  createInMemoryReplayStore,
  type WebhookReplayStore,
} from "@nech/protocols";
import {
  validateResidency,
  createProcessRuntime,
  createRlsProcessLayer,
  createSupabaseArtefactObjectStore,
  humanWorkspacesContract,
  isRecord,
  redactSecrets,
  resolveEgressPolicyFromEnv,
  resolveSupabaseStorageConfigFromEnv,
  type ArtefactObjectStoreClient,
  type ArtefactScanNotifier,
  type DeliveryNotifier,
  type HandoffExportNotifier,
  type JsonSchemaObject,
  type NechProcessRuntime,
} from "@nech/runtime";
import {
  configure as configureTriggerSdk,
  tasks as triggerTasks,
} from "@trigger.dev/sdk";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { Hono } from "hono";
import { mountArtefactRoutes, readBoundedRequestBody } from "./artefacts";
import { mountConnectRoutes, type ConnectRateLimit } from "./connect";
import {
  authenticateHttpRequest,
  authenticateHumanBootstrapRequest,
  authenticateMcpHttpRequest,
  createJoseJwtVerifier,
  discoverHumanWorkspacesRequest,
  parseBearerHeader,
} from "./auth";
import {
  extractApiErrorSpec,
  mapAuthFailureToApiError,
  type ApiErrorSpec,
  mapDomainFailureToApiError,
  toApiErrorDto,
} from "./errors";
import {
  applyMcpCorsHeaders,
  handleStatelessMcpRequest,
  initializesSession,
  MCP_METHODS,
  prepareMcpRequest,
  runRequestTransport,
} from "./mcp";
import {
  createMcpSessionManager,
  sessionNotFound,
  type McpSessionManager,
} from "./mcp-sessions";
import {
  DEFAULT_WEB_ORIGIN,
  mountOAuthRoutes,
  parseApiOriginConfig,
  resolvePublicConnectOrigin,
  type OAuthRegisterRateLimitConfig,
} from "./oauth";
import { buildOpenApiDocument, withPathParameters } from "./openapi";
import {
  createRealtimeBroker,
  DEFAULT_REALTIME_ALLOWED_ORIGINS,
  handleRealtimeOptionsRequest,
  parseRealtimeAllowedOrigins,
  type RealtimeBroker,
} from "./realtime";
import {
  createAppRouter,
  jsonApiError,
  listProjectedDoors,
  usesQueryInput,
  type ApiContext,
  type AppRouter,
} from "./router";
import {
  createDbWebhookBindingRegistry,
  EMPTY_WEBHOOK_REGISTRY,
  handleProviderWebhook,
  type WebhookBindingRegistry,
} from "./webhooks";

export const DEFAULT_API_PORT = 3701;
const DEFAULT_WORKSPACE_CREATE_RATE_LIMIT = {
  maxRequests: 20,
  windowMs: 60_000,
} as const;

export function parseApiPort(rawPort: string | undefined): number {
  if (rawPort === undefined || rawPort.trim() === "") {
    return DEFAULT_API_PORT;
  }
  if (!/^\d+$/.test(rawPort.trim())) {
    throw new Error(`invalid PORT value "${rawPort}"`);
  }
  const parsed = Number.parseInt(rawPort.trim(), 10);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`PORT must be between 1 and 65535, received ${rawPort}`);
  }
  return parsed;
}

export interface WorkspaceCreateRateLimitConfig {
  readonly maxRequests: number;
  readonly windowMs: number;
}

export interface ApiAppDeps extends AdapterRouteDeps {
  readonly billingProvider?: BillingProviderConfig;
  readonly runtime: NechProcessRuntime;
  readonly lookupStore: CredentialLookupStore;
  readonly jwtVerifier: HumanJwtVerifier;
  readonly router?: AppRouter;
  readonly now?: () => Date;
  readonly webhookRegistry?: WebhookBindingRegistry;
  readonly webhookReplayStore?: WebhookReplayStore;
  readonly workspaceCreateRateLimit?: WorkspaceCreateRateLimitConfig;
  readonly maxOwnedWorkspaces?: number;
  readonly mcpSessions?: McpSessionManager;
  readonly realtimeBroker?: RealtimeBroker;
  readonly realtimeAllowedOrigins?: readonly string[];
  readonly publicApiOrigin?: string | undefined;
  readonly connectManifestRateLimit?: ConnectRateLimit | undefined;
  readonly connectRedeemRateLimit?: ConnectRateLimit | undefined;
  readonly webOrigin?: string | undefined;
  readonly trustProxy?: boolean | undefined;
  readonly oauthRegisterRateLimit?: OAuthRegisterRateLimitConfig | undefined;
}

async function resolveApiContext(
  request: Request,
  deps: ApiAppDeps,
  canonicalMcpResource: string,
  authenticate: typeof authenticateMcpHttpRequest = authenticateHttpRequest,
): Promise<ApiContext> {
  const auth = await authenticate(
    request.headers,
    {
      lookupStore: deps.lookupStore,
      jwtVerifier: deps.jwtVerifier,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    },
    canonicalMcpResource,
  );
  const context = {
    runtime: deps.runtime,
    signal: request.signal,
    canonicalMcpResource,
  };
  if (!auth.ok) {
    return {
      ...context,
      auth: {
        authenticated: false,
        error: mapAuthFailureToApiError(auth.error),
      },
    };
  }
  const principal = auth.value;
  const authenticated = {
    ...context,
    auth: { authenticated: true, principal },
  } as const;
  if (principal.kind !== "external-contact") return authenticated;
  let prepaid = true;
  let previous: Promise<ApiErrorSpec | undefined> = Promise.resolve(undefined);
  return {
    ...authenticated,
    chargeRequest() {
      if (prepaid) {
        prepaid = false;
        return Promise.resolve(undefined);
      }
      previous = previous
        .then(async () => {
          const charge = await deps.lookupStore.consumeContactBudget(
            principal.workspaceId,
            principal.contactId,
            "request",
            deps.now?.() ?? new Date(),
          );
          if (!charge.ok) return mapAuthFailureToApiError(charge.error);
          if (charge.value._tag === "Denied")
            return mapAuthFailureToApiError({
              _tag: "RateLimited",
              retryAfterMs: charge.value.retryAfterMs,
            });
          return undefined;
        })
        .catch(() =>
          mapAuthFailureToApiError({
            _tag: "AuthUnavailable",
            reason: "contact budget unavailable",
          }),
        );
      return previous;
    },
  };
}

export function parseQueryInput(
  rawQueries: Readonly<Record<string, readonly string[]>>,
  inputJsonSchema: JsonSchemaObject,
):
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly message: string } {
  const properties = isRecord(inputJsonSchema.properties)
    ? inputJsonSchema.properties
    : {};
  const result: Record<string, unknown> = {};
  for (const [key, values] of Object.entries(rawQueries)) {
    const propSchema = Object.hasOwn(properties, key)
      ? properties[key]
      : undefined;
    if (isRecord(propSchema) && propSchema.type === "array") {
      if (values.length > 64) {
        return { ok: false, message: "too many query parameter values" };
      }
      const items = values.flatMap((entry) => entry.split(","));
      Object.defineProperty(result, key, {
        value: items,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      continue;
    }
    if (values.length > 1) {
      return { ok: false, message: "duplicate query parameter" };
    }
    const rawValue = values[0];
    if (rawValue === undefined) continue;
    let parsedValue: unknown = rawValue;
    if (
      isRecord(propSchema) &&
      propSchema.type === "integer" &&
      /^-?\d+$/.test(rawValue)
    ) {
      const parsed = Number.parseInt(rawValue, 10);
      if (Number.isSafeInteger(parsed)) {
        parsedValue = parsed;
      }
    } else if (isRecord(propSchema) && propSchema.type === "boolean") {
      if (rawValue === "true") {
        parsedValue = true;
      } else if (rawValue === "false") {
        parsedValue = false;
      }
    }
    Object.defineProperty(result, key, {
      value: parsedValue,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return { ok: true, value: result };
}

function createSlidingWindowLimiter(config: WorkspaceCreateRateLimitConfig): {
  readonly check: (key: string, nowMs: number) => boolean;
} {
  const hitsByKey = new Map<string, number[]>();
  return {
    check(key: string, nowMs: number): boolean {
      const cutoff = nowMs - config.windowMs;
      const existing = hitsByKey.get(key) ?? [];
      const recent = existing.filter((ts) => ts > cutoff);
      if (recent.length >= config.maxRequests) {
        hitsByKey.set(key, recent);
        return false;
      }
      recent.push(nowMs);
      hitsByKey.set(key, recent);
      return true;
    },
  };
}

export function createApiApp(deps: ApiAppDeps): Hono {
  const router = deps.router ?? createAppRouter();
  const doors = listProjectedDoors(router);
  const secretProcedurePaths = new Set(
    doors
      .filter(
        (door) =>
          "secretResponse" in door.meta && door.meta.secretResponse === true,
      )
      .map((door) => door.procedurePath),
  );
  const openApiDoc = withPathParameters(buildOpenApiDocument(doors), doors);
  const workspaceLimiter = createSlidingWindowLimiter(
    deps.workspaceCreateRateLimit ?? DEFAULT_WORKSPACE_CREATE_RATE_LIMIT,
  );
  let publicApiOrigin = `http://127.0.0.1:${DEFAULT_API_PORT}`;
  if (deps.publicApiOrigin !== undefined) {
    const parsed = parseCanonicalPublicOrigin(
      deps.publicApiOrigin,
      "publicApiOrigin",
      false,
    );
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    publicApiOrigin = parsed.value;
  }
  let webOrigin = DEFAULT_WEB_ORIGIN;
  if (deps.webOrigin !== undefined) {
    const parsed = parseCanonicalPublicOrigin(
      deps.webOrigin,
      "webOrigin",
      false,
    );
    if (!parsed.ok) {
      throw new Error(parsed.error);
    }
    webOrigin = parsed.value;
  }
  const canonicalMcpResource = `${publicApiOrigin}/mcp`;
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/openapi.json", (c) => c.json(openApiDoc));

  mountOAuthRoutes(app, {
    runtime: deps.runtime,
    publicApiOrigin,
    webOrigin,
    canonicalMcpResource,
    trustProxy: deps.trustProxy ?? false,
    now: deps.now,
    registerRateLimit: deps.oauthRegisterRateLimit,
  });

  mountA2aRoutes(app, { ...deps, publicApiOrigin });
  mountAdapterRoutes(app, deps);
  mountConnectRoutes(app, { ...deps, publicApiOrigin });
  mountArtefactRoutes(app, deps);
  mountComplianceDownload(app, deps);

  app.get("/v1/me/workspaces", async (c) => {
    c.header("Cache-Control", "no-store");
    const listed = await discoverHumanWorkspacesRequest(c.req.raw.headers, {
      lookupStore: deps.lookupStore,
      jwtVerifier: deps.jwtVerifier,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });
    if (!listed.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(listed.error));
    }

    const checked = await humanWorkspacesContract.outputStandardSchema[
      "~standard"
    ].validate({ workspaces: listed.value });
    if (checked.issues !== undefined) {
      return c.json(
        {
          error: {
            code: "INTERNAL_ERROR",
            message: "failed to encode response",
          },
        },
        500,
      );
    }
    return c.json(checked.value, 200);
  });

  app.post("/v1/me/workspaces", async (c) => {
    c.header("Cache-Control", "no-store");
    const auth = await authenticateHumanBootstrapRequest(c.req.raw.headers, {
      lookupStore: deps.lookupStore,
      jwtVerifier: deps.jwtVerifier,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }

    const nowMs = (deps.now ?? (() => new Date()))().getTime();
    if (!workspaceLimiter.check(auth.value.userId, nowMs)) {
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "too many workspace creation requests",
          },
        },
        429,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "malformed JSON request body",
          },
        },
        400,
      );
    }

    const created = await deps.runtime.runCreateWorkspace(
      auth.value.userId,
      rawBody,
      {
        signal: c.req.raw.signal,
        ...(deps.maxOwnedWorkspaces !== undefined
          ? { maxOwned: deps.maxOwnedWorkspaces }
          : {}),
      },
    );
    if (!created.ok) {
      return jsonApiError(c, mapDomainFailureToApiError(created.error));
    }
    return c.json(created.value, created.value.replayed ? 200 : 201);
  });

  app.post("/v1/invites/preview", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    const auth = await authenticateHumanBootstrapRequest(c.req.raw.headers, {
      lookupStore: deps.lookupStore,
      jwtVerifier: deps.jwtVerifier,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "malformed JSON request body",
          },
        },
        400,
      );
    }

    const previewed = await deps.runtime.runPreviewWorkspaceInvite(rawBody, {
      signal: c.req.raw.signal,
    });
    if (!previewed.ok) {
      return jsonApiError(c, mapDomainFailureToApiError(previewed.error));
    }
    return c.json(previewed.value, 200);
  });

  app.post("/v1/invites/redeem", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    const auth = await authenticateHumanBootstrapRequest(c.req.raw.headers, {
      lookupStore: deps.lookupStore,
      jwtVerifier: deps.jwtVerifier,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }

    let rawBody: unknown;
    try {
      rawBody = await c.req.json();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "malformed JSON request body",
          },
        },
        400,
      );
    }

    const redeemed = await deps.runtime.runRedeemWorkspaceInvite(
      auth.value.userId,
      rawBody,
      { signal: c.req.raw.signal },
    );
    if (!redeemed.ok) {
      return jsonApiError(c, mapDomainFailureToApiError(redeemed.error));
    }
    return c.json(redeemed.value, 200);
  });

  app.post("/v1/realtime/tickets", async (c) => {
    c.header("Cache-Control", "no-store");
    c.header("Referrer-Policy", "no-referrer");
    const auth = await authenticateHttpRequest(c.req.raw.headers, {
      lookupStore: deps.lookupStore,
      jwtVerifier: deps.jwtVerifier,
      ...(deps.now !== undefined ? { now: deps.now } : {}),
    });
    if (!auth.ok) {
      return jsonApiError(c, mapAuthFailureToApiError(auth.error));
    }
    if (auth.value.kind !== "human") {
      return c.json(
        {
          error: {
            code: "FORBIDDEN",
            message: "stream tickets are issued only for human participants",
          },
        },
        403,
      );
    }

    const requestUrl = new URL(c.req.url);
    if (requestUrl.searchParams.size > 0) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message:
              "query parameters are not accepted on POST /v1/realtime/tickets",
          },
        },
        400,
      );
    }

    let bodyText: string;
    try {
      bodyText = await c.req.text();
    } catch {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: "unable to read request body",
          },
        },
        400,
      );
    }
    let rawBody: unknown;
    if (bodyText.trim() === "") {
      rawBody = {};
    } else {
      try {
        rawBody = JSON.parse(bodyText);
      } catch {
        return c.json(
          {
            error: {
              code: "INVALID_INPUT",
              message: "malformed JSON request body",
            },
          },
          400,
        );
      }
    }

    const issued = await deps.runtime.runIssueStreamTicket(
      auth.value,
      rawBody,
      { signal: c.req.raw.signal },
    );
    if (!issued.ok) {
      return jsonApiError(c, mapDomainFailureToApiError(issued.error));
    }
    return c.json(issued.value, 201);
  });

  const fallbackAllowedOrigins = new Set(
    deps.realtimeAllowedOrigins ?? DEFAULT_REALTIME_ALLOWED_ORIGINS,
  );
  app.options("/v1/realtime/events", (c) => {
    if (deps.realtimeBroker !== undefined) {
      return deps.realtimeBroker.handleOptions(c.req.raw);
    }
    return handleRealtimeOptionsRequest(c.req.raw, fallbackAllowedOrigins);
  });

  app.get("/v1/realtime/events", async (c) => {
    if (deps.realtimeBroker !== undefined) {
      return deps.realtimeBroker.handleStreamRequest(c.req.raw);
    }
    const origin = c.req.raw.headers.get("origin");
    const headers = new Headers({
      Vary: "Origin",
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Retry-After": "2",
    });
    if (origin !== null && !fallbackAllowedOrigins.has(origin)) {
      headers.delete("Retry-After");
      return new Response(
        JSON.stringify({
          error: { code: "FORBIDDEN", message: "origin not allowed" },
        }),
        { status: 403, headers },
      );
    }
    if (origin !== null && fallbackAllowedOrigins.has(origin)) {
      headers.set("Access-Control-Allow-Origin", origin);
    }
    if (c.req.method !== "GET") {
      headers.delete("Retry-After");
      headers.set("Allow", "GET, OPTIONS");
      if (c.req.method === "HEAD") {
        headers.delete("Content-Type");
        return new Response(null, { status: 405, headers });
      }
      return new Response(
        JSON.stringify({
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "realtime stream accepts GET only",
          },
        }),
        { status: 405, headers },
      );
    }
    return new Response(
      JSON.stringify({
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: "realtime listener unavailable",
        },
      }),
      { status: 503, headers },
    );
  });

  app.all("/trpc/*", async (c) => {
    const decodePathSafe = (raw: string): string => {
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    };
    const trpcPath = decodePathSafe(new URL(c.req.url).pathname)
      .replace(/^\/trpc\/?/, "")
      .replace(/\/+$/, "")
      .split(",")
      .map((part) =>
        decodePathSafe(part)
          .trim()
          .replace(/^\/+|\/+$/g, ""),
      );
    const hasSecretProcedure = trpcPath.some((part) =>
      secretProcedurePaths.has(part),
    );
    const ctx = await resolveApiContext(c.req.raw, deps, canonicalMcpResource);
    if (!ctx.auth.authenticated) {
      c.header("Cache-Control", "no-store");
      if (hasSecretProcedure) {
        c.header("Referrer-Policy", "no-referrer");
      }
      if (ctx.auth.error.retryAfterSeconds !== undefined)
        c.header("Retry-After", String(ctx.auth.error.retryAfterSeconds));
      const dto = toApiErrorDto(ctx.auth.error);
      return c.json(
        {
          error: {
            message: dto.message,
            code: -32001,
            data: {
              code: ctx.auth.error.trpcCode,
              httpStatus: ctx.auth.error.httpStatus,
              apiError: dto,
            },
          },
        },
        ctx.auth.error.httpStatus,
      );
    }
    if (
      ctx.auth.principal.kind === "external-contact" &&
      (c.req.header("trpc-batch-mode") === "stream" ||
        c.req.header("trpc-accept") === "application/jsonl" ||
        c.req
          .header("accept")
          ?.split(",")
          .some((type) => type.trim() === "application/jsonl"))
    ) {
      c.header("Cache-Control", "no-store");
      if (hasSecretProcedure) c.header("Referrer-Policy", "no-referrer");
      return jsonApiError(c, {
        httpStatus: 400,
        trpcCode: "BAD_REQUEST",
        code: "INVALID_INPUT",
        message: "contact requests do not support streaming",
      });
    }
    const trpcRes = await fetchRequestHandler({
      endpoint: "/trpc",
      req: c.req.raw,
      router,
      createContext: () => ctx,
      responseMeta({ errors }) {
        const headers = new Headers();
        for (const error of errors) {
          const { retryAfterSeconds } = extractApiErrorSpec(error);
          if (retryAfterSeconds !== undefined) {
            headers.set("Retry-After", String(retryAfterSeconds));
            return { headers, status: 429 };
          }
        }
        return { headers };
      },
    });
    const headers = new Headers(trpcRes.headers);
    headers.set("Cache-Control", "no-store");
    if (hasSecretProcedure) {
      headers.set("Referrer-Policy", "no-referrer");
    }
    return new Response(trpcRes.body, {
      status: trpcRes.status,
      statusText: trpcRes.statusText,
      headers,
    });
  });

  for (const door of doors) {
    const route = door.meta.rest.path.replace(/\{(\w+)\}/g, ":$1");
    app.on(door.meta.rest.method, route, async (c) => {
      c.header("Cache-Control", "no-store");
      if ("secretResponse" in door.meta && door.meta.secretResponse === true) {
        c.header("Referrer-Policy", "no-referrer");
      }
      const ctx = await resolveApiContext(
        c.req.raw,
        deps,
        canonicalMcpResource,
      );
      if (!ctx.auth.authenticated) {
        return jsonApiError(c, ctx.auth.error);
      }

      let rawBody: unknown;
      if (usesQueryInput(door.meta.rest.method)) {
        if (door.meta.rest.method === "DELETE") {
          const body = await readBoundedRequestBody(c.req.raw, 0);
          if (!body.ok && body.kind !== "missing") {
            return c.json(
              {
                error: {
                  code: "INVALID_INPUT",
                  message:
                    "DELETE requests must pass parameters in the query string",
                },
              },
              400,
            );
          }
        }
        const parsedQuery = parseQueryInput(
          c.req.queries(),
          door.meta.contract.inputJsonSchema,
        );
        if (!parsedQuery.ok) {
          return c.json(
            {
              error: {
                code: "INVALID_INPUT",
                message: parsedQuery.message,
              },
            },
            400,
          );
        }
        rawBody = parsedQuery.value;
      } else {
        if (
          door.meta.access === "workspace-admin" &&
          new URL(c.req.url).searchParams.size > 0
        ) {
          return c.json(
            {
              error: {
                code: "INVALID_INPUT",
                message: `query parameters are not accepted on ${door.meta.rest.method} ${door.meta.rest.path}`,
              },
            },
            400,
          );
        }
        try {
          rawBody = await c.req.json();
        } catch {
          return c.json(
            {
              error: {
                code: "INVALID_INPUT",
                message: "malformed JSON request body",
              },
            },
            400,
          );
        }
      }

      try {
        if (route !== door.meta.rest.path && isRecord(rawBody)) {
          for (const [key, value] of Object.entries(c.req.param())) {
            if (key in rawBody && rawBody[key] !== value)
              return c.json(
                {
                  error: {
                    code: "INVALID_INPUT",
                    message: "path identifier mismatch",
                  },
                },
                400,
              );
            Object.assign(rawBody, { [key]: value });
          }
        }
        const result = await door.invoke(ctx, rawBody);
        return c.json(
          result,
          door.procedurePath === "exports.create" &&
            isRecord(result) &&
            result.replayed === true
            ? 200
            : door.meta.rest.status,
        );
      } catch (error) {
        return jsonApiError(c, extractApiErrorSpec(error));
      }
    });
  }

  app.use("/mcp", async (c, next) => {
    await next();
    applyMcpCorsHeaders(c.res.headers);
  });
  app.options("/mcp", () => new Response(null, { status: 204 }));
  app.on(["GET", "DELETE", "POST"], "/mcp", async (c) => {
    const request = c.req.raw;
    if (c.req.method === "HEAD")
      return new Response(null, {
        status: 405,
        headers: { allow: MCP_METHODS },
      });
    const id = request.headers.get("mcp-session-id");
    if (!id && c.req.method !== "POST")
      return Response.json(
        {
          error: {
            code: "METHOD_NOT_ALLOWED",
            message: "MCP GET and DELETE need an Mcp-Session-Id",
          },
        },
        { status: 405, headers: { allow: MCP_METHODS } },
      );
    const ctx = await resolveApiContext(
      request,
      deps,
      canonicalMcpResource,
      authenticateMcpHttpRequest,
    );
    const options = {
      publicApiOrigin,
      presentedBearer:
        parseBearerHeader(request.headers.get("authorization")) !== undefined,
    };
    const manager = deps.mcpSessions;
    if (!manager && c.req.method === "POST")
      return handleStatelessMcpRequest(request, ctx, doors, options);
    const lookup =
      id && manager && ctx.auth.authenticated
        ? manager.authorizeSessionRequest(id, ctx.auth)
        : undefined;
    if (lookup && !lookup.ok) return sessionNotFound();
    const input = await prepareMcpRequest(request, ctx, options);
    if (input instanceof Response) return input;
    if (!manager) return sessionNotFound();
    if (lookup) return manager.handleSessionRequest(lookup.session, input);
    return initializesSession(input.parsedBody)
      ? manager.openSession(input)
      : runRequestTransport(input, { doors });
  });

  const provider = deps.billingProvider;
  if (provider && provider.webhookSecrets.length > 0)
    mountStripeWebhook(app, {
      runtime: deps.runtime,
      webhookSecrets: provider.webhookSecrets,
      livemode: provider.kind === "stripe" && provider.livemode,
      prices: provider.kind === "stripe" ? provider.prices : null,
      now: deps.now ?? (() => new Date()),
      trustProxy: deps.trustProxy ?? false,
    });
  const webhookDeps = {
    runtime: deps.runtime,
    registry: deps.webhookRegistry ?? EMPTY_WEBHOOK_REGISTRY,
    replayStore: deps.webhookReplayStore ?? createInMemoryReplayStore(),
    ...(deps.now !== undefined ? { now: deps.now } : {}),
  };
  app.post("/webhooks/chatgpt/:connectionId", (c) =>
    handleProviderWebhook(
      c,
      "chatgpt",
      c.req.param("connectionId"),
      webhookDeps,
    ),
  );
  app.post("/webhooks/grok/:connectionId", (c) =>
    handleProviderWebhook(c, "grok", c.req.param("connectionId"), webhookDeps),
  );
  app.post("/webhooks/:connectionId", (c) =>
    handleProviderWebhook(
      c,
      undefined,
      c.req.param("connectionId"),
      webhookDeps,
    ),
  );

  return app;
}

export type ApiServerEnv = Readonly<Record<string, string | undefined>>;

export interface BunServerTimeoutTarget {
  timeout(request: Request, seconds: number): void;
  requestIP?(request: Request): { readonly address: string } | null;
}

export function createBunApiFetchHandler(app: Hono) {
  return (
    request: Request,
    server: BunServerTimeoutTarget,
  ): Response | Promise<Response> => {
    if (request.method === "GET") {
      try {
        const path = new URL(request.url).pathname;
        if (path === "/v1/realtime/events" || path === "/mcp") {
          server.timeout(request, 0);
        }
      } catch {
        void 0;
      }
    }
    const remoteAddress = server.requestIP?.(request)?.address;
    return remoteAddress !== undefined
      ? app.fetch(request, { remoteAddress })
      : app.fetch(request);
  };
}

export interface ApiServerHandle {
  readonly app: Hono;
  readonly port: number;
  readonly realtimeBroker: RealtimeBroker;
  readonly mcpSessions: McpSessionManager;
  readonly startRealtime: () => Promise<void>;
  readonly close: () => Promise<void>;
}

export function createApiServerFromEnv(env: ApiServerEnv): ApiServerHandle {
  const residency = validateResidency(env);
  if (!residency.ok) {
    throw new Error(
      `Residency violation for ${residency.error.setting}: ${residency.error.reason}`,
    );
  }
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for apps/api (nech_runtime)");
  }
  const directUrlResult = validateRealtimeDirectUrl({
    directUrl: env.DATABASE_DIRECT_URL,
    pooledUrl: databaseUrl,
    nodeEnv: env.NODE_ENV,
  });
  if (!directUrlResult.ok) {
    throw new Error(directUrlResult.error);
  }
  const allowedOriginsResult = parseRealtimeAllowedOrigins(
    env.NECH_REALTIME_ALLOWED_ORIGINS,
  );
  if (!allowedOriginsResult.ok) {
    throw new Error(allowedOriginsResult.error);
  }
  const keyRingResult = parseSecretKeyRing(env);
  if (!keyRingResult.ok) {
    throw new Error(keyRingResult.error.reason);
  }
  const egressPolicyResult = resolveEgressPolicyFromEnv(env);
  if (!egressPolicyResult.ok) {
    throw new Error(egressPolicyResult.error.reason);
  }
  const hasAnyStorageEnv =
    (env.NECH_STORAGE_URL !== undefined &&
      env.NECH_STORAGE_URL.trim() !== "") ||
    (env.SUPABASE_URL !== undefined && env.SUPABASE_URL.trim() !== "") ||
    (env.NECH_STORAGE_SERVICE_KEY !== undefined &&
      env.NECH_STORAGE_SERVICE_KEY.trim() !== "") ||
    (env.SUPABASE_SERVICE_ROLE_KEY !== undefined &&
      env.SUPABASE_SERVICE_ROLE_KEY.trim() !== "");
  let artefactObjectStore: ArtefactObjectStoreClient | undefined;
  const storageSentinels: string[] = [];
  if (hasAnyStorageEnv || env.NODE_ENV === "production") {
    const storageConfigResult = resolveSupabaseStorageConfigFromEnv(env);
    if (!storageConfigResult.ok) {
      throw new Error(storageConfigResult.error.reason);
    }
    storageSentinels.push(storageConfigResult.value.serviceRoleKey);
    artefactObjectStore = createSupabaseArtefactObjectStore(
      storageConfigResult.value,
    );
  }
  const port = parseApiPort(env.PORT);
  const billing = parseBillingConfig(env);
  const originConfig = parseApiOriginConfig(env, port);

  const issuer = env.SUPABASE_JWT_ISSUER ?? "http://127.0.0.1:55321/auth/v1";
  const audience = env.SUPABASE_JWT_AUDIENCE ?? "authenticated";
  const jwksUrl = env.SUPABASE_JWKS_URL;
  const hs256Secret = env.SUPABASE_JWT_SECRET;

  const jwtVerifier =
    jwksUrl !== undefined && jwksUrl.trim() !== ""
      ? createJoseJwtVerifier({ mode: "jwks-url", jwksUrl, issuer, audience })
      : hs256Secret !== undefined && hs256Secret.trim() !== ""
        ? createJoseJwtVerifier({
            mode: "hs256",
            hs256Secret,
            issuer,
            audience,
          })
        : createJoseJwtVerifier({
            mode: "jwks-url",
            jwksUrl: `${issuer}/.well-known/jwks.json`,
            issuer,
            audience,
          });

  const secretCipher = createSecretCipher(keyRingResult.value);
  const rlsDb = createRlsDb({ connectionString: databaseUrl });
  const triggerSecretKey = env.TRIGGER_SECRET_KEY?.trim();
  let deliveryNotifier: DeliveryNotifier | undefined;
  let artefactScanNotifier: ArtefactScanNotifier | undefined;
  let handoffExportNotifier: HandoffExportNotifier | undefined;
  if (triggerSecretKey !== undefined && triggerSecretKey !== "") {
    configureTriggerSdk({ secretKey: triggerSecretKey });
    deliveryNotifier = async (notification) => {
      await triggerTasks.trigger(
        "deliver-message",
        {
          workspaceId: notification.workspaceId,
          outboxId: notification.outboxId,
        },
        {
          idempotencyKey: notification.idempotencyKey,
          idempotencyKeyTTL: "1h",
        },
        {
          retry: { maxAttempts: 1 },
        },
      );
    };
    artefactScanNotifier = async (notification) => {
      await triggerTasks.trigger(
        "scan-artefact-version",
        {
          workspaceId: notification.workspaceId,
          artefactVersionId: notification.artefactVersionId,
        },
        {
          idempotencyKey: notification.idempotencyKey,
          idempotencyKeyTTL: "1h",
        },
        {
          retry: { maxAttempts: 1 },
        },
      );
    };
    handoffExportNotifier = async (notification) => {
      await triggerTasks.trigger(
        "export-handoff-zip",
        {
          workspaceId: notification.workspaceId,
          handoffExportId: notification.handoffExportId,
        },
        {
          idempotencyKey: notification.idempotencyKey,
          idempotencyKeyTTL: "1h",
        },
        {
          retry: { maxAttempts: 1 },
        },
      );
    };
  }
  const runtime = createProcessRuntime(
    createRlsProcessLayer(rlsDb, {
      billing: billingOptions(billing, originConfig.webOrigin),
      secretCipher,
      egressPolicy: egressPolicyResult.value,
      artefactObjectStore,
    }),
    {
      publicApiOrigin: originConfig.publicApiOrigin,
      publicConnectOrigin: resolvePublicConnectOrigin(env, originConfig),
      destinationPolicy: {
        allowLoopback: egressPolicyResult.value.allowLoopback,
      },
      deliveryNotifier,
      onDeliveryNotifyError: (reason) => {
        console.error(
          `delivery enqueue notification failed: ${redactSecrets(reason, [
            ...(triggerSecretKey ? [triggerSecretKey] : []),
            ...storageSentinels,
          ])}`,
        );
      },
      artefactScanNotifier,
      onArtefactScanNotifyError: (reason) => {
        console.error(
          `artefact scan notification failed: ${redactSecrets(reason, [
            ...(triggerSecretKey ? [triggerSecretKey] : []),
            ...storageSentinels,
          ])}`,
        );
      },
      handoffExportNotifier,
      onHandoffExportNotifyError: (reason) => {
        console.error(
          `handoff export notification failed: ${redactSecrets(reason, [
            ...(triggerSecretKey ? [triggerSecretKey] : []),
            ...storageSentinels,
          ])}`,
        );
      },
    },
  );
  const lookupStore = createPgCredentialLookupStore(rlsDb);
  const webhookBindingStore = createPgWebhookBindingLookupStore(rlsDb);
  const webhookRegistry = createDbWebhookBindingRegistry(
    webhookBindingStore,
    secretCipher,
    {
      onDecryptError: ({ keyId, connectionId, secretId }) => {
        console.error(
          `webhook secret decryption failed (keyId=${keyId}, connectionId=${connectionId}, secretId=${secretId})`,
        );
      },
    },
  );
  const realtimeBroker = createRealtimeBroker({
    rlsDb,
    lookupStore,
    directDatabaseUrl: directUrlResult.value,
    allowedOrigins: allowedOriginsResult.value,
  });
  const router = createAppRouter();
  const mcpSessions = createMcpSessionManager({
    broker: realtimeBroker,
    handlers: { doors: listProjectedDoors(router) },
    now: () => new Date(),
  });
  const app = createApiApp({
    billingProvider: billing.provider,
    adapterDb: rlsDb,
    adapterLookupStore: createPgAdapterLookupStore(rlsDb),
    secretCipher,
    router,
    mcpSessions,
    runtime,
    lookupStore,
    jwtVerifier,
    webhookRegistry,
    realtimeBroker,
    realtimeAllowedOrigins: allowedOriginsResult.value,
    publicApiOrigin: originConfig.publicApiOrigin,
    webOrigin: originConfig.webOrigin,
    trustProxy: originConfig.trustProxy,
  });

  return {
    app,
    port,
    realtimeBroker,
    mcpSessions,
    startRealtime: async () => {
      const started = await realtimeBroker.start();
      if (!started.ok) {
        throw new Error(started.error.reason);
      }
    },
    close: async () => {
      await mcpSessions.shutdown();
      await realtimeBroker.shutdown();
      await runtime.dispose();
      await rlsDb.close();
    },
  };
}

if (import.meta.main) {
  const handle = createApiServerFromEnv(process.env);
  await handle.startRealtime();
  const server = Bun.serve({
    port: handle.port,
    fetch: createBunApiFetchHandler(handle.app),
  });
  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    const stopGraceful = server.stop(false);
    await handle.mcpSessions.shutdown();
    await handle.realtimeBroker.shutdown();
    await Promise.race([stopGraceful, Bun.sleep(2000)]);
    await server.stop(true);
    await handle.close();
    process.exit(0);
  };
  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
  console.log(`Nech API listening on http://127.0.0.1:${server.port}`);
}
