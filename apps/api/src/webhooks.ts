import type {
  ConnectionId,
  ParticipantPrincipal,
  Result,
  WorkspaceId,
} from "@nech/auth";
import {
  DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS,
  verifyChatGptWebhook,
  verifyGrokWebhook,
  type VerifiedProviderWebhook,
  type VerifyWebhookParams,
  type WebhookProvider,
  type WebhookReplayStore,
  type WebhookVerificationError,
} from "@nech/protocols";
import { redactSecrets, type NechProcessRuntime } from "@nech/runtime";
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
  const claim = await deps.replayStore.claim(
    scopeKey,
    verified.value.eventId,
    deps.replayTtlSeconds ?? DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS,
    nowMs,
  );
  if (claim === "duplicate") {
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
    { signal: c.req.raw.signal },
  );

  if (result.ok) {
    return c.json(result.value, 201);
  }

  if (result.error._tag === "StorageUnavailable") {
    await deps.replayStore.release(scopeKey, verified.value.eventId);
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
