import { createUploadAddressTokens } from "@nech/auth";
import { UPLOAD_LIMITS } from "@nech/domain";
import {
  mountUploadAddressHeaders,
  mountUploadAddressRoutes,
  type UploadMetrics,
} from "./upload-address";
import { createLogger } from "@nech/observability/logger";
import { createMetrics } from "@nech/observability/metrics";
import {
  createOtlpExporter,
  type ObservabilityTransport,
  type OtlpMetric,
  type OtlpSpan,
} from "@nech/observability/otlp";
import { initSentry } from "@nech/observability/sentry";
import { requestContextFromHeaders } from "@nech/observability/context";
import { getInternalRlsClient } from "@nech/db/rls";
import {
  createConfiguredRateLimiter,
  createEgressFetch,
  createFallbackRateLimiter,
  createLocalRateLimiter,
  createVercelGatewayAiModel,
  DEFAULT_AI_GATEWAY_URL,
  operationalSecretSentinels,
  redactSecrets,
  redactUnknown,
  type SharedRateLimitPort,
  drawFirstPicture,
} from "@nech/runtime";
import {
  admitRequest,
  finishRequest,
  createDrainState,
  cachedStorageProbe,
  evaluateReadiness,
  healthResponse,
  startDrain,
  type ReadinessProbes,
  firstPictureProbe,
} from "./readiness";
import {
  deriveMcpSessionKeys,
  routeMcpSession,
  mintMcpSessionId,
} from "./mcp-session-id";
import {
  routeLimit,
  resolveClientIp,
  resolveTrustedClientIp,
} from "./ip-limit";
import { closeThisProcess } from "./close-process";
import { mountComplianceDownload } from "./compliance";
import {
  createWaitlistServiceFromEnv,
  mountWaitlistOriginHeaders,
  mountWaitlistRoutes,
  parseWebsiteOrigin,
  type WaitlistService,
} from "./waitlist";
import {
  parseBillingConfig,
  mountStripeWebhook,
  billingOptions,
  type BillingProviderConfig,
} from "./billing";
import { mountA2aRoutes } from "./a2a";
import { mountChannelSync } from "./channel-sync";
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
  parseKnownParameterTypesSwitch,
  validateRealtimeDirectUrl,
} from "@nech/db";
import { parseCanonicalPublicOrigin } from "@nech/domain";
import {
  createInMemoryReplayStore,
  signOutboundWebhook,
  type WebhookReplayStore,
} from "@nech/protocols";
import {
  validateResidency,
  createProcessRuntime,
  createRlsProcessLayer,
  createSupabaseArtefactObjectStore,
  humanWorkspacesContract,
  isRecord,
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
import { Hono, type Context } from "hono";
import {
  mountArtefactRoutes,
  readBoundedRequestBody,
  toResponseBody,
} from "./artefacts";
import { canWaitForAPicture, mountPictureRoutes } from "./pictures";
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
  fileCallerOf,
  JSON_BYTES_WITHOUT_PLACE,
  LONGEST_FILE_REQUEST_SECONDS,
  MAX_JSON_BODY_BYTES,
  MAX_SMALL_JSON_BYTES,
  NO_FREE_FILE_PLACE,
  readBodyInPlace,
  takePlaceAndMemory,
  type FilePlace,
  type FilePlaces,
} from "./file-places";
import type { FileReceiver } from "./file-receiver";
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
  DEFAULT_OAUTH_CIMD_FETCH_RATE_LIMIT,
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
  READS_WITH_TIMING,
  sendServerTiming,
  timeStatement,
} from "./server-timing";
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
  readonly sharedLimiter?: SharedRateLimitPort | undefined;
  readonly drain?: ReturnType<typeof createDrainState>;
  readonly probes?: ReadinessProbes;
  readonly mcpAffinity?: {
    machineId: string;
    keys: ReadonlyMap<string, Buffer>;
  };
  readonly logger?: ReturnType<typeof createLogger>;
  readonly onUnhandledError?: (
    error: Error,
    context: ReturnType<typeof requestContextFromHeaders>,
  ) => void;
  readonly onRequestSpan?: (span: {
    readonly context: ReturnType<typeof requestContextFromHeaders>;
    readonly method: string;
    readonly status: number;
    readonly durationMs: number;
    readonly startTimeUnixNano: string;
    readonly endTimeUnixNano: string;
  }) => void;
  readonly billingProvider?: BillingProviderConfig;
  readonly waitlist?: WaitlistService | undefined;
  readonly websiteOrigin?: string | undefined;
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
  readonly contactLeaveRateLimit?: ConnectRateLimit | undefined;
  readonly fileReceiver?: FileReceiver | undefined;
  readonly filePlaces?: FilePlaces | undefined;
  readonly uploadMetrics?: UploadMetrics | undefined;
  readonly webOrigin?: string | undefined;
  readonly trustProxy?: boolean | undefined;
  readonly internalClientIpSecret?: string | undefined;
  readonly oauthRegisterRateLimit?: OAuthRegisterRateLimitConfig | undefined;
  readonly oauthCimdFetchRateLimit?: OAuthRegisterRateLimitConfig | undefined;
}

