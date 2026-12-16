import type {
  ConnectionId,
  DeliveryId,
  SecretCipher,
  WorkspaceId,
} from "@nech/auth";
import {
  assembleConversationMessages,
  type PointerDeliveryPayloadRecord,
  type DeliveryPayloadRecord,
  type ConnectionTransport,
  type OutboundSignEnvelopeRecord,
} from "@nech/db";
import {
  buildOutboundA2aEnvelope,
  MessageAppendedWebhookSchema,
  encodePointerBody,
  toPointerDeliveryRecord,
  toPointerWakeWebhookPayload,
  type PointerWakeBody,
  toMessageAppendedWebhookPayload,
  type DeliveryAttemptOutcome,
} from "@nech/domain";
import { Effect, Schema } from "effect";
import {
  DEFAULT_DNS_TIMEOUT_MS,
  DEFAULT_MAX_EGRESS_RESPONSE_BYTES,
  DEFAULT_EGRESS_SOCKET_TIMEOUT_MS,
  DEFAULT_EGRESS_TOTAL_TIMEOUT_MS,
  deliverToStoredDestination,
  type EgressFailure,
  type PinnedHttpRequest,
  type PinnedHttpResponse,
  type ResolveDestinationOptions,
  type SendPinnedOptions,
} from "./egress";
import { redactDestinationUrl, redactSecrets } from "./redaction";

export interface OutboundWebhookSignedHeaders {
  readonly "webhook-id": string;
  readonly "webhook-timestamp": string;
  readonly "webhook-signature": string;
}

export type OutboundWebhookSigner = (
  keys: readonly [Buffer, ...Buffer[]],
  webhookId: string,
  timestampSec: number,
  rawBody: string,
) => OutboundWebhookSignedHeaders;

export type PinnedDeliveryTransport = (
  storedDestinationUrl: string,
  request: PinnedHttpRequest,
  options?: ResolveDestinationOptions & SendPinnedOptions,
) => Effect.Effect<PinnedHttpResponse, EgressFailure>;

