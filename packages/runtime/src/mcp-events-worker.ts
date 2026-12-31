import {
  authorizeWorkerOutbox,
  type DeliveryWorkerPrincipal,
  type OutboxId,
  type SecretCipher,
  type WorkspaceId,
} from "@nech/auth";
import {
  claimMcpEventDelivery,
  completeMcpEventDelivery,
  createPgCredentialLookupStore,
  expandMcpEventsOutbox,
  listDueMcpEventDeliveriesForOutbox,
  listDueMcpEventDeliveriesForWorker,
  listUnexpandedMcpOutboxForWorker,
  type ClaimedMcpEventDelivery,
  type RlsDb,
} from "@nech/db";
import {
  classifyMcpDeliveryOutcome,
  DeliveryFailed,
  selectMcpSigningSecretSlots,
  serializeMcpEventEnvelope,
  type DeliveryReceipt,
  type McpDeliveryHttpOutcome,
} from "@nech/domain";
import { Effect } from "effect";
import type {
  OutboundWebhookSigner,
  PinnedDeliveryTransport,
} from "./delivery-sender";
import {
  deliverToStoredDestination,
  type EgressFailure,
  type ResolveDestinationOptions,
  type SendPinnedOptions,
} from "./egress";
import { isRecord, redactDestinationUrl, redactSecrets } from "./redaction";

