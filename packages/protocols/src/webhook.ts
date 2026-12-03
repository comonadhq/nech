import { createHmac, timingSafeEqual } from "node:crypto";
import type { SendMessageInput } from "@nech/domain";
import { redactSecrets } from "@nech/runtime";

export type WebhookProvider = "chatgpt" | "grok";

export interface BoundWebhookTarget {
  readonly provider: WebhookProvider;
  readonly connectionId: string;
  readonly workspaceId: string;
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

export type WebhookResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: WebhookVerificationError };

export interface VerifiedProviderWebhook {
  readonly provider: WebhookProvider;
  readonly eventId: string;
  readonly timestampSec: number;
  readonly connectionId: string;
  readonly workspaceId: string;
  readonly sendInput: SendMessageInput;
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

function decodeSigningKey(secret: string): Buffer {
  const trimmed = secret.trim();
  if (trimmed.startsWith("whsec_")) {
    return Buffer.from(trimmed.slice("whsec_".length), "base64");
  }
  return Buffer.from(trimmed, "utf8");
}

function computeV1Digest(
  secret: string,
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): Buffer {
  const key = decodeSigningKey(secret);
  return createHmac("sha256", key)
    .update(`${webhookId}.${timestampSec}.${rawBody}`, "utf8")
    .digest();
}

export function signStandardWebhook(
  secret: string,
  webhookId: string,
  timestampSec: number,
  rawBody: string,
): string {
  const digest = computeV1Digest(secret, webhookId, timestampSec, rawBody);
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
): WebhookResult<VerifiedWebhookHeaders> {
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
    signingSecret,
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
    if (!/^[A-Za-z0-9+/=]+$/.test(encoded)) continue;
    const providedDigest = Buffer.from(encoded, "base64");
    if (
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
