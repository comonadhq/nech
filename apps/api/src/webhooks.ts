import {
  authenticateWebhookBinding,
  formatSigningSecret,
  parseConnectionId,
  type ConnectionId,
  type ConnectionSecretId,
  type ParticipantPrincipal,
  type Result,
  type SecretCipher,
  type WebhookBindingLookupStore,
  type WorkspaceId,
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

export const MAX_WEBHOOK_BODY_BYTES = 64 * 1024;

export interface WebhookBinding {
  readonly provider: WebhookProvider;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly signingSecret: string;
  readonly principal: ParticipantPrincipal;
}

export type WebhookBindingLookupResult =
  | {
      readonly status: "found";
      readonly candidates: readonly WebhookBinding[];
    }
  | { readonly status: "not_found" }
  | { readonly status: "unavailable"; readonly reason: string };

export interface WebhookBindingRegistry {
  resolveCandidates(
    provider: WebhookProvider | undefined,
    connectionId: string,
  ): Promise<WebhookBindingLookupResult>;
}

export interface WebhookDecryptErrorInfo {
  readonly keyId: string;
  readonly connectionId: ConnectionId;
  readonly secretId: ConnectionSecretId;
}

export interface DbWebhookBindingRegistryOptions {
  readonly onDecryptError?: (info: WebhookDecryptErrorInfo) => void;
}

export interface WebhookRouteDeps {
  readonly runtime: NechProcessRuntime;
  readonly registry: WebhookBindingRegistry;
  readonly replayStore: WebhookReplayStore;
  readonly now?: () => Date;
  readonly replayTtlSeconds?: number;
  readonly maxBodyBytes?: number;
}

export const EMPTY_WEBHOOK_REGISTRY: WebhookBindingRegistry = {
  async resolveCandidates() {
    return { status: "not_found" };
  },
};

export function createDbWebhookBindingRegistry(
  store: WebhookBindingLookupStore,
  cipher: SecretCipher,
  options?: DbWebhookBindingRegistryOptions,
): WebhookBindingRegistry {
  return {
    async resolveCandidates(
      provider: WebhookProvider | undefined,
      connectionId: string,
    ): Promise<WebhookBindingLookupResult> {
      const parsedConn = parseConnectionId(connectionId);
      if (!parsedConn.ok) {
        return { status: "not_found" };
      }

      const authResult = await authenticateWebhookBinding(
        store,
        parsedConn.value,
        provider,
      );
      if (!authResult.ok) {
        if (authResult.error._tag === "AuthUnavailable") {
          return {
            status: "unavailable",
            reason: "webhook binding lookup unavailable",
          };
        }
        return { status: "not_found" };
      }

      if (authResult.value.length === 0) {
        return { status: "not_found" };
      }

      const decrypted: WebhookBinding[] = [];
      for (const candidate of authResult.value) {
        if (provider !== undefined && candidate.provider !== provider) {
          continue;
        }
        const opened = cipher.open(
          {
            keyId: candidate.keyId,
            iv: candidate.iv,
            ciphertext: candidate.ciphertext,
            authTag: candidate.authTag,
          },
          {
            workspaceId: candidate.workspaceId,
            connectionId: candidate.connectionId,
            purpose: "inbound_verify",
            secretId: candidate.secretId,
          },
        );
        if (!opened.ok) {
          options?.onDecryptError?.({
            keyId: opened.error.keyId,
            connectionId: candidate.connectionId,
            secretId: candidate.secretId,
          });
          continue;
        }
        decrypted.push({
          provider: candidate.provider,
          connectionId: candidate.connectionId,
          workspaceId: candidate.workspaceId,
          signingSecret: formatSigningSecret(opened.value),
          principal: candidate.principal,
        });
      }

      if (decrypted.length === 0) {
        return {
          status: "unavailable",
          reason: "webhook signing secret unavailable",
        };
      }

      return { status: "found", candidates: decrypted };
    },
  };
}

type BoundedBodyResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly kind: "too_large" | "aborted" };