export interface McpEventDeliverySenderDeps {
  readonly workspaceId: WorkspaceId;
  readonly cipher: SecretCipher;
  readonly sign: OutboundWebhookSigner;
  readonly deliver?: PinnedDeliveryTransport | undefined;
  readonly egressOptions?:
    (ResolveDestinationOptions & SendPinnedOptions) | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export interface McpEventsWorkerDeps {
  readonly cipher: SecretCipher;
  readonly sign: OutboundWebhookSigner;
  readonly deliver?: PinnedDeliveryTransport | undefined;
  readonly egressOptions?:
    (ResolveDestinationOptions & SendPinnedOptions) | undefined;
  readonly nowMs?: (() => number) | undefined;
  readonly leaseSeconds?: number | undefined;
  readonly onWarning?: ((message: string) => void) | undefined;
}

export interface McpEventOutboxResult {
  readonly expanded: number;
  readonly sent: number;
  readonly retried: number;
  readonly deadLettered: number;
  readonly stale: number;
}

export interface McpEventsSweepResult {
  readonly expandedOutboxCount: number;
  readonly insertedDeliveries: number;
  readonly sent: number;
  readonly retried: number;
  readonly deadLettered: number;
  readonly stale: number;
}

export function extractMessageTextFromBlocks(blocks: unknown): string {
  if (!Array.isArray(blocks)) return "";
  const parts: string[] = [];
  for (const item of blocks) {
    if (!isRecord(item) || typeof item.type !== "string") continue;
    switch (item.type) {
      case "text":
        if (typeof item.text === "string" && item.text.length > 0) {
          parts.push(item.text);
        }
        break;
      case "code":
        if (typeof item.code === "string" && item.code.length > 0) {
          parts.push(item.code);
        }
        break;
      case "artefact_ref":
        if (typeof item.artefactId === "string") {
          parts.push(`[artefact:${item.artefactId}]`);
        }
        break;
      case "handoff_ref":
        if (typeof item.handoffId === "string") {
          parts.push(`[handoff:${item.handoffId}]`);
        }
        break;
      case "knowledge_ref":
        if (typeof item.knowledgeRequestId === "string") {
          parts.push(`[knowledge:${item.knowledgeRequestId}]`);
        }
        break;
      case "approval_request":
        if (typeof item.reason === "string" && item.reason.length > 0) {
          parts.push(item.reason);
        }
        break;
      case "approval_response":
        if (typeof item.note === "string" && item.note.length > 0) {
          parts.push(item.note);
        }
        break;
      default:
        break;
    }
  }
  return parts.join("\n");
}

function mapMcpEgressFailure(error: EgressFailure): McpDeliveryHttpOutcome {
  switch (error._tag) {
    case "ResponseBodyTooLarge":
      if (
        error.status !== undefined &&
        error.status >= 200 &&
        error.status < 300
      ) {
        return {
          kind: "http_response",
          status: error.status,
          responseBodyTruncated: true,
        };
      }
      return { kind: "http_response", status: error.status ?? 502 };
    case "RedirectRefused":
      return { kind: "redirect_refused" };
    case "DestinationRejected":
      return { kind: "destination_rejected" };
    case "EgressTimeout":
      return { kind: "timeout" };
    case "EgressDnsError":
      return { kind: "network_error", reason: `dns_${error.phase}` };
    case "EgressTransportError":
      return { kind: "network_error", reason: "transport_error" };
    default: {
      const unhandled: never = error;
      return unhandled;
    }
  }
}

export function deliverMcpEvent(
  delivery: ClaimedMcpEventDelivery,
  deps: McpEventDeliverySenderDeps,
): Effect.Effect<DeliveryReceipt, DeliveryFailed> {
  return Effect.gen(function* () {
    const readNow = deps.nowMs ?? (() => Date.now());
    const nowMs = readNow();

    const openedCurrent = deps.cipher.openMcpEventSecret(
      delivery.secretEnvelope,
      {
        workspaceId: deps.workspaceId,
        subscriptionId: delivery.subscriptionId,
        slot: "current",
      },
    );
    if (!openedCurrent.ok) {
      deps.onWarning?.(
        redactSecrets(
          `MCP event current secret open failed for delivery=${delivery.deliveryId} subscription=${delivery.subscriptionId} destination=${redactDestinationUrl(delivery.callbackUrl)}: ${openedCurrent.error.reason}`,
        ),
      );
      return {
        outcome: "dead_letter" as const,
        revokeSubscription: false,
        reason: "secret_unreadable",
        nextRetryAtMs: null,
      };
    }

    let openedPrev: Uint8Array | null = null;
    if (
      delivery.prevSecretEnvelope !== null &&
      delivery.prevOverlapUntil !== null &&
      nowMs < delivery.prevOverlapUntil.getTime()
    ) {
      const prevRes = deps.cipher.openMcpEventSecret(
        delivery.prevSecretEnvelope,
        {
          workspaceId: deps.workspaceId,
          subscriptionId: delivery.subscriptionId,
          slot: "previous",
        },
      );
      if (prevRes.ok) {
        openedPrev = prevRes.value;
      } else {
        deps.onWarning?.(
          redactSecrets(
            `MCP event previous secret unreadable during overlap for delivery=${delivery.deliveryId} subscription=${delivery.subscriptionId}; signing with current secret only: ${prevRes.error.reason}`,
          ),
        );
      }
    }

    const activeKeys = selectMcpSigningSecretSlots({
      currentSecret: openedCurrent.value,
      prevSecret: openedPrev,
      overlapUntilMs:
        delivery.prevOverlapUntil === null
          ? null
          : delivery.prevOverlapUntil.getTime(),
      nowMs,
    });
    const [primaryKey, ...restKeys] = activeKeys;
    if (primaryKey === undefined) {
      return yield* Effect.fail(
        new DeliveryFailed({
          reason: "secret_unreadable",
          retryable: false,
        }),
      );
    }

    const envelope = serializeMcpEventEnvelope({
      eventId: delivery.eventId,
      name: delivery.eventName,
      timestamp: new Date(nowMs).toISOString(),
      payloadMode: delivery.payloadMode,
      workspaceId: deps.workspaceId,
      conversationId: delivery.conversationId,
      messageId: delivery.messageId,
      sequence: delivery.messageSequence,
      threadRootMessageId: delivery.threadRootMessageId,
      authorParticipantId: delivery.senderParticipantId,
      createdAt: delivery.messagePostedAt.toISOString(),
      requestId: delivery.requestId,
      handoffId: delivery.handoffId,
      knowledgeRequestId: delivery.knowledgeRequestId,
      approvalId: delivery.approvalId,
      text:
        delivery.payloadMode === "full"
          ? extractMessageTextFromBlocks(delivery.messageBlocks)
          : undefined,
    });

    const timestampSec = Math.max(1, Math.floor(nowMs / 1000));
    const keyBuffers: [Buffer, ...Buffer[]] = [
      Buffer.from(primaryKey),
      ...restKeys.map((k) => Buffer.from(k)),
    ];
    let signedHeaders: ReturnType<OutboundWebhookSigner>;
    try {
      signedHeaders = deps.sign(
        keyBuffers,
        delivery.eventId,
        timestampSec,
        envelope.body,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      deps.onWarning?.(
        redactSecrets(
          `MCP event signing failed for delivery=${delivery.deliveryId}: ${msg}`,
          keyBuffers.map((buf) => buf.toString("base64")),
        ),
      );
      return {
        outcome: "dead_letter" as const,
        revokeSubscription: false,
        reason: "secret_unreadable",
        nextRetryAtMs: null,
      };
    }

    const transport = deps.deliver ?? deliverToStoredDestination;
    const httpOutcome = yield* transport(
      delivery.callbackUrl,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "webhook-id": signedHeaders["webhook-id"],
          "webhook-timestamp": signedHeaders["webhook-timestamp"],
          "webhook-signature": signedHeaders["webhook-signature"],
          "X-MCP-Subscription-Id": delivery.subscriptionId,
        },
        body: envelope.body,
      },
      deps.egressOptions,
    ).pipe(
      Effect.map((response): McpDeliveryHttpOutcome => ({
        kind: "http_response",
        status: response.status,
      })),
      Effect.catch((error) => Effect.succeed(mapMcpEgressFailure(error))),
    );

    const classified = classifyMcpDeliveryOutcome({
      outcome: httpOutcome,
      attemptCount: delivery.attemptCount,
      nowMs: readNow(),
      expiresAtMs: delivery.expiresAt.getTime(),
    });
    switch (classified._tag) {
      case "sent":
        return {
          outcome: "sent" as const,
          revokeSubscription: false,
          reason: "sent",
          nextRetryAtMs: null,
        };
      case "retry":
        return {
          outcome: "retry" as const,
          revokeSubscription: false,
          reason: classified.reason,
          nextRetryAtMs: classified.nextRetryAtMs,
        };
      case "dead_letter":
        return {
          outcome: "dead_letter" as const,
          revokeSubscription: classified.revokeSubscription,
          reason: classified.reason,
          nextRetryAtMs: null,
        };
      default: {
        const unhandled: never = classified;
        return unhandled;
      }
    }
  });
}

