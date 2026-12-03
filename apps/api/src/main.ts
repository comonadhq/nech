import { type CredentialLookupStore, type HumanJwtVerifier } from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import {
  createInMemoryReplayStore,
  type WebhookReplayStore,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  type NechProcessRuntime,
} from "@nech/runtime";
import { fetchRequestHandler } from "@trpc/server/adapters/fetch";
import { Hono } from "hono";
import { authenticateHttpRequest, createJoseJwtVerifier } from "./auth";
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
import { handleProviderWebhook, type WebhookBindingRegistry } from "./webhooks";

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
      principal: auth.value,
      signal: request.signal,
    };
  }
  return {
    runtime: deps.runtime,
    principal: undefined,
    authErrorSpec: mapAuthFailureToApiError(auth.error),
    signal: request.signal,
  };
}

export function createApiApp(deps: ApiAppDeps): Hono {
  const router = deps.router ?? createAppRouter();
  const doors = listProjectedDoors(router);
  const openApiDoc = buildOpenApiDocument(doors);
  const app = new Hono();

  app.get("/health", (c) => c.json({ ok: true }));

  app.get("/openapi.json", (c) => c.json(openApiDoc));

  app.all("/trpc/*", (c) =>
    fetchRequestHandler({
      endpoint: "/trpc",
      req: c.req.raw,
      router,
      createContext: () => resolveApiContext(c.req.raw, deps),
    }),
  );

  for (const door of doors) {
    app.post(door.meta.rest.path, async (c) => {
      const ctx = await resolveApiContext(c.req.raw, deps);
      if (ctx.principal === undefined) {
        const spec = ctx.authErrorSpec ?? {
          code: "UNAUTHENTICATED" as const,
          message: "authentication required",
          httpStatus: 401 as const,
          trpcCode: "UNAUTHORIZED" as const,
        };
        return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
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

  if (deps.webhookRegistry !== undefined) {
    const webhookDeps = {
      runtime: deps.runtime,
      registry: deps.webhookRegistry,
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
      handleProviderWebhook(
        c,
        "grok",
        c.req.param("connectionId"),
        webhookDeps,
      ),
    );
  }

  return app;
}

if (import.meta.main) {
  const databaseUrl = process.env.DATABASE_URL;
  if (databaseUrl === undefined || databaseUrl.trim() === "") {
    throw new Error("DATABASE_URL is required for apps/api (nech_runtime)");
  }
  const issuer =
    process.env.SUPABASE_JWT_ISSUER ?? "http://127.0.0.1:55321/auth/v1";
  const audience = process.env.SUPABASE_JWT_AUDIENCE ?? "authenticated";
  const jwksUrl = process.env.SUPABASE_JWKS_URL;
  const hs256Secret = process.env.SUPABASE_JWT_SECRET;

  const jwtVerifier =
    jwksUrl !== undefined && jwksUrl.trim() !== ""
      ? createJoseJwtVerifier({ jwksUrl, issuer, audience })
      : hs256Secret !== undefined && hs256Secret.trim() !== ""
        ? createJoseJwtVerifier({ hs256Secret, issuer, audience })
        : createJoseJwtVerifier({
            jwksUrl: `${issuer}/.well-known/jwks.json`,
            issuer,
            audience,
          });

  const rlsDb = createRlsDb({ connectionString: databaseUrl });
  const runtime = createProcessRuntime(createRlsProcessLayer(rlsDb));
  const lookupStore = createPgCredentialLookupStore(rlsDb);
  const app = createApiApp({ runtime, lookupStore, jwtVerifier });
  const port = Number.parseInt(process.env.PORT ?? "4000", 10);

  const server = Bun.serve({
    port,
    fetch: app.fetch,
  });
  console.log(`Nech API listening on http://127.0.0.1:${server.port}`);
}
