import type { RealtimeEvent } from "./realtime-client";
const governanceIntents = [
  "approvals",
  "approval-detail",
  "approval-cards",
  "governance",
  "effective-policy",
  "held-wakes",
] as const;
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
  "contacts",
  "invitations",
] as const;
export type RefreshIntent =
  | (typeof governanceIntents)[number]
  | (typeof lists)[number]
  | "oversight"
  | "oversight-detail"
  | "thread"
  | "revisions"
  | "history"
  | "router";
export interface RefreshContext {
  readonly governance?: boolean;
  readonly oversight?: boolean;
  readonly history?: boolean;
  readonly approvalId?: string | null;
  readonly conversationId?: string | null;
  readonly threadRootMessageId?: string | null;
  readonly messageId?: string | null;
  readonly requestId?: string | null;
  readonly knowledgeRequestId?: string | null;
  readonly memoryId?: string | null;
  readonly replacementId?: string | null;
}
function changesLoadedHistory(
  event: RealtimeEvent,
  conversationId: string | null | undefined,
): boolean {
  switch (event.type) {
    case "resync":
    case "membership.changed":
      return true;
    case "message.created":
      return (
        event.conversationId === conversationId &&
        event.threadRootMessageId !== undefined
      );
    case "message.updated":
    case "message.deleted":
    case "approval.updated":
    case "request.updated":
    case "artefact.updated":
    case "handoff.updated":
    case "knowledge_request.updated":
      return event.conversationId === conversationId;
    default:
      return false;
  }
}

export function planRefresh(
  event: RealtimeEvent,
  ctx: RefreshContext,
): readonly RefreshIntent[] {
  const intents = planListRefresh(event, ctx);
  return ctx.history === true && changesLoadedHistory(event, ctx.conversationId)
    ? [...intents, "history"]
    : intents;
}

