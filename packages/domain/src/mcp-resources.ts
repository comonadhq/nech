import {
  parseConversationId,
  parseMessageId,
  type ConversationId,
  type MessageId,
  type ParticipantId,
} from "./index";

export type ResourceUriText = string;
export type ResourcePlanKey = string;

export interface InboxReadQuery {
  readonly afterCursor?: string;
  readonly limit: number;
  readonly unreadOnly?: boolean;
}
export interface FeedReadQuery {
  readonly beforeSequence?: string;
  readonly limit: number;
}
export interface ThreadReadQuery {
  readonly afterSequence?: string;
  readonly limit: number;
}

export type ResourceRef =
  | { readonly kind: "inbox"; readonly query: InboxReadQuery }
  | {
      readonly kind: "conversation";
      readonly conversationId: ConversationId;
      readonly query: FeedReadQuery;
    }
  | {
      readonly kind: "thread";
      readonly conversationId: ConversationId;
      readonly rootMessageId: MessageId;
      readonly query: ThreadReadQuery;
    };

export type ResourceRefResult =
  | {
      readonly ok: true;
      readonly ref: ResourceRef;
      readonly canonicalUri: string;
      readonly hasQuery: boolean;
    }
  | { readonly ok: false; readonly reason: "invalid_uri" };

export type ResourceReadPlan =
  | {
      readonly door: "inbox.poll";
      readonly uri: string;
      readonly input: InboxReadQuery;
    }
  | {
      readonly door: "messages.list";
      readonly uri: string;
      readonly input: FeedReadQuery & {
        readonly conversationId: ConversationId;
      };
    }
  | {
      readonly door: "messages.listThread";
      readonly uri: string;
      readonly input: ThreadReadQuery & {
        readonly conversationId: ConversationId;
        readonly threadRootMessageId: MessageId;
      };
    }
  | { readonly door: "none"; readonly reason: "invalid_uri" };

export interface PointerEntry {
  readonly id: number;
  readonly uri: string;
}
export interface PointerStore {
  readonly nextId: number;
  readonly entries: readonly PointerEntry[];
}
export interface McpSessionState {
  readonly subscriptions: ReadonlySet<string>;
  readonly store: PointerStore;
}

export type SubscribeDecision =
  | { readonly kind: "ok"; readonly state: McpSessionState }
  | { readonly kind: "cap" }
  | { readonly kind: "query" }
  | { readonly kind: "invalid" }
  | { readonly kind: "not_found" };

export type MatchFrame =
  | {
      readonly kind: "message";
      readonly conversationId: ConversationId;
      readonly messageId: MessageId;
      readonly threadRootId: MessageId | null;
    }
  | {
      readonly kind: "read_cursor";
      readonly conversationId: ConversationId;
      readonly participantId: ParticipantId;
    }
  | {
      readonly kind: "membership";
      readonly conversationId: ConversationId;
      readonly participantId: ParticipantId;
    }
  | { readonly kind: "conversation"; readonly conversationId: ConversationId }
  | { readonly kind: "other" };

const invalid = { ok: false, reason: "invalid_uri" } as const;
const inbox = "nech://inbox";

function sequence(value: string, allowZero: boolean): boolean {
  return (
    (allowZero && value === "0") ||
    (/^[1-9][0-9]{0,18}$/.test(value) &&
      (value.length < 19 || value <= "9223372036854775807"))
  );
}