export async function processMcpEventDelivery(
  workerDb: RlsDb,
  principal: DeliveryWorkerPrincipal,
  deliveryId: string,
  deps: McpEventsWorkerDeps,
): Promise<"sent" | "retry" | "dead_letter" | "stale" | "skipped"> {
  const claimed = await claimMcpEventDelivery(
    workerDb,
    principal,
    deliveryId,
    deps.leaseSeconds ?? 60,
  );
  if (!claimed.ok) {
    deps.onWarning?.(
      redactSecrets(
        `MCP event claim failed for delivery=${deliveryId}: ${claimed.error.reason}`,
      ),
    );
    return "skipped";
  }
  const outcome = claimed.value;
  switch (outcome.kind) {
    case "unavailable":
    case "not_due":
    case "forbidden":
      return "skipped";
    case "dead_lettered":
      return "dead_letter";
    case "claimed": {
      const delivery = outcome.delivery;
      const receipt = await Effect.runPromise(
        deliverMcpEvent(delivery, {
          workspaceId: principal.workspaceId,
          cipher: deps.cipher,
          sign: deps.sign,
          deliver: deps.deliver,
          egressOptions: deps.egressOptions,
          nowMs: deps.nowMs,
          onWarning: deps.onWarning,
        }),
      ).catch((error): DeliveryReceipt => ({
        outcome: "dead_letter",
        revokeSubscription: false,
        reason: redactSecrets(
          error instanceof Error ? error.message : String(error),
        ),
        nextRetryAtMs: null,
      }));

      const completed = await completeMcpEventDelivery(workerDb, principal, {
        deliveryId: delivery.deliveryId,
        leaseToken: delivery.leaseToken,
        result: receipt.outcome,
        error: receipt.outcome === "sent" ? null : receipt.reason,
        nextAttemptAt:
          receipt.nextRetryAtMs === null
            ? null
            : new Date(receipt.nextRetryAtMs),
        revokeSubscription: receipt.revokeSubscription,
        expectedGeneration: delivery.subscriptionGeneration,
      });
      if (!completed.ok) {
        deps.onWarning?.(
          redactSecrets(
            `MCP event complete failed for delivery=${delivery.deliveryId}: ${completed.error.reason}`,
          ),
        );
        return "skipped";
      }
      if (completed.value.kind !== "ok") {
        return "stale";
      }
      return receipt.outcome;
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}

export async function expandAndDeliverMcpEventsForOutbox(
  workerDb: RlsDb,
  workspaceId: WorkspaceId,
  outboxId: OutboxId,
  deps: McpEventsWorkerDeps,
): Promise<McpEventOutboxResult> {
  const result = {
    expanded: 0,
    sent: 0,
    retried: 0,
    deadLettered: 0,
    stale: 0,
  };
  const lookupStore = createPgCredentialLookupStore(workerDb);
  const auth = await authorizeWorkerOutbox(lookupStore, workspaceId, outboxId);
  if (!auth.ok) {
    return result;
  }
  const principal = auth.value;
  const expanded = await expandMcpEventsOutbox(workerDb, principal, outboxId);
  if (expanded.ok && expanded.value.kind === "expanded") {
    result.expanded = expanded.value.insertedCount;
  }
  const due = await listDueMcpEventDeliveriesForOutbox(workerDb, principal);
  if (!due.ok) {
    deps.onWarning?.(
      redactSecrets(
        `MCP event outbox due list failed for outbox=${outboxId}: ${due.error.reason}`,
      ),
    );
    return result;
  }
  for (const deliveryId of due.value) {
    const step = await processMcpEventDelivery(
      workerDb,
      principal,
      deliveryId,
      deps,
    );
    switch (step) {
      case "sent":
        result.sent += 1;
        break;
      case "retry":
        result.retried += 1;
        break;
      case "dead_letter":
        result.deadLettered += 1;
        break;
      case "stale":
        result.stale += 1;
        break;
      case "skipped":
        break;
      default: {
        const unhandled: never = step;
        return unhandled;
      }
    }
  }
  return result;
}

export async function runMcpEventsSweep(
  workerDb: RlsDb,
  deps: McpEventsWorkerDeps,
  options?: { readonly limit?: number | undefined },
): Promise<McpEventsSweepResult> {
  const limit = options?.limit ?? 100;
  const stats = {
    expandedOutboxCount: 0,
    insertedDeliveries: 0,
    sent: 0,
    retried: 0,
    deadLettered: 0,
    stale: 0,
  };
  const lookupStore = createPgCredentialLookupStore(workerDb);

  const unexpanded = await listUnexpandedMcpOutboxForWorker(workerDb, limit);
  if (unexpanded.ok) {
    for (const target of unexpanded.value) {
      const auth = await authorizeWorkerOutbox(
        lookupStore,
        target.workspaceId,
        target.outboxId,
      );
      if (!auth.ok) continue;
      const expanded = await expandMcpEventsOutbox(
        workerDb,
        auth.value,
        target.outboxId,
      );
      if (expanded.ok && expanded.value.kind === "expanded") {
        stats.expandedOutboxCount += 1;
        stats.insertedDeliveries += expanded.value.insertedCount;
      }
    }
  } else {
    deps.onWarning?.(
      redactSecrets(
        `MCP events unexpanded sweep list failed: ${unexpanded.error.reason}`,
      ),
    );
  }

  const dueDeliveries = await listDueMcpEventDeliveriesForWorker(
    workerDb,
    limit,
  );
  if (dueDeliveries.ok) {
    for (const target of dueDeliveries.value) {
      const auth = await authorizeWorkerOutbox(
        lookupStore,
        target.workspaceId,
        target.outboxEventId,
      );
      if (!auth.ok) continue;
      const step = await processMcpEventDelivery(
        workerDb,
        auth.value,
        target.deliveryId,
        deps,
      );
      switch (step) {
        case "sent":
          stats.sent += 1;
          break;
        case "retry":
          stats.retried += 1;
          break;
        case "dead_letter":
          stats.deadLettered += 1;
          break;
        case "stale":
          stats.stale += 1;
          break;
        case "skipped":
          break;
        default: {
          const unhandled: never = step;
          return unhandled;
        }
      }
    }
  } else {
    deps.onWarning?.(
      redactSecrets(
        `MCP events due delivery sweep list failed: ${dueDeliveries.error.reason}`,
      ),
    );
  }

  return stats;
}