async function readBoundedUtf8Body(
  request: Request,
  maxBytes: number,
): Promise<BoundedBodyResult> {
  if (request.signal.aborted) {
    return { ok: false, kind: "aborted" };
  }
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && /^\d+$/.test(declaredLength.trim())) {
    const parsedLength = Number.parseInt(declaredLength.trim(), 10);
    if (!Number.isSafeInteger(parsedLength) || parsedLength > maxBytes) {
      return { ok: false, kind: "too_large" };
    }
  }
  if (request.body === null) {
    return { ok: true, text: "" };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const onAbort = (): void => {
    void reader.cancel().catch(() => undefined);
  };
  request.signal.addEventListener("abort", onAbort, { once: true });

  try {
    for (;;) {
      if (request.signal.aborted) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, kind: "aborted" };
      }
      const step = await reader.read();
      if (step.done) break;
      const chunk = step.value;
      totalBytes += chunk.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, kind: "too_large" };
      }
      chunks.push(chunk);
    }
    if (request.signal.aborted) {
      return { ok: false, kind: "aborted" };
    }
    return { ok: true, text: Buffer.concat(chunks).toString("utf8") };
  } catch {
    await reader.cancel().catch(() => undefined);
    return { ok: false, kind: "aborted" };
  } finally {
    request.signal.removeEventListener("abort", onAbort);
  }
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
  signingSecrets: readonly string[],
): ApiErrorSpec {
  const safeReason = redactSecrets(error.reason, signingSecrets);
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
  provider: WebhookProvider | undefined,
  connectionId: string,
  deps: WebhookRouteDeps,
): Promise<Response> {
  c.header("Cache-Control", "no-store");
  const maxBodyBytes = deps.maxBodyBytes ?? MAX_WEBHOOK_BODY_BYTES;

  if (c.req.raw.signal.aborted) {
    return c.json(
      {
        error: {
          code: "INVALID_INPUT",
          message: "webhook request aborted",
        },
      },
      400,
    );
  }

  const declaredLength = c.req.raw.headers.get("content-length");
  if (declaredLength !== null && /^\d+$/.test(declaredLength.trim())) {
    const parsedLength = Number.parseInt(declaredLength.trim(), 10);
    if (!Number.isSafeInteger(parsedLength) || parsedLength > maxBodyBytes) {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: `webhook request body exceeds ${maxBodyBytes} bytes`,
          },
        },
        413,
      );
    }
  }

  const parsedConnId = parseConnectionId(connectionId);
  if (!parsedConnId.ok) {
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

  const bodyResult = await readBoundedUtf8Body(c.req.raw, maxBodyBytes);
  if (!bodyResult.ok) {
    if (bodyResult.kind === "too_large") {
      return c.json(
        {
          error: {
            code: "INVALID_INPUT",
            message: `webhook request body exceeds ${maxBodyBytes} bytes`,
          },
        },
        413,
      );
    }
    return c.json(
      {
        error: {
          code: "INVALID_INPUT",
          message: "unable to read webhook request body",
        },
      },
      400,
    );
  }

  const resolved = await deps.registry.resolveCandidates(
    provider,
    parsedConnId.value,
  );
  if (resolved.status === "not_found") {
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
  if (resolved.status === "unavailable") {
    return c.json(
      {
        error: {
          code: "STORAGE_UNAVAILABLE",
          message: resolved.reason,
        },
      },
      503,
    );
  }

  const rawBody = bodyResult.text;
  const nowMs = (deps.now ?? (() => new Date()))().getTime();
  const candidateSecrets = resolved.candidates.map(
    (candidate) => candidate.signingSecret,
  );

  let matchedBinding: WebhookBinding | undefined;
  let matchedVerified: VerifiedProviderWebhook | undefined;
  let lastError: WebhookVerificationError = {
    _tag: "InvalidSignature",
    reason: "webhook signature verification failed",
  };

  for (const candidate of resolved.candidates) {
    const verified = verifyForProvider(candidate.provider, {
      headers: c.req.raw.headers,
      rawBody,
      target: {
        provider: candidate.provider,
        connectionId: candidate.connectionId,
        workspaceId: candidate.workspaceId,
        signingSecret: candidate.signingSecret,
      },
      nowMs,
    });
    if (verified.ok) {
      matchedBinding = candidate;
      matchedVerified = verified.value;
      break;
    }
    lastError = verified.error;
    if (verified.error._tag !== "InvalidSignature") {
      break;
    }
  }

  if (matchedBinding === undefined || matchedVerified === undefined) {
    const spec = mapWebhookErrorToApiError(lastError, candidateSecrets);
    return c.json({ error: toApiErrorDto(spec) }, spec.httpStatus);
  }

  if (c.req.raw.signal.aborted) {
    return c.json(
      {
        error: {
          code: "INVALID_INPUT",
          message: "webhook request aborted",
        },
      },
      400,
    );
  }

  const scopeKey = `${matchedBinding.provider}:${matchedBinding.workspaceId}:${matchedBinding.connectionId}`;
  const replayTtlSeconds =
    deps.replayTtlSeconds ?? DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS;
  const alreadyRecorded = await deps.replayStore.has(
    scopeKey,
    matchedVerified.eventId,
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
    matchedBinding.principal,
    matchedVerified.sendInput,
    {
      signal: c.req.raw.signal,
      webhookEvent: {
        provider: matchedBinding.provider,
        connectionId: matchedBinding.connectionId,
        eventId: matchedVerified.eventId,
      },
    },
  );

  if (result.ok) {
    await deps.replayStore.claim(
      scopeKey,
      matchedVerified.eventId,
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
      matchedVerified.eventId,
      replayTtlSeconds,
      nowMs,
    );
  }

  const spec = mapDomainFailureToApiError(result.error);
  return c.json(
    {
      error: {
        code: spec.code,
        message: redactSecrets(spec.message, candidateSecrets),
      },
    },
    spec.httpStatus,
  );
}