export function parseResourceUri(uri: ResourceUriText): ResourceRefResult {
  if (uri.length > 512 || /[#\s]/.test(uri)) return invalid;
  const [path, raw, ...extra] = uri.split("?");
  if (path === undefined || extra.length || raw === "") return invalid;
  const parts =
    /^nech:\/\/conversations\/([a-fA-F0-9-]+)\/(?:messages|threads\/([a-fA-F0-9-]+))$/.exec(
      path,
    );
  if (path !== inbox && parts === null) return invalid;
  const hasQuery = raw !== undefined;
  const canonicalUri = path.toLowerCase() + (hasQuery ? "?" + raw : "");
  const params = new Map<string, string>();
  if (hasQuery) {
    for (const item of raw.split("&")) {
      const [key, value, ...rest] = item.split("=");
      if (!key || !value || rest.length || params.has(key)) return invalid;
      params.set(key, value);
    }
  }
  const size = params.get("limit") ?? "50";
  if (!/^(?:[1-9][0-9]?|100)$/.test(size)) return invalid;
  const limit = Number(size);
  params.delete("limit");
  if (path === inbox) {
    const afterCursor = params.get("afterCursor");
    const unread = params.get("unreadOnly");
    params.delete("afterCursor");
    params.delete("unreadOnly");
    if (
      params.size ||
      (afterCursor !== undefined && !sequence(afterCursor, true)) ||
      (unread !== undefined && unread !== "true" && unread !== "false")
    )
      return invalid;
    return {
      ok: true,
      canonicalUri,
      hasQuery,
      ref: {
        kind: "inbox",
        query: {
          limit,
          ...(afterCursor !== undefined ? { afterCursor } : {}),
          ...(unread !== undefined ? { unreadOnly: unread === "true" } : {}),
        },
      },
    };
  }
  const conversation = parseConversationId(parts?.[1] ?? "");
  if (!conversation.ok) return invalid;
  const conversationId = conversation.value;
  const thread = parts?.[2];
  if (thread === undefined) {
    const beforeSequence = params.get("beforeSequence");
    params.delete("beforeSequence");
    if (
      params.size ||
      (beforeSequence !== undefined && !sequence(beforeSequence, false))
    )
      return invalid;
    return {
      ok: true,
      canonicalUri,
      hasQuery,
      ref: {
        kind: "conversation",
        conversationId,
        query: {
          limit,
          ...(beforeSequence !== undefined ? { beforeSequence } : {}),
        },
      },
    };
  }
  const root = parseMessageId(thread);
  const afterSequence = params.get("afterSequence");
  params.delete("afterSequence");
  if (
    !root.ok ||
    params.size ||
    (afterSequence !== undefined && !sequence(afterSequence, true))
  )
    return invalid;
  return {
    ok: true,
    canonicalUri,
    hasQuery,
    ref: {
      kind: "thread",
      conversationId,
      rootMessageId: root.value,
      query: {
        limit,
        ...(afterSequence !== undefined ? { afterSequence } : {}),
      },
    },
  };
}

export function planResourceRead(result: ResourceRefResult): ResourceReadPlan {
  if (!result.ok) return { door: "none", reason: result.reason };
  const { ref, canonicalUri: uri } = result;
  switch (ref.kind) {
    case "inbox":
      return { door: "inbox.poll", uri, input: ref.query };
    case "conversation":
      return {
        door: "messages.list",
        uri,
        input: { ...ref.query, conversationId: ref.conversationId },
      };
    case "thread":
      return {
        door: "messages.listThread",
        uri,
        input: {
          ...ref.query,
          conversationId: ref.conversationId,
          threadRootMessageId: ref.rootMessageId,
        },
      };
    default:
      return ref satisfies never;
  }
}

export function resourcePlanKey(plan: ResourceReadPlan): ResourcePlanKey {
  return plan.door === "none"
    ? "invalid:"
    : (plan.uri.split("?", 1)[0] ?? "invalid:");
}

export function emptyMcpSessionState(): McpSessionState {
  return { subscriptions: new Set(), store: { nextId: 1, entries: [] } };
}

export function removePointer(store: PointerStore, uri: string): PointerStore {
  return {
    ...store,
    entries: store.entries.filter((entry) => entry.uri !== uri),
  };
}

export function coalescePointer(
  store: PointerStore,
  uri: string,
): { readonly store: PointerStore; readonly id: number } {
  const id = store.nextId;
  return {
    id,
    store: {
      nextId: id + 1,
      entries: [...removePointer(store, uri).entries, { id, uri }],
    },
  };
}

export function planReplay(
  store: PointerStore,
  after: number,
): readonly PointerEntry[] {
  return store.entries.filter((entry) => entry.id > after);
}

export function parseEventId(
  raw: string,
  store: PointerStore,
): number | undefined {
  return /^(0|[1-9][0-9]{0,15})$/.test(raw) && Number(raw) < store.nextId
    ? Number(raw)
    : undefined;
}

export function decideSubscribe(
  state: McpSessionState,
  uri: ResourceUriText,
  readable: boolean,
  cap: number,
): SubscribeDecision {
  const parsed = parseResourceUri(uri);
  if (!parsed.ok) return { kind: "invalid" };
  if (parsed.hasQuery) return { kind: "query" };
  if (!readable) return { kind: "not_found" };
  if (state.subscriptions.has(parsed.canonicalUri))
    return { kind: "ok", state };
  if (state.subscriptions.size >= cap) return { kind: "cap" };
  return {
    kind: "ok",
    state: {
      ...state,
      subscriptions: new Set(state.subscriptions).add(parsed.canonicalUri),
    },
  };
}

export function removeSubscription(
  state: McpSessionState,
  uri: ResourceUriText,
): McpSessionState {
  const parsed = parseResourceUri(uri);
  if (!parsed.ok || !state.subscriptions.has(parsed.canonicalUri)) return state;
  const subscriptions = new Set(state.subscriptions);
  subscriptions.delete(parsed.canonicalUri);
  return {
    subscriptions,
    store: removePointer(state.store, parsed.canonicalUri),
  };
}

export function matchResourceUris(
  frame: MatchFrame,
  subscriptions: ReadonlySet<string>,
  selfParticipantId: ParticipantId,
): readonly string[] {
  if (
    frame.kind === "other" ||
    ("participantId" in frame && frame.participantId !== selfParticipantId)
  )
    return [];
  const matches: string[] = [];
  for (const uri of subscriptions) {
    if (uri === inbox) {
      matches.push(uri);
      continue;
    }
    if (frame.kind === "read_cursor") continue;
    const result = parseResourceUri(uri);
    if (
      !result.ok ||
      result.ref.kind === "inbox" ||
      result.ref.conversationId !== frame.conversationId
    )
      continue;
    if (
      result.ref.kind === "conversation" ||
      frame.kind !== "message" ||
      result.ref.rootMessageId === frame.messageId ||
      result.ref.rootMessageId === frame.threadRootId
    )
      matches.push(uri);
  }
  return matches;
}
