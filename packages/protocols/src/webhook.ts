import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import {
  parseConnectionId,
  parseConversationId,
  parseWorkspaceId,
  type ConnectionId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import type { SendMessageInputDto } from "@nech/contracts";
import { isRecord, redactSecrets } from "@nech/runtime";

export type WebhookProvider = "chatgpt" | "grok";

export interface BoundWebhookTarget {
  readonly provider: WebhookProvider;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly signingSecret: string;
}

export type WebhookVerificationError =
  | { readonly _tag: "MissingHeaders"; readonly reason: string }
  | { readonly _tag: "InvalidTimestamp"; readonly reason: string }
  | { readonly _tag: "StaleTimestamp"; readonly reason: string }
  | { readonly _tag: "InvalidSignature"; readonly reason: string }
  | { readonly _tag: "MalformedPayload"; readonly reason: string }
  | { readonly _tag: "ConnectionMismatch"; readonly reason: string }
  | { readonly _tag: "DuplicateEvent"; readonly reason: string };

export interface VerifiedProviderWebhook {
  readonly provider: WebhookProvider;
  readonly eventId: string;
  readonly timestampSec: number;
  readonly connectionId: ConnectionId;
  readonly workspaceId: WorkspaceId;
  readonly sendInput: SendMessageInputDto;
}

export interface VerifyWebhookParams {
  readonly headers: Headers;
  readonly rawBody: string;
  readonly target: BoundWebhookTarget;
  readonly nowMs?: number | undefined;
  readonly toleranceSeconds?: number | undefined;
}

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;
export const DEFAULT_WEBHOOK_REPLAY_TTL_SECONDS = 600;
export const MAX_WEBHOOK_EVENT_ID_LENGTH = 240;
export const MIN_WEBHOOK_SECRET_BYTES = 16;

const EXPECTED_EVENT_KEYS: ReadonlySet<string> = new Set([
  "eventId",
  "eventType",
  "connectionId",
  "workspaceId",
  "conversationId",
  "text",
]);

const STRICT_BASE64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function decodeBase64Strict(encoded: string): Buffer | undefined {
  if (encoded.length === 0 || !STRICT_BASE64_PATTERN.test(encoded)) {
    return undefined;
  }
  const decoded = Buffer.from(encoded, "base64");
  if (decoded.toString("base64") !== encoded) {
    return undefined;
  }
  return decoded;
}

function decodeSigningKey(secret: string): Result<Buffer, string> {
  const trimmed = secret.trim();
  if (trimmed === "") {
    return { ok: false, error: "webhook signing secret is empty" };
  }
  let key: Buffer;
  if (trimmed.startsWith("whsec_")) {
    const decoded = decodeBase64Strict(trimmed.slice("whsec_".length));
    if (decoded === undefined) {
      return {
        ok: false,
        error: "webhook signing secret has invalid base64 payload",
      };
    }
    key = decoded;
  } else {
    key = Buffer.from(trimmed, "utf8");
  }
  if (key.length < MIN_WEBHOOK_SECRET_BYTES) {
    return {
      ok: false,
      error: `webhook signing key must be at least ${MIN_WEBHOOK_SECRET_BYTES} bytes`,
    };
  }
  return { ok: true, value: key };
}

export function isValidWebhookSigningSecret(secret: string): boolean {
  return decodeSigningKey(secret).ok;
}

export function deriveWebhookIdempotencyKey(
  provider: WebhookProvider,
  connectionId: ConnectionId,
  eventId: string,
): string {
  const digest = createHash("sha256").update(eventId, "utf8").digest("hex");
  return `webhook:${provider}:${connectionId}:${digest}`;
}

function computeV1Digest(
  key: Buffer,
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): Buffer {
  return createHmac("sha256", key)
    .update(`${webhookId}.${timestampSec}.${rawBody}`, "utf8")
    .digest();
}

export interface OutboundWebhookHeaders {
  readonly "webhook-id": string;
  readonly "webhook-timestamp": string;
  readonly "webhook-signature": string;
}

export function signOutboundWebhook(
  keys: readonly [Buffer, ...Buffer[]],
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): OutboundWebhookHeaders {
  const trimmedId = webhookId.trim();
  if (
    trimmedId.length === 0 ||
    trimmedId.length > MAX_WEBHOOK_EVENT_ID_LENGTH
  ) {
    throw new Error(
      `webhook-id must be between 1 and ${String(MAX_WEBHOOK_EVENT_ID_LENGTH)} characters`,
    );
  }
  if (!Number.isSafeInteger(timestampSec) || timestampSec <= 0) {
    throw new Error("webhook-timestamp must be a positive unix integer");
  }
  const signatures: string[] = [];
  for (const key of keys) {
    if (key.length < MIN_WEBHOOK_SECRET_BYTES) {
      throw new Error(
        `webhook signing key must be at least ${String(MIN_WEBHOOK_SECRET_BYTES)} bytes`,
      );
    }
    const digest = computeV1Digest(key, trimmedId, timestampSec, rawBody);
    signatures.push(`v1,${digest.toString("base64")}`);
  }
  return {
    "webhook-id": trimmedId,
    "webhook-timestamp": String(timestampSec),
    "webhook-signature": signatures.join(" "),
  };
}

export function signStandardWebhook(
  secret: string,
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): string {
  const decoded = decodeSigningKey(secret);
  if (!decoded.ok) {
    throw new Error(decoded.error);
  }
  const digest = computeV1Digest(
    decoded.value,
    webhookId,
    timestampSec,
    rawBody,
  );
  return `v1,${digest.toString("base64")}`;
}

export interface VerifiedWebhookHeaders {
  readonly webhookId: string;
  readonly timestampSec: number;
}

export function verifyStandardWebhookHeaders(
  headers: Headers,
  rawBody: string,
  signingSecret: string,
  nowMs: number = Date.now(),
  toleranceSeconds: number = DEFAULT_WEBHOOK_TOLERANCE_SECONDS,
): Result<VerifiedWebhookHeaders, WebhookVerificationError> {
  const decodedKey = decodeSigningKey(signingSecret);
  if (!decodedKey.ok) {
    return {
      ok: false,
      error: {
        _tag: "InvalidSignature",
        reason: "webhook signing key is not configured",
      },
    };
  }

  const webhookId = headers.get("webhook-id")?.trim() ?? "";
  const rawTimestamp = headers.get("webhook-timestamp")?.trim() ?? "";
  const rawSignature = headers.get("webhook-signature")?.trim() ?? "";

  if (webhookId === "" || rawTimestamp === "" || rawSignature === "") {
    return {
      ok: false,
      error: {
        _tag: "MissingHeaders",
        reason: "missing required standard webhook headers",
      },
    };
  }

  if (webhookId.length > MAX_WEBHOOK_EVENT_ID_LENGTH) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: `webhook-id exceeds ${MAX_WEBHOOK_EVENT_ID_LENGTH} characters`,
      },
    };
  }

  if (!/^\d+$/.test(rawTimestamp)) {
    return {
      ok: false,
      error: {
        _tag: "InvalidTimestamp",
        reason: "webhook-timestamp must be unix seconds",
      },
    };
  }

  const timestampSec = Number.parseInt(rawTimestamp, 10);
  if (!Number.isSafeInteger(timestampSec) || timestampSec <= 0) {
    return {
      ok: false,
      error: {
        _tag: "InvalidTimestamp",
        reason: "invalid webhook timestamp value",
      },
    };
  }

  const nowSec = Math.floor(nowMs / 1000);
  if (Math.abs(nowSec - timestampSec) > toleranceSeconds) {
    return {
      ok: false,
      error: {
        _tag: "StaleTimestamp",
        reason: "webhook timestamp outside allowed tolerance window",
      },
    };
  }

  const expectedDigest = computeV1Digest(
    decodedKey.value,
    webhookId,
    timestampSec,
    rawBody,
  );

  const candidates = rawSignature
    .split(/\s+/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.startsWith("v1,"));

  let matched = false;
  for (const candidate of candidates) {
    const encoded = candidate.slice("v1,".length);
    const providedDigest = decodeBase64Strict(encoded);
    if (
      providedDigest !== undefined &&
      providedDigest.length === expectedDigest.length &&
      timingSafeEqual(providedDigest, expectedDigest)
    ) {
      matched = true;
      break;
    }
  }

  if (!matched) {
    return {
      ok: false,
      error: {
        _tag: "InvalidSignature",
        reason: redactSecrets("webhook signature verification failed", [
          signingSecret,
        ]),
      },
    };
  }

  return {
    ok: true,
    value: {
      webhookId,
      timestampSec,
    },
  };
}

