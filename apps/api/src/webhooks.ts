import {
  authenticateBearerToken,
  parseConnectionId,
  parseWorkspaceId,
  type ConnectionId,
  type CredentialLookupStore,
  type ParticipantPrincipal,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import {
  DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS,
  isValidWebhookSigningSecret,
  MIN_WEBHOOK_SECRET_BYTES,
  verifyChatGptWebhook,
  verifyGrokWebhook,
  type VerifiedProviderWebhook,
  type VerifyWebhookParams,
  type WebhookProvider,
  type WebhookReplayStore,
  type WebhookVerificationError,
} from "@nech/protocols";
import {
  isRecord,
  redactSecrets,
  type NechProcessRuntime,
} from "@nech/runtime";
import type { Context } from "hono";
import {
  mapDomainFailureToApiError,
  toApiErrorDto,
  type ApiErrorSpec,
} from "./errors";

export interface WebhookBinding {
  readonly provider: WebhookProvider;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly signingSecret: string;
  readonly principal: ParticipantPrincipal;
}

export interface WebhookBindingRegistry {
  resolve(
    provider: WebhookProvider,
    connectionId: string,
  ): Promise<WebhookBinding | undefined>;
  resolveByConnectionId?(
    connectionId: string,
  ): Promise<WebhookBinding | undefined>;
}

export interface WebhookRouteDeps {
  readonly runtime: NechProcessRuntime;
  readonly registry: WebhookBindingRegistry;
  readonly replayStore: WebhookReplayStore;
  readonly now?: () => Date;
  readonly replayTtlSeconds?: number;
}

export const EMPTY_WEBHOOK_REGISTRY: WebhookBindingRegistry = {
  async resolve() {
    return undefined;
  },
  async resolveByConnectionId() {
    return undefined;
  },
};

interface ConfiguredWebhookEntry {
  readonly provider: WebhookProvider;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly signingSecret: string;
  readonly bearerToken: string;
}

const CONFIGURED_WEBHOOK_ENTRY_KEYS: ReadonlySet<string> = new Set([
  "provider",
  "connectionId",
  "workspaceId",
  "signingSecret",
  "bearerToken",
]);

export function createEnvWebhookBindingRegistry(
  rawJson: string | undefined,
  lookupStore: CredentialLookupStore,
  now?: () => Date,
): WebhookBindingRegistry {
  if (rawJson === undefined || rawJson.trim() === "") {
    return EMPTY_WEBHOOK_REGISTRY;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error("NECH_WEBHOOK_BINDINGS_JSON must be valid JSON");
  }
  if (!Array.isArray(parsed)) {
    throw new Error("NECH_WEBHOOK_BINDINGS_JSON must be a JSON array");
  }

  const byConnection = new Map<string, ConfiguredWebhookEntry>();
  for (const [index, entry] of parsed.entries()) {
    if (!isRecord(entry)) {
      throw new Error(`webhook binding at index ${index} must be an object`);
    }
    for (const key of Object.keys(entry)) {
      if (!CONFIGURED_WEBHOOK_ENTRY_KEYS.has(key)) {
        throw new Error(
          `webhook binding at index ${index} has unexpected field ${key}`,
        );
      }
    }
    const provider = entry.provider;
    if (provider !== "chatgpt" && provider !== "grok") {
      throw new Error(
        `webhook binding at index ${index} has unsupported provider`,
      );
    }
    if (
      typeof entry.connectionId !== "string" ||
      typeof entry.workspaceId !== "string" ||
      typeof entry.signingSecret !== "string" ||
      typeof entry.bearerToken !== "string"
    ) {
      throw new Error(
        `webhook binding at index ${index} is missing required string fields`,
      );
    }
    const parsedConn = parseConnectionId(entry.connectionId);
    const parsedWs = parseWorkspaceId(entry.workspaceId);
    if (!parsedConn.ok || !parsedWs.ok) {
      throw new Error(
        `webhook binding at index ${index} has invalid UUID identifiers`,
      );
    }
    if (!isValidWebhookSigningSecret(entry.signingSecret)) {
      throw new Error(
        `webhook binding at index ${index} signingSecret must be valid and at least ${MIN_WEBHOOK_SECRET_BYTES} bytes`,
      );
    }
    if (entry.bearerToken.trim() === "") {
      throw new Error(
        `webhook binding at index ${index} bearerToken must not be empty`,
      );
    }
    if (byConnection.has(parsedConn.value)) {
      throw new Error(
        `duplicate webhook binding for connection ${parsedConn.value}`,
      );
    }
    byConnection.set(parsedConn.value, {
      provider,
      connectionId: parsedConn.value,
      workspaceId: parsedWs.value,
      signingSecret: entry.signingSecret,
      bearerToken: entry.bearerToken,
    });
  }

  async function authenticateEntry(
    entry: ConfiguredWebhookEntry | undefined,
  ): Promise<WebhookBinding | undefined> {
    if (entry === undefined) return undefined;
    const auth = await authenticateBearerToken(
      lookupStore,
      entry.bearerToken,
      entry.workspaceId,
      now,
    );
    if (
      !auth.ok ||
      auth.value.kind !== "machine" ||
      auth.value.connectionId !== entry.connectionId
    ) {
      return undefined;
    }
    return {
      provider: entry.provider,
      connectionId: entry.connectionId,
      workspaceId: entry.workspaceId,
      signingSecret: entry.signingSecret,
      principal: auth.value,
    };
  }

  return {
    async resolve(provider, connectionId) {
      const parsedConn = parseConnectionId(connectionId);
      if (!parsedConn.ok) return undefined;
      const entry = byConnection.get(parsedConn.value);
      if (entry === undefined || entry.provider !== provider) {
        return undefined;
      }
      return authenticateEntry(entry);
    },

    async resolveByConnectionId(connectionId) {
      const parsedConn = parseConnectionId(connectionId);
      if (!parsedConn.ok) return undefined;
      return authenticateEntry(byConnection.get(parsedConn.value));
    },
  };
}

function verifyForProvider(
  provider: WebhookProvider,
  params: VerifyWebhookParams,
): Result<VerifiedProviderWebhook, WebhookVerificationError> {
  switch (provider) {
    case "chatgpt":
      return verifyChatGptWebhook(params);
    case "grok":
      return verifyGrokWebhook(params);
    default: {
      const unhandled: never = provider;
      return unhandled;
    }
  }
}

function mapWebhookErrorToApiError(
  error: WebhookVerificationError,
  signingSecret: string,
): ApiErrorSpec {
  const safeReason = redactSecrets(error.reason, [signingSecret]);
  switch (error._tag) {
    case "MissingHeaders":
    case "InvalidTimestamp":
    case "StaleTimestamp":
    case "InvalidSignature":
      return {
        code: "UNAUTHENTICATED",
        message: safeReason,
        httpStatus: 401,
        trpcCode: "UNAUTHORIZED",
      };
    case "MalformedPayload":
      return {
        code: "INVALID_INPUT",
        message: safeReason,
        httpStatus: 400,
        trpcCode: "BAD_REQUEST",
      };
    case "ConnectionMismatch":
      return {
        code: "FORBIDDEN",
        message: safeReason,
        httpStatus: 403,
        trpcCode: "FORBIDDEN",
      };
    case "DuplicateEvent":
      return {
        code: "IDEMPOTENCY_CONFLICT",
        message: safeReason,
        httpStatus: 409,
        trpcCode: "CONFLICT",
      };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

async function resolveBinding(
  registry: WebhookBindingRegistry,
  provider: WebhookProvider | undefined,
  connectionId: string,
): Promise<WebhookBinding | undefined> {
  if (provider !== undefined) {
    const found = await registry.resolve(provider, connectionId);
    return found !== undefined && found.provider === provider
      ? found
      : undefined;
  }
  if (registry.resolveByConnectionId !== undefined) {
    return registry.resolveByConnectionId(connectionId);
  }
  const chatGpt = await registry.resolve("chatgpt", connectionId);
  if (chatGpt !== undefined) return chatGpt;
  return registry.resolve("grok", connectionId);
}

export async function handleProviderWebhook(
  c: Context,
  provider: WebhookProvider | undefined,
  connectionId: string,
  deps: WebhookRouteDeps,
): Promise<Response> {
  const binding = await resolveBinding(deps.registry, provider, connectionId);
  if (binding === undefined) {
    return c.json(
      {
        error: {
          code: "FORBIDDEN",
          message: "unknown webhook connection",
        },
      },
      404,
    );
  }

  const rawBody = await c.req.text();
  const nowMs = (deps.now ?? (() => new Date()))().getTime();
  const verifyParams: VerifyWebhookParams = {
    headers: c.req.raw.headers,
    rawBody,
    target: {
      provider: binding.provider,
      connectionId: binding.connectionId,
      workspaceId: binding.workspaceId,
      signingSecret: binding.signingSecret,
    },
    nowMs,
  };

  const verified = verifyForProvider(binding.provider, verifyParams);
  if (!verified.ok) {
    const spec = mapWebhookErrorToApiError(
      verified.error,
      binding.signingSecret,
    );
    return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
  }

  const scopeKey = `${binding.provider}:${binding.workspaceId}:${binding.connectionId}`;
  const replayTtlSeconds =
    deps.replayTtlSeconds ?? DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS;
  const alreadyRecorded = await deps.replayStore.has(
    scopeKey,
    verified.value.eventId,
    nowMs,
  );
  if (alreadyRecorded) {
    return c.json(
      {
        error: {
          code: "IDEMPOTENCY_CONFLICT",
          message: "duplicate webhook event rejected",
        },
      },
      409,
    );
  }

  const result = await deps.runtime.runPostMessage(
    binding.principal,
    verified.value.sendInput,
    {
      signal: c.req.raw.signal,
      webhookEvent: {
        provider: binding.provider,
        connectionId: binding.connectionId,
        eventId: verified.value.eventId,
      },
    },
  );

  if (result.ok) {
    await deps.replayStore.claim(
      scopeKey,
      verified.value.eventId,
      replayTtlSeconds,
      nowMs,
    );
    if (result.value.replayed) {
      return c.json(
        {
          error: {
            code: "IDEMPOTENCY_CONFLICT",
            message: "duplicate webhook event rejected",
          },
        },
        409,
      );
    }
    return c.json(result.value, 201);
  }

  if (result.error._tag === "IdempotencyConflict") {
    await deps.replayStore.claim(
      scopeKey,
      verified.value.eventId,
      replayTtlSeconds,
      nowMs,
    );
  }

  const spec = mapDomainFailureToApiError(result.error);
  return c.json(
    {
      error: {
        code: spec.code,
        message: redactSecrets(spec.message, [binding.signingSecret]),
      },
    },
    spec.httpStatus,
  );
}
