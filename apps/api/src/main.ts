import {
  parseParticipantId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type HumanJwtVerifier,
} from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import {
  createInMemoryReplayStore,
  type WebhookReplayStore,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  humanWorkspacesContract,
  isRecord,
  type JsonSchemaObject,
  type NechProcessRuntime,
} from "@nech/runtime";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { Hono } from "hono";
import {
  authenticateHttpRequest,
  authenticateHumanDiscoveryRequest,
  createJoseJwtVerifier,
} from "./auth";
import {
  extractApiErrorSpec,
  mapAuthFailureToApiError,
  toApiErrorDto,
} from "./errors";
import { handleStatelessMcpRequest } from "./mcp";
import { buildOpenApiDocument } from "./openapi";
import {
  createAppRouter,
  listProjectedDoors,
  type ApiContext,
  type AppRouter,
} from "./router";
import {
  createEnvWebhookBindingRegistry,
  EMPTY_WEBHOOK_REGISTRY,
  handleProviderWebhook,
  type WebhookBindingRegistry,
} from "./webhooks";

export const DEFAULT_API_PORT = 3701;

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

export interface ApiAppDeps {
  readonly runtime: NechProcessRuntime;
  readonly lookupStore: CredentialLookupStore;
  readonly jwtVerifier: HumanJwtVerifier;
  readonly router?: AppRouter;
  readonly now?: () => Date;
  readonly webhookRegistry?: WebhookBindingRegistry;
  readonly webhookReplayStore?: WebhookReplayStore;
}

async function resolveApiContext(
  request: Request,
  deps: ApiAppDeps,
): Promise<ApiContext> {
  const auth = await authenticateHttpRequest(request.headers, {
    lookupStore: deps.lookupStore,
    jwtVerifier: deps.jwtVerifier,
    ...(deps.now !== undefined ? { now: deps.now } : {}),
  });
  if (auth.ok) {
    return {
      runtime: deps.runtime,
      auth: { authenticated: true, principal: auth.value },
      signal: request.signal,
    };
  }
  return {
    runtime: deps.runtime,
    auth: {
      authenticated: false,
      error: mapAuthFailureToApiError(auth.error),
    },
    signal: request.signal,
  };
}

function parseGetQueryInput(
  rawQuery: Readonly<Record<string, string>>,
  inputJsonSchema: JsonSchemaObject,
): Record<string, unknown> {
  const properties = isRecord(inputJsonSchema.properties)
    ? inputJsonSchema.properties
    : {};
  const result: Record<string, unknown> = {};
  for (const [key, rawValue] of Object.entries(rawQuery)) {
    const propSchema = properties[key];
    if (
      isRecord(propSchema) &&
      propSchema.type === "integer" &&
      /^-?\d+$/.test(rawValue)
    ) {
      const parsed = Number.parseInt(rawValue, 10);
      if (Number.isSafeInteger(parsed)) {
        result[key] = parsed;
        continue;
      }
    }
    result[key] = rawValue;
  }
  return result;
}

export function createApiApp(deps: ApiAppDeps): Hono {
  const router = deps.router ?? createAppRouter();
  const doors = listProjectedDoors(router);
  const openApiDoc = buildOpenApiDocument(doors);
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/openapi.json", (c) => c.json(openApiDoc));

  app.get("/v1/me/workspaces", async (c) => {
    c.header("Cache-Control", "no-store");
    const verified = await authenticateHumanDiscoveryRequest(
      c.req.raw.headers,
      {
        jwtVerifier: deps.jwtVerifier,
        ...(deps.now !== undefined ? { now: deps.now } : {}),
      },
    );
    if (!verified.ok) {
      const spec = mapAuthFailureToApiError(verified.error);
      return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
    }

    const listed = await deps.lookupStore.listHumanWorkspaces(
      verified.value.userId,
    );
    if (!listed.ok) {
      const spec = mapAuthFailureToApiError(listed.error);
      return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
    }

    const normalizedWorkspaces: {
      readonly workspaceId: string;
      readonly workspaceSlug: string;
      readonly workspaceName: string;
      readonly participantId: string;
      readonly role: "owner" | "admin" | "member";
    }[] = [];
    for (const row of listed.value) {
      const parsedWs = parseWorkspaceId(row.workspaceId);
      const parsedPart = parseParticipantId(row.participantId);
      if (!parsedWs.ok || !parsedPart.ok) {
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
      normalizedWorkspaces.push({
        workspaceId: parsedWs.value,
        workspaceSlug: row.workspaceSlug,
        workspaceName: row.workspaceName,
        participantId: parsedPart.value,
        role: row.role,
      });
    }

    const checked = await humanWorkspacesContract.outputStandardSchema[
      "~standard"
    ].validate({ workspaces: normalizedWorkspaces });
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

  app.all("/trpc/*", async (c) => {
    const ctx = await resolveApiContext(c.req.raw, deps);
    if (!ctx.auth.authenticated) {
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
    return fetchRequestHandler({
      endpoint: "/trpc",
      req: c.req.raw,
      router,
      createContext: () => ctx,
    });
  });

  for (const door of doors) {
    const registerRoute =
      door.meta.rest.method === "GET" ? app.get.bind(app) : app.post.bind(app);
    registerRoute(door.meta.rest.path, async (c) => {
      if (door.meta.rest.method === "GET") {
        c.header("Cache-Control", "no-store");
      }
      const ctx = await resolveApiContext(c.req.raw, deps);
      if (!ctx.auth.authenticated) {
        return c.json(
          { error: toApiErrorDto(ctx.auth.error) },
          ctx.auth.error.httpStatus,
        );
      }

      let rawBody: unknown;
      if (door.meta.rest.method === "GET") {
        rawBody = parseGetQueryInput(
          c.req.query(),
          door.meta.contract.inputJsonSchema,
        );
      } else {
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
        const result = await door.invoke(ctx, rawBody);
        return c.json(result, door.meta.rest.status);
      } catch (error) {
        const spec = extractApiErrorSpec(error);
        return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
      }
    });
  }

  app.post("/mcp", async (c) => {
    const ctx = await resolveApiContext(c.req.raw, deps);
    return handleStatelessMcpRequest(c.req.raw, ctx, doors);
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

export interface ApiServerHandle {
  readonly app: Hono;
  readonly port: number;
  readonly close: () => Promise<void>;
}

export function createApiServerFromEnv(env: ApiServerEnv): ApiServerHandle {
  const databaseUrl = env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for apps/api (nech_runtime)");
  }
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

  const rlsDb = createRlsDb({ connectionString: databaseUrl });
  const runtime = createProcessRuntime(createRlsProcessLayer(rlsDb));
  const lookupStore = createPgCredentialLookupStore(rlsDb);
  const webhookRegistry = createEnvWebhookBindingRegistry(
    env.NECH_WEBHOOK_BINDINGS_JSON,
    lookupStore,
  );
  const app = createApiApp({
    runtime,
    lookupStore,
    jwtVerifier,
    webhookRegistry,
  });
  const port = parseApiPort(env.PORT);

  return {
    app,
    port,
    close: async () => {
      await runtime.dispose();
      await rlsDb.close();
    },
  };
}

if (import.meta.main) {
  const { app, port } = createApiServerFromEnv(process.env);
  const server = Bun.serve({
    port,
    fetch: app.fetch,
  });
  console.log(`Nech API listening on http://127.0.0.1:${server.port}`);
}
