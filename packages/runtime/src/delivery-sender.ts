import type {
  ConnectionId,
  DeliveryId,
  SecretCipher,
  WorkspaceId,
} from "@nech/auth";
import {
  assembleConversationMessages,
  type DeliveryPayloadRecord,
  type OutboundSignEnvelopeRecord,
} from "@nech/db";
import {
  MessageAppendedWebhookSchema,
  parseDestinationUrl,
  toMessageAppendedWebhookPayload,
  type DeliveryAttemptOutcome,
} from "@nech/domain";
import { Effect, Schema } from "effect";
import {
  DEFAULT_DNS_TIMEOUT_MS,
  DEFAULT_EGRESS_SOCKET_TIMEOUT_MS,
  DEFAULT_EGRESS_TOTAL_TIMEOUT_MS,
  deliverToStoredDestination,
  EgressTimeout,
  resolveDestination,
  sendPinned,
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
  readonly rawBody: string;
  readonly timeoutMs?: number | undefined;
  readonly deadlineMs?: number | undefined;
}

export interface OutboundWebhookSenderAdapter {
  readonly send: (
    request: SignedWebhookSendRequest,
  ) => Effect.Effect<DeliveryAttemptOutcome>;
}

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
    readonly {
      readonly participantId: DeliveryPayloadRecord["mentions"][number]["participantId"];
      readonly displayName: string | null;
    }[]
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

    const runDelivery: Effect.Effect<PinnedHttpResponse, EgressFailure> =
      (() => {
        if (deps.deliver !== undefined) {
          const clampedOptions =
            remainingBeforeNetwork === undefined
              ? deps.egressOptions
              : {
                  ...deps.egressOptions,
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
          return deps.deliver(
            request.destinationUrl,
            httpRequest,
            clampedOptions,
          );
        }

        if (budgetEndMs === undefined || remainingBeforeNetwork === undefined) {
          return deliverToStoredDestination(
            request.destinationUrl,
            httpRequest,
            deps.egressOptions,
          );
        }

        const parsed = parseDestinationUrl(request.destinationUrl, {
          allowLoopback: deps.egressOptions?.allowLoopback,
        });
        if (!parsed.ok) {
          return Effect.fail(parsed.error);
        }
        const dnsTimeoutMs = Math.min(
          deps.egressOptions?.timeoutMs ?? DEFAULT_DNS_TIMEOUT_MS,
          remainingBeforeNetwork,
        );
        return resolveDestination(parsed.value, {
          ...deps.egressOptions,
          timeoutMs: dnsTimeoutMs,
        }).pipe(
          Effect.flatMap((pinned) => {
            const remainingForHttp = Math.floor(budgetEndMs - readNow());
            if (remainingForHttp <= 0) {
              return Effect.fail(new EgressTimeout({ phase: "total" }));
            }
            return sendPinned(pinned, httpRequest, {
              ...deps.egressOptions,
              socketTimeoutMs: Math.min(
                deps.egressOptions?.socketTimeoutMs ??
                  DEFAULT_EGRESS_SOCKET_TIMEOUT_MS,
                remainingForHttp,
              ),
              totalTimeoutMs: Math.min(
                deps.egressOptions?.totalTimeoutMs ??
                  DEFAULT_EGRESS_TOTAL_TIMEOUT_MS,
                remainingForHttp,
              ),
            });
          }),
        );
      })();

    return runDelivery.pipe(
      Effect.map((response): DeliveryAttemptOutcome => ({
        _tag: "HttpResponse",
        status: response.status,
      })),
      Effect.catch((error) => Effect.succeed(mapEgressFailureToOutcome(error))),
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
