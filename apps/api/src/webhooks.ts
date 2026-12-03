import type { ParticipantPrincipal } from "@nech/auth";
import {
  DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS,
  verifyChatGptWebhook,
  verifyGrokWebhook,
  type WebhookProvider,
  type WebhookReplayStore,
  type WebhookVerificationError,
} from "@nech/protocols";
import {
  postMessage,
  redactSecrets,
  type NechProcessRuntime,
} from "@nech/runtime";
import { Cause, Exit } from "effect";
import type { Context } from "hono";
import {
  mapDomainFailureToApiError,
  toApiErrorDto,
  type ApiErrorSpec,
} from "./errors";

export interface WebhookBinding {
  readonly provider: WebhookProvider;
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly signingSecret: string;
  readonly principal: ParticipantPrincipal;
}

export interface WebhookBindingRegistry {
  resolve(
    provider: WebhookProvider,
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

export async function handleProviderWebhook(
  c: Context,
  provider: WebhookProvider,
  connectionId: string,
  deps: WebhookRouteDeps,
): Promise<Response> {
  const binding = await deps.registry.resolve(provider, connectionId);
  if (binding === undefined || binding.provider !== provider) {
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
  const verifyParams = {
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

  const verified =
    provider === "chatgpt"
      ? await verifyChatGptWebhook(verifyParams)
      : await verifyGrokWebhook(verifyParams);

  if (!verified.ok) {
    const spec = mapWebhookErrorToApiError(
      verified.error,
      binding.signingSecret,
    );
    return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
  }

  const scopeKey = `${provider}:${binding.workspaceId}:${binding.connectionId}`;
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

  const exit = await deps.runtime.runWithPrincipal(
    binding.principal,
    postMessage(verified.value.sendInput),
    { signal: c.req.raw.signal },
  );

  if (Exit.isSuccess(exit)) {
    return c.json(exit.value, 201);
  }

  const failure = Cause.findFail(exit.cause);
  if (failure._tag === "Success") {
    const spec = mapDomainFailureToApiError(failure.success.error);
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

  return c.json(
    {
      error: {
        code: "INTERNAL_ERROR",
        message: "webhook processing failed",
      },
    },
    500,
  );
}