export function verifyBoundProviderWebhook(
  params: VerifyWebhookParams,
  expectedProvider: WebhookProvider,
  expectedEventType: "mcp.message.created" | "grok.message.received",
): Result<VerifiedProviderWebhook, WebhookVerificationError> {
  if (params.target.provider !== expectedProvider) {
    return {
      ok: false,
      error: {
        _tag: "ConnectionMismatch",
        reason: "webhook target provider mismatch",
      },
    };
  }

  const headerCheck = verifyStandardWebhookHeaders(
    params.headers,
    params.rawBody,
    params.target.signingSecret,
    params.nowMs,
    params.toleranceSeconds,
  );
  if (!headerCheck.ok) return headerCheck;

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(params.rawBody);
  } catch {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: "malformed webhook JSON body",
      },
    };
  }

  if (!isRecord(parsedBody)) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: "webhook payload must be a JSON object",
      },
    };
  }

  for (const key of Object.keys(parsedBody)) {
    if (!EXPECTED_EVENT_KEYS.has(key)) {
      return {
        ok: false,
        error: {
          _tag: "MalformedPayload",
          reason: "unexpected property in webhook payload",
        },
      };
    }
  }

  const rawEventId = parsedBody.eventId;
  const rawEventType = parsedBody.eventType;
  const rawConnectionId = parsedBody.connectionId;
  const rawWorkspaceId = parsedBody.workspaceId;
  const rawConversationId = parsedBody.conversationId;
  const rawText = parsedBody.text;

  if (
    typeof rawEventId !== "string" ||
    rawEventId.trim().length === 0 ||
    rawEventId.length > MAX_WEBHOOK_EVENT_ID_LENGTH
  ) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: `eventId must be 1 to ${MAX_WEBHOOK_EVENT_ID_LENGTH} non-empty characters`,
      },
    };
  }

  if (rawEventType !== expectedEventType) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: `expected eventType ${expectedEventType}`,
      },
    };
  }

  if (
    typeof rawConnectionId !== "string" ||
    typeof rawWorkspaceId !== "string" ||
    typeof rawConversationId !== "string"
  ) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: "missing webhook UUID identifiers",
      },
    };
  }

  const parsedConnection = parseConnectionId(rawConnectionId);
  const parsedWorkspace = parseWorkspaceId(rawWorkspaceId);
  const parsedConversation = parseConversationId(rawConversationId);
  if (!parsedConnection.ok || !parsedWorkspace.ok || !parsedConversation.ok) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: "invalid webhook UUID identifiers",
      },
    };
  }

  if (
    typeof rawText !== "string" ||
    rawText.length === 0 ||
    rawText.length > 16000
  ) {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: "text must be between 1 and 16000 characters",
      },
    };
  }

  if (rawEventId !== headerCheck.value.webhookId) {
    return {
      ok: false,
      error: {
        _tag: "ConnectionMismatch",
        reason: "webhook eventId does not match webhook-id header",
      },
    };
  }

  if (
    parsedConnection.value !== params.target.connectionId ||
    parsedWorkspace.value !== params.target.workspaceId
  ) {
    return {
      ok: false,
      error: {
        _tag: "ConnectionMismatch",
        reason: "webhook connection or workspace binding mismatch",
      },
    };
  }

  return {
    ok: true,
    value: {
      provider: expectedProvider,
      eventId: rawEventId,
      timestampSec: headerCheck.value.timestampSec,
      connectionId: params.target.connectionId,
      workspaceId: params.target.workspaceId,
      sendInput: {
        conversationId: parsedConversation.value,
        idempotencyKey: deriveWebhookIdempotencyKey(
          expectedProvider,
          params.target.connectionId,
          rawEventId,
        ),
        blocks: [{ type: "text", text: rawText }],
      },
    },
  };
}