export interface OutboundWebhookSenderDeps {
  readonly cipher: SecretCipher;
  readonly sign: OutboundWebhookSigner;
  readonly deliver?: PinnedDeliveryTransport | undefined;
  readonly egressOptions?:
    (ResolveDestinationOptions & SendPinnedOptions) | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export interface SignedWebhookSendRequest {
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly deliveryId: DeliveryId;
  readonly destinationUrl: string;
  readonly envelopes: readonly OutboundSignEnvelopeRecord[];
  readonly transport?: ConnectionTransport | undefined;
  readonly rawBody: string;
  readonly timeoutMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
}

export interface OutboundWebhookSenderAdapter {
  readonly send: (
    request: SignedWebhookSendRequest,
  ) => Effect.Effect<DeliveryAttemptOutcome>;
}

export const buildPointerWakeWebhookBody = (
  payload: PointerDeliveryPayloadRecord,
): PointerWakeBody =>
  encodePointerBody(
    toPointerWakeWebhookPayload(toPointerDeliveryRecord(payload.pointer)),
  );

export function buildDeliveryWebhookBody(
  workspaceId: WorkspaceId,
  payload: DeliveryPayloadRecord,
):
  | { readonly ok: true; readonly rawBody: string }
  | { readonly ok: false; readonly reason: string } {
  const replyStatsByRoot = new Map<
    string,
    { readonly count: number; readonly latestAt: Date | null }
  >();
  if (payload.rawMessage.threadRootMessageId === null) {
    replyStatsByRoot.set(payload.rawMessage.id, {
      count: payload.replyCount,
      latestAt: payload.latestReplyAt,
    });
  }
  const mentionsByMessage = new Map<
    string,
    DeliveryPayloadRecord["mentions"]
  >();
  mentionsByMessage.set(payload.rawMessage.id, payload.mentions);

  const assembled = assembleConversationMessages(
    [payload.rawMessage],
    replyStatsByRoot,
    mentionsByMessage,
  );
  if (!assembled.ok) {
    return { ok: false, reason: assembled.error.reason };
  }
  const message = assembled.value[0];
  if (message === undefined) {
    return { ok: false, reason: "missing assembled delivery message" };
  }

  const wirePayload = toMessageAppendedWebhookPayload({
    workspaceId,
    deliveryId: payload.deliveryId,
    connectionId: payload.connectionId,
    recipientParticipantId: payload.recipientParticipantId,
    conversation: {
      id: payload.conversationId,
      kind: payload.conversationKind,
      channelSlug: payload.channelSlug,
      channelName: payload.channelName,
    },
    message,
  });

  try {
    const validated = Schema.decodeUnknownSync(MessageAppendedWebhookSchema)(
      wirePayload,
    );
    return { ok: true, rawBody: JSON.stringify(validated) };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    return { ok: false, reason: `delivery payload validation failed: ${msg}` };
  }
}

function mapEgressFailureToOutcome(
  error: EgressFailure,
): DeliveryAttemptOutcome {
  switch (error._tag) {
    case "DestinationRejected":
      return { _tag: "DestinationRejected", reason: error.reason };
    case "EgressDnsError":
      return { _tag: "DnsFailure", phase: error.phase };
    case "RedirectRefused":
      return { _tag: "RedirectRefused", status: error.status };
    case "ResponseBodyTooLarge":
      return { _tag: "ResponseBodyTooLarge" };
    case "EgressTimeout":
      return { _tag: "Timeout", phase: error.phase };
    case "EgressTransportError":
      return { _tag: "TransportError" };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

function a2aStatus({ status, body }: PinnedHttpResponse) {
  if (status < 200 || status >= 300) return status;
  let value: unknown;
  try {
    value = JSON.parse(body.toString());
  } catch {
    return 422;
  }
  if (typeof value !== "object" || value === null) return 422;
  if ("error" in value && value.error !== null && value.error !== undefined) {
    const error = value.error;
    return typeof error === "object" &&
      error !== null &&
      "code" in error &&
      error.code === -32603
      ? 503
      : 422;
  }
  return "result" in value ? status : 422;
}
export function sendSignedWebhook(
  deps: OutboundWebhookSenderDeps,
  request: SignedWebhookSendRequest,
): Effect.Effect<DeliveryAttemptOutcome> {
  return Effect.suspend(() => {
    const readNow = deps.nowMs ?? (() => Date.now());
    const entryNowMs = readNow();
    const budgetEndMs: number | undefined = (() => {
      const fromAbsolute = request.deadlineMs;
      const fromRelative =
        request.timeoutMs !== undefined
          ? entryNowMs + request.timeoutMs
          : undefined;
      if (fromAbsolute !== undefined && fromRelative !== undefined) {
        return Math.min(fromAbsolute, fromRelative);
      }
      return fromAbsolute ?? fromRelative;
    })();
    if (
      budgetEndMs !== undefined &&
      (!Number.isFinite(budgetEndMs) || budgetEndMs <= entryNowMs)
    ) {
      return Effect.succeed<DeliveryAttemptOutcome>({
        _tag: "Timeout",
        phase: "total",
      });
    }

    if (request.envelopes.length === 0) {
      return Effect.succeed<DeliveryAttemptOutcome>({
        _tag: "MissingSigningSecret",
      });
    }

    const openedKeys: Buffer[] = [];
    for (const env of request.envelopes) {
      const opened = deps.cipher.open(
        {
          keyId: env.keyId,
          iv: env.iv,
          ciphertext: env.ciphertext,
          authTag: env.authTag,
        },
        {
          workspaceId: request.workspaceId,
          connectionId: request.connectionId,
          purpose: "outbound_sign",
          secretId: env.secretId,
        },
      );
      if (!opened.ok) {
        const redacted = redactSecrets(
          `outbound_sign secret open failed for delivery=${request.deliveryId} secret=${env.secretId} destination=${redactDestinationUrl(request.destinationUrl)}: ${opened.error.reason}`,
          [],
        );
        deps.onWarning?.(redacted);
        continue;
      }
      openedKeys.push(opened.value);
    }

    const [firstKey, ...restKeys] = openedKeys;
    if (firstKey === undefined) {
      return Effect.succeed<DeliveryAttemptOutcome>({
        _tag: "SecretUnreadable",
      });
    }

    const nowMs = readNow();
    const timestampSec = Math.max(1, Math.floor(nowMs / 1000));
    const webhookId = `dlv_${request.deliveryId}`;

    let signedHeaders: OutboundWebhookSignedHeaders;
    try {
      signedHeaders = deps.sign(
        [firstKey, ...restKeys],
        webhookId,
        timestampSec,
        request.rawBody,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      deps.onWarning?.(
        redactSecrets(
          `outbound_sign signing failed for delivery=${request.deliveryId}: ${msg}`,
          openedKeys.map((key) => key.toString("base64")),
        ),
      );
      return Effect.succeed<DeliveryAttemptOutcome>({
        _tag: "SecretUnreadable",
      });
    }

    const httpRequest: PinnedHttpRequest = {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "webhook-id": signedHeaders["webhook-id"],
        "webhook-timestamp": signedHeaders["webhook-timestamp"],
        "webhook-signature": signedHeaders["webhook-signature"],
      },
      body: request.rawBody,
    };

    const remainingBeforeNetwork =
      budgetEndMs === undefined
        ? undefined
        : Math.floor(budgetEndMs - readNow());
    if (remainingBeforeNetwork !== undefined && remainingBeforeNetwork <= 0) {
      return Effect.succeed<DeliveryAttemptOutcome>({
        _tag: "Timeout",
        phase: "total",
      });
    }

    const transport = deps.deliver ?? deliverToStoredDestination;
    const effectiveEgressOptions =
      budgetEndMs === undefined || remainingBeforeNetwork === undefined
        ? deps.egressOptions
        : {
            ...deps.egressOptions,
            deadlineMs: budgetEndMs,
            nowMs: readNow,
            timeoutMs: Math.min(
              deps.egressOptions?.timeoutMs ?? DEFAULT_DNS_TIMEOUT_MS,
              remainingBeforeNetwork,
            ),
            socketTimeoutMs: Math.min(
              deps.egressOptions?.socketTimeoutMs ??
                DEFAULT_EGRESS_SOCKET_TIMEOUT_MS,
              remainingBeforeNetwork,
            ),
            totalTimeoutMs: Math.min(
              deps.egressOptions?.totalTimeoutMs ??
                DEFAULT_EGRESS_TOTAL_TIMEOUT_MS,
              remainingBeforeNetwork,
            ),
          };

    return transport(
      request.destinationUrl,
      httpRequest,
      request.transport === "a2a"
        ? {
            ...effectiveEgressOptions,
            maxResponseBytes: Math.max(
              effectiveEgressOptions?.maxResponseBytes ??
                DEFAULT_MAX_EGRESS_RESPONSE_BYTES,
              1048576,
            ),
          }
        : effectiveEgressOptions,
    ).pipe(
      Effect.map((response): DeliveryAttemptOutcome => ({
        _tag: "HttpResponse",
        status:
          request.transport === "a2a" ? a2aStatus(response) : response.status,
      })),
      Effect.catch((error) =>
        Effect.succeed<DeliveryAttemptOutcome>(
          request.transport === "a2a" &&
            error._tag === "ResponseBodyTooLarge" &&
            error.status !== undefined &&
            error.status >= 200 &&
            error.status < 300
            ? { _tag: "HttpResponse", status: error.status }
            : mapEgressFailureToOutcome(error),
        ),
      ),
    );
  });
}

export function makeOutboundWebhookSender(
  deps: OutboundWebhookSenderDeps,
): OutboundWebhookSenderAdapter {
  return {
    send: (request) => sendSignedWebhook(deps, request),
  };
}

export function encodeDeliveryBody(
  transport: ConnectionTransport,
  record: Pick<DeliveryPayloadRecord, "deliveryId" | "conversationId">,
  frozenBody: string,
): string {
  return transport === "a2a"
    ? buildOutboundA2aEnvelope(
        record.deliveryId,
        record.conversationId,
        frozenBody,
      )
    : frozenBody;
}