function planListRefresh(
  event: RealtimeEvent,
  ctx: RefreshContext,
): readonly RefreshIntent[] {
  switch (event.type) {
    case "approval.updated": {
      const intents: RefreshIntent[] =
        ctx.approvalId === event.approvalId
          ? ["approvals", "approval-cards", "approval-detail"]
          : ["approvals", "approval-cards"];
      if (ctx.oversight && ctx.conversationId === event.conversationId) {
        intents.push("oversight-detail");
      }
      return intents;
    }
    case "policy.updated":
      return ["governance", "effective-policy", "held-wakes"];
    case "ready":
    case "revoked":
    case "shutdown":
      return [];
    case "membership.changed":
    case "conversation.updated":
    case "resync": {
      const intents: RefreshIntent[] = [...lists];
      if (ctx.oversight) {
        intents.push("oversight");
        if (ctx.conversationId) intents.push("oversight-detail");
      }
      if (ctx.governance) intents.push(...governanceIntents);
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
      if (
        event.type !== "message.created" ||
        event.threadRootMessageId !== undefined
      ) {
        intents.push("knowledge");
        if (ctx.knowledgeRequestId) intents.push("knowledge-detail");
      }
      if (ctx.oversight) intents.push("oversight");
      if (ctx.conversationId === event.conversationId) {
        if (ctx.oversight) intents.push("oversight-detail");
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
    case "channel.updated": {
      const intents: RefreshIntent[] = ["shell"];
      if (ctx.oversight) {
        intents.push("oversight");
        if (ctx.conversationId === event.conversationId) {
          intents.push("oversight-detail");
        }
      }
      return intents;
    }
    case "request.updated": {
      const intents: RefreshIntent[] =
        event.requestId === ctx.requestId
          ? ["shell", "requests", "request-detail"]
          : ["shell", "requests"];
      if (ctx.oversight && ctx.conversationId === event.conversationId) {
        intents.push("oversight-detail");
      }
      return intents;
    }
    case "artefact.updated": {
      const intents: RefreshIntent[] = ["shell", "artefacts", "handoffs"];
      if (ctx.conversationId === event.conversationId) {
        if (ctx.oversight) intents.push("oversight-detail");
        if (ctx.threadRootMessageId) intents.push("thread");
      }
      return intents;
    }
    case "handoff.updated": {
      const intents: RefreshIntent[] = ["shell", "handoffs"];
      if (ctx.oversight && ctx.conversationId === event.conversationId) {
        intents.push("oversight-detail");
      }
      return intents;
    }
    case "pending_message.updated":
      return ["knowledge"];
    case "knowledge_request.updated": {
      const intents: RefreshIntent[] =
        event.knowledgeRequestId === ctx.knowledgeRequestId
          ? ["shell", "knowledge", "knowledge-detail"]
          : ["shell", "knowledge"];
      if (ctx.oversight && ctx.conversationId === event.conversationId) {
        intents.push("oversight-detail");
      }
      return intents;
    }
    case "memory.updated": {
      const intents: RefreshIntent[] =
        event.memoryId === ctx.memoryId || event.memoryId === ctx.replacementId
          ? ["shell", "handoffs", "memory", "memory-detail"]
          : ["shell", "handoffs", "memory"];
      if (
        ctx.oversight &&
        (event.scope === "workspace" ||
          (event.conversationId !== null &&
            event.conversationId === ctx.conversationId))
      ) {
        intents.push("oversight-detail");
      }
      return intents;
    }
  }
  const unreachable: never = event;
  return unreachable;
}

export interface RefreshConsumerTarget {
  readonly intents: readonly RefreshIntent[];
  readonly handler: "router" | ((matched: ReadonlySet<RefreshIntent>) => void);
  readonly context: RefreshContext;
}

export interface RefreshConsumer {
  readonly onEvent: (event: RealtimeEvent) => void;
  readonly flush: () => "router" | undefined;
  readonly clear: () => void;
}

type ScopeBinding =
  | { readonly kind: "approval-detail"; readonly id: string | null }
  | { readonly kind: "oversight-detail"; readonly id: string | null }
  | { readonly kind: "unscoped" }
  | { readonly kind: "thread"; readonly id: string | null }
  | { readonly kind: "revisions"; readonly id: string | null }
  | { readonly kind: "request-detail"; readonly id: string | null }
  | { readonly kind: "knowledge-detail"; readonly id: string | null }
  | { readonly kind: "memory-id"; readonly id: string }
  | { readonly kind: "memory-primary"; readonly id: string | null };

function bindingForIntent(
  intent: RefreshIntent,
  event: RealtimeEvent,
  ctx: RefreshContext,
): ScopeBinding {
  switch (intent) {
    case "approval-detail":
      return { kind: "approval-detail", id: ctx.approvalId ?? null };
    case "oversight-detail":
      return { kind: "oversight-detail", id: ctx.conversationId ?? null };
    case "thread":
      return { kind: "thread", id: ctx.threadRootMessageId ?? null };
    case "revisions":
      return { kind: "revisions", id: ctx.messageId ?? null };
    case "request-detail":
      return { kind: "request-detail", id: ctx.requestId ?? null };
    case "knowledge-detail":
      return { kind: "knowledge-detail", id: ctx.knowledgeRequestId ?? null };
    case "memory-detail":
      if (event.type === "memory.updated") {
        return { kind: "memory-id", id: event.memoryId };
      }
      return { kind: "memory-primary", id: ctx.memoryId ?? null };
    case "approvals":
    case "approval-cards":
    case "governance":
    case "effective-policy":
    case "held-wakes":
    case "shell":
    case "oversight":
    case "requests":
    case "artefacts":
    case "handoffs":
    case "knowledge":
    case "memory":
    case "agents":
    case "contacts":
    case "invitations":
    case "history":
    case "router":
      return { kind: "unscoped" };
  }
  const unreachable: never = intent;
  return unreachable;
}

function bindingMatchesContext(
  binding: ScopeBinding,
  ctx: RefreshContext,
): boolean {
  switch (binding.kind) {
    case "approval-detail":
      return (ctx.approvalId ?? null) === binding.id;
    case "oversight-detail":
      return (ctx.conversationId ?? null) === binding.id;
    case "unscoped":
      return true;
    case "thread":
      return (ctx.threadRootMessageId ?? null) === binding.id;
    case "revisions":
      return (ctx.messageId ?? null) === binding.id;
    case "request-detail":
      return (ctx.requestId ?? null) === binding.id;
    case "knowledge-detail":
      return (ctx.knowledgeRequestId ?? null) === binding.id;
    case "memory-id":
      return ctx.memoryId === binding.id || ctx.replacementId === binding.id;
    case "memory-primary":
      return (ctx.memoryId ?? null) === binding.id;
  }
  const unreachable: never = binding;
  return unreachable;
}

export function createRefreshConsumer(
  readTarget: () => RefreshConsumerTarget,
): RefreshConsumer {
  const pending = new Map<RefreshIntent, ScopeBinding[]>();
  return {
    onEvent(event) {
      const target = readTarget();
      for (const intent of planRefresh(event, {
        ...target.context,
        history: target.intents.includes("history"),
        governance: governanceIntents.some((i) => target.intents.includes(i)),
        oversight:
          target.intents.includes("oversight") ||
          target.intents.includes("oversight-detail"),
      })) {
        if (!target.intents.includes(intent)) continue;
        const binding = bindingForIntent(intent, event, target.context);
        const existing = pending.get(intent);
        if (existing) {
          existing.push(binding);
        } else {
          pending.set(intent, [binding]);
        }
      }
    },
    flush() {
      if (pending.size === 0) return;
      const target = readTarget();
      const matched = new Set<RefreshIntent>();
      for (const [intent, bindings] of pending) {
        if (
          bindings.some((binding) =>
            bindingMatchesContext(binding, target.context),
          )
        ) {
          matched.add(intent);
        }
      }
      pending.clear();
      if (matched.size === 0) return;
      if (target.handler === "router") return "router";
      target.handler(matched);
      return undefined;
    },
    clear() {
      pending.clear();
    },
  };
}
