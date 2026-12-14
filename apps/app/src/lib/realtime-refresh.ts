import type { RealtimeEvent } from "./realtime-client";
const lists = [
  "shell",
  "requests",
  "request-detail",
  "artefacts",
  "handoffs",
  "knowledge",
  "knowledge-detail",
  "memory",
  "memory-detail",
  "agents",
] as const;
export type RefreshIntent =
  (typeof lists)[number] | "thread" | "revisions" | "router";
export interface RefreshContext {
  readonly conversationId?: string | null;
  readonly threadRootMessageId?: string | null;
  readonly messageId?: string | null;
  readonly requestId?: string | null;
  readonly knowledgeRequestId?: string | null;
  readonly memoryId?: string | null;
  readonly replacementId?: string | null;
}
export function planRefresh(
  event: RealtimeEvent,
  ctx: RefreshContext,
): readonly RefreshIntent[] {
  switch (event.type) {
    case "ready":
    case "revoked":
    case "shutdown":
      return [];
    case "membership.changed":
    case "conversation.updated":
    case "resync": {
      const intents: RefreshIntent[] = [...lists];
      if (ctx.threadRootMessageId) intents.push("thread");
      if (ctx.messageId) intents.push("revisions");
      if (event.type !== "resync" || event.reason === "membership_changed")
        intents.push("router");
      return intents;
    }
    case "message.created":
    case "message.updated":
    case "message.deleted": {
      const intents: RefreshIntent[] = ["shell"];
      if (ctx.conversationId === event.conversationId) {
        if (
          ctx.threadRootMessageId &&
          (ctx.threadRootMessageId === event.messageId ||
            ctx.threadRootMessageId === event.threadRootMessageId)
        )
          intents.push("thread");
        if (ctx.messageId === event.messageId) intents.push("revisions");
      }
      return intents;
    }
    case "read_cursor.updated":
    case "channel.updated":
      return ["shell"];
    case "request.updated":
      return event.requestId === ctx.requestId
        ? ["shell", "requests", "request-detail"]
        : ["shell", "requests"];
    case "artefact.updated":
      return ["shell", "artefacts", "handoffs"];
    case "handoff.updated":
      return ["shell", "handoffs"];
    case "knowledge_request.updated":
      return event.knowledgeRequestId === ctx.knowledgeRequestId
        ? ["shell", "knowledge", "knowledge-detail"]
        : ["shell", "knowledge"];
    case "memory.updated":
      return event.memoryId === ctx.memoryId ||
        event.memoryId === ctx.replacementId
        ? ["shell", "handoffs", "memory", "memory-detail"]
        : ["shell", "handoffs", "memory"];
  }
  const unreachable: never = event;
  return unreachable;
}

export interface RefreshConsumerTarget {
  readonly intents: readonly RefreshIntent[];
  readonly handler: (matched: ReadonlySet<RefreshIntent>) => void;
  readonly context: RefreshContext;
}

export interface RefreshConsumer {
  readonly onEvent: (event: RealtimeEvent) => void;
  readonly flush: () => void;
  readonly clear: () => void;
}

function scopeKeyForIntent(
  intent: RefreshIntent,
  ctx: RefreshContext,
): string | null | undefined {
  switch (intent) {
    case "thread":
      return ctx.threadRootMessageId ?? null;
    case "revisions":
      return ctx.messageId ?? null;
    case "request-detail":
      return ctx.requestId ?? null;
    case "knowledge-detail":
      return ctx.knowledgeRequestId ?? null;
    case "memory-detail":
      return `${ctx.memoryId ?? ""}:${ctx.replacementId ?? ""}`;
    default:
      return undefined;
  }
}

export function createRefreshConsumer(
  readTarget: () => RefreshConsumerTarget,
): RefreshConsumer {
  const pending = new Map<RefreshIntent, string | null | undefined>();
  return {
    onEvent(event) {
      const target = readTarget();
      for (const intent of planRefresh(event, target.context)) {
        if (target.intents.includes(intent)) {
          pending.set(intent, scopeKeyForIntent(intent, target.context));
        }
      }
    },
    flush() {
      if (pending.size === 0) return;
      const target = readTarget();
      const matched = new Set<RefreshIntent>();
      for (const [intent, expectedScope] of pending) {
        if (
          expectedScope === undefined ||
          scopeKeyForIntent(intent, target.context) === expectedScope
        ) {
          matched.add(intent);
        }
      }
      pending.clear();
      if (matched.size > 0) target.handler(matched);
    },
    clear() {
      pending.clear();
    },
  };
}