async function resolveApiContext(
  request: Request,
  deps: ApiAppDeps,
  canonicalMcpResource: string,
  authenticate: typeof authenticateMcpHttpRequest = authenticateHttpRequest,
  checkUncachedCimdFetchRateLimit?: (() => Promise<number>) | undefined,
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
    realtimeBroker: deps.realtimeBroker,
    signal: request.signal,
    canonicalMcpResource,
    ...(checkUncachedCimdFetchRateLimit !== undefined
      ? { checkUncachedCimdFetchRateLimit }
      : {}),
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
  const sharedLimiter =
    deps.sharedLimiter ??
    createFallbackRateLimiter(
      undefined,
      createLocalRateLimiter({ maxEntries: 4096 }),
      () => {},
    );
  const workspaceLimiter = routeLimit(
    sharedLimiter,
    "workspace-create",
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
  app.use("*", async (c, next) => {
    await next();
    c.header("X-Robots-Tag", "noindex");
  });
  const requestContexts = new WeakMap<
    Request,
    ReturnType<typeof requestContextFromHeaders>
  >();
  const getRequestContext = (request: Request) => {
    const existing = requestContexts.get(request);
    if (existing !== undefined) return existing;
    const created = requestContextFromHeaders(request.headers);
    requestContexts.set(request, created);
    return created;
  };
  app.onError((error, c) => {
    const context = getRequestContext(c.req.raw);
    c.header("X-Request-Id", context.requestId);
    c.header("Cache-Control", "no-store");
    c.header("X-Robots-Tag", "noindex");
    c.header("Server-Timing", undefined);
    deps.logger?.child(context).error("Unhandled request error", {
      method: c.req.method,
      error: error.message,
    });
    deps.onUnhandledError?.(error, context);
    return c.json(
      { error: { code: "INTERNAL_ERROR", message: "internal error" } },
      500,
    );
  });

  const drain = deps.drain ?? createDrainState();
  const probes = deps.probes ?? {
    db: async () => false,
    realtime: () => false,
    storage: async () => true,
    pictures: async () => true,
  };
  app.get("/health", healthResponse);
  app.get("/ready", () => evaluateReadiness(probes, drain));
  mountWaitlistOriginHeaders(app, deps.websiteOrigin);
  mountUploadAddressHeaders(app, webOrigin);
  app.use("*", async (c, next) => {
    const admission = admitRequest(drain);
    if (!admission)
      return c.json(
        {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message:
              c.req.path === "/mcp"
                ? "Nech restarts for a release and did not start this call. Send the same call again after 1 second."
                : "Nech restarts for a release. Nothing was saved. Try again after 1 second.",
          },
        },
        503,
        {
          "Retry-After": "1",
          Connection: "close",
          "Cache-Control": "no-store",
        },
      );
    const signal = c.req.raw.signal;
    const finish = () => {
      signal.removeEventListener("abort", finish);
      finishRequest(admission);
    };
    let streaming = false;
    const startWallMs = deps.now ? deps.now().getTime() : Date.now();
    const startHrNs = process.hrtime.bigint();
    const startTimeUnixNano = BigInt(startWallMs) * 1_000_000n;
    try {
      const requestContext =
        deps.logger || deps.onRequestSpan || deps.onUnhandledError
          ? getRequestContext(c.req.raw)
          : undefined;
      await next();
      const context = requestContext ?? requestContexts.get(c.req.raw);
      if (context !== undefined) {
        const elapsedNs = process.hrtime.bigint() - startHrNs;
        const safeElapsedNs = elapsedNs < 0n ? 0n : elapsedNs;
        const endTimeUnixNano = startTimeUnixNano + safeElapsedNs;
        c.header("X-Request-Id", context.requestId);
        deps.logger?.child(context).info("Request completed", {
          method: c.req.method,
          status: c.res.status,
        });
        deps.onRequestSpan?.({
          context,
          method: c.req.method,
          status: c.res.status,
          durationMs: Number(safeElapsedNs) / 1_000_000,
          startTimeUnixNano: startTimeUnixNano.toString(),
          endTimeUnixNano: endTimeUnixNano.toString(),
        });
      }
      const response = c.res;
      const disposition = response.headers.get("content-disposition") ?? "";
      const contentType = response.headers.get("content-type") ?? "";
      const transferEncoding = response.headers.get("transfer-encoding") ?? "";
      const trpcAccept = c.req.header("trpc-accept") ?? "";
      const tracksStream =
        c.req.method !== "HEAD" &&
        response.body !== null &&
        !response.bodyUsed &&
        (/^attachment\b/i.test(disposition) ||
          /^text\/event-stream\b/i.test(contentType) ||
          /^application\/jsonl\b/i.test(contentType) ||
          /\bapplication\/jsonl\b/i.test(trpcAccept) ||
          /\bchunked\b/i.test(transferEncoding) ||
          contentType === "");
      if (tracksStream && response.body !== null) {
        const reader = response.body.getReader();
        const stream = new ReadableStream<Uint8Array>(
          {
            async pull(controller) {
              const chunk = await reader.read();
              if (chunk.done) {
                controller.close();
                finish();
              } else {
                controller.enqueue(chunk.value);
              }
            },
            cancel: (reason) => {
              finish();
              return reader.cancel(reason);
            },
          },
          { highWaterMark: 0 },
        );
        c.res = new Response(stream, response);
        signal.addEventListener("abort", finish, { once: true });
        if (signal.aborted) finish();
        void reader.closed.then(finish, finish);
        streaming = true;
      }
    } finally {
      if (!streaming) finish();
    }
    return;
  });

  app.on("GET", READS_WITH_TIMING, sendServerTiming);

  app.get("/openapi.json", (c) => c.json(openApiDoc));

  const oauthSharedLimiter = deps.oauthRegisterRateLimit?.maxEntries
    ? deps.sharedLimiter
    : sharedLimiter;
  const cimdFetchLimiter = routeLimit(
    oauthSharedLimiter,
    "oauth-cimd-fetch",
    deps.oauthCimdFetchRateLimit ?? DEFAULT_OAUTH_CIMD_FETCH_RATE_LIMIT,
  );
  const makeCimdFetchCheck = (c: Context) => () => {
    const nowMs = (deps.now ?? (() => new Date()))().getTime();
    const clientIp = resolveTrustedClientIp(c, {
      trustProxy: deps.trustProxy ?? false,
      internalClientIpSecret: deps.internalClientIpSecret,
      nowMs,
    });
    return cimdFetchLimiter(clientIp, nowMs);
  };

  mountOAuthRoutes(app, {
    runtime: deps.runtime,
    publicApiOrigin,
    webOrigin,
    canonicalMcpResource,
    trustProxy: deps.trustProxy ?? false,
    internalClientIpSecret: deps.internalClientIpSecret,
    now: deps.now,
    registerRateLimit: deps.oauthRegisterRateLimit,
    cimdFetchRateLimit: deps.oauthCimdFetchRateLimit,
    cimdFetchLimiter,
    sharedLimiter: oauthSharedLimiter,
  });

  mountA2aRoutes(app, { ...deps, sharedLimiter, publicApiOrigin });
  mountChannelSync(app, { ...deps, sharedLimiter });
  mountAdapterRoutes(app, { ...deps, sharedLimiter });
  mountConnectRoutes(app, { ...deps, sharedLimiter, publicApiOrigin });
  mountArtefactRoutes(app, deps);
  mountUploadAddressRoutes(app, { ...deps, sharedLimiter, webOrigin });
  mountPictureRoutes(app, deps);
  mountComplianceDownload(app, deps);
  mountWaitlistRoutes(app, { ...deps, sharedLimiter });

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
    const retry = await workspaceLimiter(auth.value.userId, nowMs);
    if (retry) {
      c.header("Retry-After", String(retry));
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
      rawBody = JSON.parse(await readSmallBody(c.req.raw));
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

  const invitePreviewLimiter = routeLimit(sharedLimiter, "invite-preview", {
    maxRequests: 30,
    windowMs: 60000,
  });
  const inviteRedeemLimiter = routeLimit(sharedLimiter, "invite-redeem", {
    maxRequests: 10,
    windowMs: 60000,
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
    const retry = await invitePreviewLimiter(
      auth.value.userId,
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry) {
      c.header("Retry-After", String(retry));
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "too many invite requests",
          },
        },
        429,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = JSON.parse(await readSmallBody(c.req.raw));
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
    const retry = await inviteRedeemLimiter(
      auth.value.userId,
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry) {
      c.header("Retry-After", String(retry));
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "too many invite requests",
          },
        },
        429,
      );
    }

    let rawBody: unknown;
    try {
      rawBody = JSON.parse(await readSmallBody(c.req.raw));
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
      bodyText = await readSmallBody(c.req.raw);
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
    const ctx = await resolveApiContext(
      c.req.raw,
      deps,
      canonicalMcpResource,
      authenticateHttpRequest,
      makeCimdFetchCheck(c),
    );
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
    let trpcRequest = c.req.raw;
    let trpcPlace: FilePlace | null = null;
    if (trpcRequest.method === "POST") {
      const caller = fileCallerOf(ctx.auth.principal);
      const body = await readBodyInPlace(trpcRequest, {
        maxBytes: MAX_JSON_BODY_BYTES,
        bytesWithoutPlace: JSON_BYTES_WITHOUT_PLACE,
        takePlace: (bytes) =>
          takePlaceAndMemory(caller, bytes, trpcRequest.signal),
      });
      if (body.kind === "too_large") return jsonApiError(c, BODY_TOO_LARGE);
      if (body.kind === "no_place") return jsonApiError(c, NO_FREE_FILE_PLACE);
      if (body.kind === "broken" || body.kind === "too_slow")
        return jsonApiError(c, BODY_UNREADABLE);
      if (body.kind === "read") {
        trpcPlace = body.place;
        trpcRequest = new Request(trpcRequest, {
          method: "POST",
          body: toResponseBody(body.bytes),
        });
      }
    }
    const trpcRes = await fetchRequestHandler({
      endpoint: "/trpc",
      req: trpcRequest,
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
    }).finally(() => trpcPlace?.release());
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
    const routes =
      route === "/v1/messages" && door.meta.rest.method === "GET"
        ? [route, "/v1/conversations/:conversationId/messages"]
        : route === "/v1/workspace-shell"
          ? [route, "/v1/workspaces/shell"]
          : [route];
    app.on(door.meta.rest.method, routes, async (c) => {
      c.header("Cache-Control", "no-store");
      if ("secretResponse" in door.meta && door.meta.secretResponse === true) {
        c.header("Referrer-Policy", "no-referrer");
      }
      const ctx = await resolveApiContext(
        c.req.raw,
        deps,
        canonicalMcpResource,
        authenticateHttpRequest,
        makeCimdFetchCheck(c),
      );
      if (!ctx.auth.authenticated) {
        if (route === "/v1/contact" && ctx.auth.error.httpStatus === 401)
          c.header(
            "x-nech-server-time",
            (deps.now?.() ?? new Date()).toISOString(),
          );
        return jsonApiError(c, ctx.auth.error);
      }

      const caller = fileCallerOf(ctx.auth.principal);
      let place: FilePlace | null = null;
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
          (door.meta.access === "workspace-admin" ||
            door.meta.access === "human") &&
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
        const body = await readBodyInPlace(c.req.raw, {
          maxBytes: MAX_JSON_BODY_BYTES,
          bytesWithoutPlace: JSON_BYTES_WITHOUT_PLACE,
          takePlace: (bytes) =>
            takePlaceAndMemory(caller, bytes, c.req.raw.signal),
        });
        if (body.kind === "too_large") return jsonApiError(c, BODY_TOO_LARGE);
        if (body.kind === "no_place") {
          return jsonApiError(c, NO_FREE_FILE_PLACE);
        }
        try {
          if (body.kind === "broken" || body.kind === "too_slow")
            throw new Error("unreadable body");
          place = body.place;
          rawBody = JSON.parse(new TextDecoder().decode(body.bytes));
        } catch {
          place?.release();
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
        if (isRecord(rawBody)) {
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
      } finally {
        place?.release();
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
    if (id !== null && (deps.mcpAffinity || id.startsWith("v1."))) {
      const route = routeMcpSession(id, {
        keys: deps.mcpAffinity?.keys ?? new Map(),
        machineId: deps.mcpAffinity?.machineId,
        replaySource: request.headers.get("Fly-Replay-Src"),
      });
      if (route.kind === "reject") return sessionNotFound();
      if (route.kind === "replay")
        return new Response(null, {
          headers: { "Fly-Replay": "instance=" + route.owner },
        });
    }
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
    try {
      if (!manager) return sessionNotFound();
      if (lookup) {
        return await manager.handleSessionRequest(lookup.session, input);
      }
      return await (initializesSession(input.parsedBody)
        ? manager.openSession(input)
        : runRequestTransport(input, { doors }));
    } finally {
      input.place?.release();
    }
  });

  const provider = deps.billingProvider;
  if (provider && provider.webhookSecrets.length > 0)
    mountStripeWebhook(app, {
      sharedLimiter,
      runtime: deps.runtime,
      webhookSecrets: provider.webhookSecrets,
      livemode: provider.kind === "stripe" && provider.livemode,
      prices: provider.kind === "stripe" ? provider.prices : null,
      now: deps.now ?? (() => new Date()),
      trustProxy: deps.trustProxy ?? false,
    });
  const webhookDeps = {
    trustProxy: deps.trustProxy ?? false,
    runtime: deps.runtime,
    registry: deps.webhookRegistry ?? EMPTY_WEBHOOK_REGISTRY,
    replayStore: deps.webhookReplayStore ?? createInMemoryReplayStore(),
    ...(deps.now !== undefined ? { now: deps.now } : {}),
  };
  const limitWebhook = routeLimit(sharedLimiter, "provider-webhook", {
    maxRequests: 600,
    windowMs: 60000,
  });
  async function providerWebhook(
    c: Context,
    provider: "chatgpt" | "grok" | undefined,
  ) {
    const id = c.req.param("connectionId") ?? "";
    const retry = await limitWebhook(
      resolveClientIp(c, webhookDeps.trustProxy),
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry)
      return c.json(
        {
          error: { code: "RATE_LIMITED", message: "too many webhook requests" },
        },
        429,
        { "Retry-After": String(retry), "Cache-Control": "no-store" },
      );
    return handleProviderWebhook(c, provider, id, webhookDeps);
  }
  app.post("/webhooks/chatgpt/:connectionId", (c) =>
    providerWebhook(c, "chatgpt"),
  );
  app.post("/webhooks/grok/:connectionId", (c) => providerWebhook(c, "grok"));
  app.post("/webhooks/:connectionId", (c) => providerWebhook(c, undefined));

  return app;
}

const BODY_UNREADABLE: ApiErrorSpec = {
  code: "INVALID_INPUT",
  message: "unable to read request body",
  httpStatus: 400,
  trpcCode: "BAD_REQUEST",
};

const BODY_TOO_LARGE: ApiErrorSpec = {
  code: "PAYLOAD_TOO_LARGE",
  message: "the request body is too large",
  httpStatus: 413,
  trpcCode: "PAYLOAD_TOO_LARGE",
};

async function readSmallBody(request: Request): Promise<string> {
  const body = await readBoundedRequestBody(request, MAX_SMALL_JSON_BYTES);
  if (body.ok) return new TextDecoder().decode(body.bytes);
  if (body.kind === "missing") return "";
  throw new Error(body.kind);
}

export type ApiServerEnv = Readonly<Record<string, string | undefined>>;

function needsTimeForFiles(request: Request): boolean {
  const { pathname } = new URL(request.url);
  return (
    /^\/v1\/(?:oversight\/)?artefacts\/(?:upload|upload-address|detail|[^/]+\/download)$/.test(
      pathname,
    ) ||
    request.headers.has("transfer-encoding") ||
    Number(request.headers.get("content-length")) > JSON_BYTES_WITHOUT_PLACE
  );
}

export interface BunServerTimeoutTarget {
  timeout(request: Request, seconds: number): void;
  requestIP?(request: Request): { readonly address: string } | null;
}

const PICTURE_WAIT_SECONDS = 60;
const DAY_MS = 86_400_000;

export function atMostOncePerDay(
  run: () => void,
  now: () => number = Date.now,
): () => void {
  let next = 0;
  return () => {
    if (now() < next) return;
    next = now() + DAY_MS;
    run();
  };
}

export function createBunApiFetchHandler(app: Hono) {
  return (
    request: Request,
    server: BunServerTimeoutTarget,
  ): Response | Promise<Response> => {
    if (needsTimeForFiles(request)) {
      server.timeout(request, LONGEST_FILE_REQUEST_SECONDS);
    } else if (
      request.method === "POST" &&
      new URL(request.url).pathname === "/mcp"
    ) {
      server.timeout(request, PICTURE_WAIT_SECONDS);
    }
    if (request.method === "GET") {
      try {
        const path = new URL(request.url).pathname;
        if (path === "/v1/realtime/events" || path === "/mcp") {
          server.timeout(request, 0);
        } else if (
          path === "/v1/inbox/wait" ||
          (path.startsWith("/trpc/") && path.includes("inbox.wait"))
        ) {
          server.timeout(request, 60);
        } else if (canWaitForAPicture(path)) {
          server.timeout(request, PICTURE_WAIT_SECONDS);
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

export function serveApi(app: Hono, port: number) {
  return Bun.serve({ port, fetch: createBunApiFetchHandler(app) });
}

export interface ApiServerHandle {
  readonly drain: ReturnType<typeof createDrainState>;
  readonly drainMs: number;
  readonly app: Hono;
  readonly port: number;
  readonly realtimeBroker: RealtimeBroker;
  readonly mcpSessions: McpSessionManager;
  readonly startRealtime: () => Promise<void>;
  readonly close: () => Promise<void>;
}

export interface ApiServerOptions {
  readonly otlpTransport?: ObservabilityTransport | undefined;
  readonly metricsExportIntervalMs?: number | undefined;
}

export function createApiServerFromEnv(
  env: ApiServerEnv,
  options?: ApiServerOptions,
): ApiServerHandle {
  const offlineAi = env.NECH_AI_OFFLINE === "1";
  const apiKey = offlineAi ? undefined : env.AI_GATEWAY_API_KEY?.trim();
  const baseURL = env.AI_GATEWAY_URL ?? DEFAULT_AI_GATEWAY_URL;
  const triggerSecretKey = env.TRIGGER_SECRET_KEY?.trim();
  const triggerBaseUrl =
    env.TRIGGER_API_URL?.trim() || env.NECH_TRIGGER_API_URL?.trim();
  const residency = validateResidency({
    ...env,
    AI_GATEWAY_URL: apiKey ? baseURL : undefined,
    ...(triggerSecretKey
      ? { TRIGGER_API_URL: triggerBaseUrl || "https://api.trigger.dev" }
      : {}),
  });
  if (!residency.ok) {
    throw new Error(
      `Residency violation for ${residency.error.setting}: ${residency.error.reason}`,
    );
  }
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for apps/api (nech_runtime)");
  }
  const knownTypesSwitch = parseKnownParameterTypesSwitch(
    env.NECH_KNOWN_PARAMETER_TYPES,
  );
  if (!knownTypesSwitch.ok) throw new Error(knownTypesSwitch.error);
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
  let probeStorage: ReadinessProbes["storage"] = async () =>
    env.NODE_ENV !== "production";
  let artefactObjectStore: ArtefactObjectStoreClient | undefined;
  if (hasAnyStorageEnv || env.NODE_ENV === "production") {
    const storageConfigResult = resolveSupabaseStorageConfigFromEnv(env);
    if (!storageConfigResult.ok) {
      throw new Error(storageConfigResult.error.reason);
    }
    const store = createSupabaseArtefactObjectStore(storageConfigResult.value);
    probeStorage = cachedStorageProbe(store.probeBucket);
    artefactObjectStore = store;
  }
  const port = parseApiPort(env.PORT);
  const billing = parseBillingConfig(env);
  const originConfig = parseApiOriginConfig(env, port);
  const waitlist = createWaitlistServiceFromEnv(env);
  const websiteOrigin = parseWebsiteOrigin(env);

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

  const aiTimeoutMs =
    env.NECH_AI_TIMEOUT_MS === undefined
      ? undefined
      : Number(env.NECH_AI_TIMEOUT_MS);
  if (
    aiTimeoutMs !== undefined &&
    (!Number.isSafeInteger(aiTimeoutMs) || aiTimeoutMs < 1)
  )
    throw new Error("invalid NECH_AI_TIMEOUT_MS");
  if (!apiKey && env.NODE_ENV === "production" && env.NECH_AI_OFFLINE !== "1")
    throw new Error("AI_GATEWAY_API_KEY or NECH_AI_OFFLINE=1 is required");
  const aiModel = apiKey
    ? createVercelGatewayAiModel({
        apiKey,
        baseURL,
        model: env.NECH_AI_MODEL ?? "",
        timeoutMs: aiTimeoutMs,
      })
    : undefined;
  const drainMs = Number(env.NECH_DRAIN_SECONDS ?? 10) * 1000;
  if (!Number.isSafeInteger(drainMs) || drainMs < 0 || drainMs > 2147483647)
    throw new Error("invalid NECH_DRAIN_SECONDS");
  const drain = createDrainState();
  const sentinels = operationalSecretSentinels(env);
  const logger = createLogger({
    service: "api",
    sink: console.log,
    scrub: (value) => redactUnknown(value, sentinels),
  });
  const metrics = createMetrics();
  const metricsStartHr = process.hrtime.bigint();
  const metricsStartNs = BigInt(Date.now()) * 1_000_000n;
  const otlpResource = {
    attributes: [
      { key: "service.name", value: { stringValue: "api" } },
      {
        key: "service.instance.id",
        value: {
          stringValue: env.FLY_MACHINE_ID?.trim() || crypto.randomUUID(),
        },
      },
    ],
  };
  const sentryDsn = env.SENTRY_DSN?.trim();
  const parsedSentryDsn = sentryDsn ? URL.parse(sentryDsn) : null;
  const sentryClient =
    sentryDsn && parsedSentryDsn
      ? (() => {
          const send = createEgressFetch([
            {
              origin: parsedSentryDsn.origin,
              methods: ["POST"],
              maxRequestBytes: 1_048_576,
              maxResponseBytes: 65_536,
              socketTimeoutMs: 5000,
              totalTimeoutMs: 5000,
            },
          ]);
          return initSentry({
            dsn: sentryDsn,
            environment: env.NODE_ENV ?? "development",
            release: env.FLY_IMAGE_REF ?? "api",
            scrub: (value) => redactUnknown(value, sentinels),
            transport: (req) =>
              send(req.url, {
                method: req.method,
                headers: req.headers,
                body:
                  typeof req.body === "string"
                    ? req.body
                    : new Uint8Array(req.body),
              }),
          });
        })()
      : undefined;
  const otlpEndpoint = env.OTEL_EXPORTER_OTLP_ENDPOINT?.trim();
  const parsedOtlpEndpoint = otlpEndpoint ? URL.parse(otlpEndpoint) : null;
  const otlpHeaders: Record<string, string> = {};
  for (const pair of (env.OTEL_EXPORTER_OTLP_HEADERS ?? "").split(",")) {
    const index = pair.indexOf("=");
    if (index > 0) {
      const key = pair.slice(0, index).trim();
      const rawVal = pair.slice(index + 1).trim();
      let val = rawVal;
      try {
        val = decodeURIComponent(rawVal);
      } catch {
        val = rawVal;
      }
      if (key && val) otlpHeaders[key] = val;
    }
  }
  const otlpExporter =
    otlpEndpoint && parsedOtlpEndpoint
      ? (() => {
          const send = createEgressFetch([
            {
              origin: parsedOtlpEndpoint.origin,
              methods: ["POST"],
              maxRequestBytes: 1_048_576,
              maxResponseBytes: 65_536,
              socketTimeoutMs: 5000,
              totalTimeoutMs: 5000,
            },
          ]);
          return createOtlpExporter({
            endpoint: otlpEndpoint,
            headers: otlpHeaders,
            transport:
              options?.otlpTransport ??
              ((req) =>
                send(req.url, {
                  method: req.method,
                  headers: req.headers,
                  body:
                    typeof req.body === "string"
                      ? req.body
                      : new Uint8Array(req.body),
                })),
          });
        })()
      : undefined;
  let flushingSpans: Promise<void> | undefined;
  let closingOtlp = false;
  const queuedSpans: OtlpSpan[] = [];
  const MAX_QUEUED_SPANS = 256;
  const SPAN_BATCH_SIZE = 32;
  let droppedSpans = 0;
  let loggedDroppedSpans = 0;
  const reportDroppedSpans = () => {
    const newlyDropped = droppedSpans - loggedDroppedSpans;
    if (newlyDropped <= 0) return;
    loggedDroppedSpans = droppedSpans;
    logger.warn("OTLP span queue dropped spans", {
      dropped: newlyDropped,
      totalDropped: droppedSpans,
    });
  };
  const drainSpans = (finalPass = false) => {
    if (
      !otlpExporter ||
      flushingSpans !== undefined ||
      queuedSpans.length === 0
    )
      return;
    reportDroppedSpans();
    const batch = queuedSpans.splice(
      0,
      finalPass ? MAX_QUEUED_SPANS : SPAN_BATCH_SIZE,
    );
    const run = otlpExporter
      .exportSpans([
        {
          resource: otlpResource,
          scopeSpans: [{ spans: batch }],
        },
      ])
      .catch(() => {
        logger.warn("OTLP span export failed", { count: batch.length });
      })
      .finally(() => {
        flushingSpans = undefined;
        if (!closingOtlp && queuedSpans.length > 0) drainSpans(false);
      });
    flushingSpans = run;
  };
  const enqueueSpan = (span: OtlpSpan) => {
    if (!otlpExporter) return;
    if (closingOtlp) {
      droppedSpans += 1;
      metrics.increment("otlp_spans_dropped_total");
      reportDroppedSpans();
      return;
    }
    if (queuedSpans.length >= MAX_QUEUED_SPANS) {
      queuedSpans.shift();
      droppedSpans += 1;
      metrics.increment("otlp_spans_dropped_total");
    }
    queuedSpans.push(span);
    if (flushingSpans === undefined) drainSpans(false);
  };
  let flushingMetrics: Promise<void> | undefined;
  const flushMetrics = async () => {
    if (!otlpExporter || flushingMetrics !== undefined) return;
    const snap = metrics.snapshot();
    const counterEntries = Object.entries(snap.counters);
    const histogramEntries = Object.entries(snap.histograms);
    if (counterEntries.length === 0 && histogramEntries.length === 0) return;
    const elapsed = process.hrtime.bigint() - metricsStartHr;
    const timeUnixNano = (
      metricsStartNs + (elapsed < 0n ? 0n : elapsed)
    ).toString();
    const startTimeUnixNano = metricsStartNs.toString();
    const otlpMetrics: OtlpMetric[] = [
      ...counterEntries.map(([name, value]) => ({
        name,
        sum: {
          aggregationTemporality: 2 as const,
          isMonotonic: true as const,
          dataPoints: [{ startTimeUnixNano, timeUnixNano, asDouble: value }],
        },
      })),
      ...histogramEntries.map(([name, value]) => ({
        name,
        histogram: {
          aggregationTemporality: 2 as const,
          dataPoints: [
            {
              startTimeUnixNano,
              timeUnixNano,
              count: String(value.count),
              sum: value.sum,
              min: value.min,
              max: value.max,
              bucketCounts: [String(value.count)],
              explicitBounds: [],
            },
          ],
        },
      })),
    ];
    const run = otlpExporter
      .exportMetrics([
        {
          resource: otlpResource,
          scopeMetrics: [{ metrics: otlpMetrics }],
        },
      ])
      .catch(() => {
        logger.warn("OTLP metrics export failed");
      })
      .finally(() => {
        flushingMetrics = undefined;
      });
    flushingMetrics = run;
    await run;
  };
  const metricsIntervalMs = options?.metricsExportIntervalMs ?? 60_000;
  const metricsTimer =
    otlpExporter &&
    Number.isSafeInteger(metricsIntervalMs) &&
    metricsIntervalMs > 0
      ? setInterval(() => {
          void flushMetrics();
        }, metricsIntervalMs)
      : undefined;
  metricsTimer?.unref();
  const sharedLimiter = createConfiguredRateLimiter(env, (reason) =>
    logger.warn("Shared rate limiter unavailable", { reason }),
  );
  const machineId = env.FLY_MACHINE_ID;
  const ring = keyRingResult.value;
  const keys = deriveMcpSessionKeys(ring);
  const key = keys.get(ring.activeKeyId);
  if (machineId !== undefined && (!/^[a-z0-9]{1,32}$/u.test(machineId) || !key))
    throw new Error("Invalid MCP machine or signing key");
  const affinity =
    machineId && key
      ? {
          machineId,
          keys,
          sessionIdGenerator: () =>
            mintMcpSessionId({
              keyId: ring.activeKeyId,
              machineId,
              key,
              uuid: crypto.randomUUID(),
            }),
        }
      : undefined;
  const secretCipher = createSecretCipher(keyRingResult.value);
  const statementTypes = { known: 0, new: 0, forgotten: 0 };
  const rlsDb = createRlsDb({
    connectionString: databaseUrl,
    knownParameterTypes: knownTypesSwitch.value,
    onStatement: timeStatement,
    onKnownTypesEvent: (event) => {
      statementTypes[event] += 1;
      metrics.increment(`db_statement_types_${event}_total`);
    },
  });
  const reportStatementTypes = () =>
    logger.info("Parameter types of database statements", {
      enabled: knownTypesSwitch.value,
      ...statementTypes,
    });
  reportStatementTypes();
  const statementTypesTimer = setInterval(reportStatementTypes, 3_600_000);
  statementTypesTimer.unref();
  let deliveryNotifier: DeliveryNotifier | undefined;
  let artefactScanNotifier: ArtefactScanNotifier | undefined;
  let handoffExportNotifier: HandoffExportNotifier | undefined;
  if (triggerSecretKey !== undefined && triggerSecretKey !== "") {
    configureTriggerSdk({
      secretKey: triggerSecretKey,
      ...(triggerBaseUrl ? { baseURL: triggerBaseUrl } : {}),
    });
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
      aiModel,
      aiTimeoutMs,
      billing: billingOptions(billing, originConfig.webOrigin),
      secretCipher,
      egressPolicy: egressPolicyResult.value,
      artefactObjectStore,
      uploadRoom: {
        limits: UPLOAD_LIMITS,
        onStorageNearlyFull: atMostOncePerDay(() =>
          logger.warn("The store of files is more than 80 percent full"),
        ),
      },
    }),
    {
      publicApiOrigin: originConfig.publicApiOrigin,
      webOrigin: originConfig.webOrigin,
      uploadAddressTokens: createUploadAddressTokens(ring),
      publicConnectOrigin: resolvePublicConnectOrigin(env, originConfig),
      destinationPolicy: {
        allowLoopback: egressPolicyResult.value.allowLoopback,
      },
      deliveryNotifier,
      onDeliveryNotifyError: (reason) => {
        logger.error("delivery enqueue notification failed", { reason });
      },
      artefactScanNotifier,
      onArtefactScanNotifyError: (reason) => {
        logger.error("artefact scan notification failed", { reason });
      },
      handoffExportNotifier,
      onHandoffExportNotifyError: (reason) => {
        logger.error("handoff export notification failed", { reason });
      },
      mcpEvents: {
        sign: signOutboundWebhook,
        rateLimiter: sharedLimiter,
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
        logger.error("Webhook secret decryption failed", {
          keyId,
          connectionId,
          secretId,
        });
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
    ...(affinity ? { sessionIdGenerator: affinity.sessionIdGenerator } : {}),
    broker: realtimeBroker,
    handlers: { doors: listProjectedDoors(router) },
    now: () => new Date(),
  });
  const sql = getInternalRlsClient(rlsDb);
  const app = createApiApp({
    drain,
    sharedLimiter,
    logger,
    uploadMetrics: metrics,
    onUnhandledError: (error, context) => {
      metrics.increment("http_errors_total");
      sentryClient?.captureEvent({
        message: redactSecrets(error.message, sentinels),
        level: "error",
        tags: {
          service: "api",
          requestId: redactSecrets(context.requestId, sentinels),
          traceId: context.traceId,
        },
      });
    },
    onRequestSpan: ({
      context,
      method,
      status,
      durationMs,
      startTimeUnixNano,
      endTimeUnixNano,
    }) => {
      metrics.increment("http_requests_total");
      metrics.observe("http_request_duration_ms", durationMs);
      if (!otlpExporter) return;
      enqueueSpan({
        traceId: context.traceId,
        spanId: context.spanId,
        ...(context.parentSpanId !== undefined
          ? { parentSpanId: context.parentSpanId }
          : {}),
        name: method,
        startTimeUnixNano,
        endTimeUnixNano,
        attributes: [
          {
            key: "http.method",
            value: { stringValue: method },
          },
          {
            key: "http.status_code",
            value: { intValue: status },
          },
          {
            key: "request.id",
            value: {
              stringValue: redactSecrets(context.requestId, sentinels),
            },
          },
        ],
      });
    },
    ...(affinity ? { mcpAffinity: affinity } : {}),
    probes: {
      db: async () => {
        if (!sql) return false;
        await sql.begin(async (tx) => {
          await tx`set local statement_timeout = '1s'`;
          await tx`select 1`;
        });
        return true;
      },
      realtime: () => {
        const stats = realtimeBroker.getStats();
        return stats.listenerReady && !stats.shuttingDown;
      },
      storage: probeStorage,
      pictures: firstPictureProbe(drawFirstPicture, (reason) =>
        logger.error("This machine is not ready", { reason }),
      ),
    },
    billingProvider: billing.provider,
    waitlist,
    websiteOrigin,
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
    internalClientIpSecret: originConfig.internalClientIpSecret,
  });

  return {
    app,
    drain,
    drainMs,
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
      closingOtlp = true;
      if (metricsTimer !== undefined) clearInterval(metricsTimer);
      clearInterval(statementTypesTimer);
      reportStatementTypes();
      await flushingSpans;
      if (queuedSpans.length > 0) {
        drainSpans(true);
        await flushingSpans;
      }
      reportDroppedSpans();
      await flushingMetrics;
      for (let pass = 0; pass < 8; pass++) {
        const droppedBeforeFinalMetrics = droppedSpans;
        await flushMetrics();
        if (droppedSpans === droppedBeforeFinalMetrics) break;
        reportDroppedSpans();
      }
      await sentryClient?.close(2000);
      await mcpSessions.shutdown();
      await realtimeBroker.shutdown();
      await runtime.dispose();
      await rlsDb.close();
    },
  };
}

export async function shutdownApiServer(
  handle: ApiServerHandle,
  server: { stop(force: boolean): Promise<void> },
) {
  const stopGraceful = server.stop(false);
  await handle.mcpSessions.shutdown();
  await handle.realtimeBroker.shutdown();
  await Promise.race([stopGraceful, Bun.sleep(2000)]);
  await server.stop(true);
  await handle.close();
}

if (import.meta.main) {
  const closed = closeThisProcess();
  if (!closed.ok) throw new Error(closed.error);
  const handle = createApiServerFromEnv(process.env);
  await handle.startRealtime();
  const server = serveApi(handle.app, handle.port);
  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    await startDrain(handle.drain, handle.drainMs);
    await shutdownApiServer(handle, server);
    process.exit(0);
  };
  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
  createLogger({
    service: "api",
    sink: console.log,
    scrub: redactUnknown,
  }).info("API listening", { port: server.port });
}
