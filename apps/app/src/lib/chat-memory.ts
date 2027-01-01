import { filesToSend, type ChosenFile } from "./chosen-files";
import {
  EMPTY_OUTBOX,
  hasUsedKey,
  nextToSend,
  reduceOutbox,
  type Outbox,
  type OutboxEntry,
  type OutboxEvent,
} from "./outbox";
import type { PendingSubmission } from "./pending-send";

export interface ChatScope {
  readonly workspaceId: string;
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly conversationId: string;
  readonly threadRootMessageId?: string | undefined;
  readonly label: string;
  readonly href: string;
}

export interface Draft {
  readonly text: string;
  readonly artefactVersionIds: readonly string[];
  readonly files: readonly ChosenFile[];
  readonly leftOutCount: number;
  readonly syncExternal?: boolean | undefined;
  readonly isAlsoForChannel: boolean;
  readonly messageKey: string;
  readonly scheduleAt?: string | undefined;
  readonly mayHaveArrived: boolean;
}

export interface KeptText {
  readonly place: string;
  readonly draft: Draft;
  readonly sentFrom: ChatScope | null;
  readonly isRefused: boolean;
}

export type SendOutcome =
  | {
      readonly kind: "sent";
      readonly messageId: string;
      readonly sequence: string;
    }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly mayHaveArrived: boolean;
      readonly isRefused?: true;
      readonly isFileGone?: true;
      readonly needsNewKey?: true;
    }
  | { readonly kind: "stopped" }
  | { readonly kind: "signed-out" };

export interface ChatMemoryEffects {
  readonly send: (
    scope: ChatScope,
    submission: PendingSubmission,
    signal: AbortSignal,
    tellMessageGoesOut: () => void,
  ) => Promise<SendOutcome>;
  readonly keepFilesAfterAll: (files: readonly ChosenFile[]) => void;
  readonly dropFiles: (
    scope: ChatScope,
    files: readonly ChosenFile[],
  ) => Promise<void>;
  readonly nameFiles: (scope: ChatScope, files: readonly ChosenFile[]) => void;
  readonly tellRefused: (
    scope: ChatScope,
    message: Pick<Draft, "text" | "files" | "mayHaveArrived">,
  ) => void;
  readonly forgetFiles: () => void;
  readonly refreshFeed: (scope: ChatScope) => void;
  readonly tellFailedElsewhere: (scope: ChatScope) => void;
  readonly forgetFailedElsewhere: (scope: ChatScope) => void;
  readonly leave: () => void;
}

export interface UnsentCount {
  readonly notOut: number;
  readonly unconfirmed: number;
  readonly hasChosenFiles: boolean;
}

export interface ChatMemory {
  readonly subscribe: (listener: () => void) => () => void;
  readonly getDraft: (scope: ChatScope) => Draft;
  readonly setDraft: (scope: ChatScope, change: Partial<Draft>) => void;
  readonly getOlder: (scope: ChatScope) => readonly Draft[];
  readonly bringBack: (scope: ChatScope) => void;
  readonly deleteOlder: (scope: ChatScope) => void;
  readonly listTexts: () => readonly KeptText[];
  readonly restore: (texts: readonly KeptText[]) => void;
  readonly getOutbox: (scope: ChatScope) => Outbox;
  readonly write: (
    scope: ChatScope,
    submission: PendingSubmission,
    afterSequence: string,
    mayHaveArrived?: boolean,
  ) => void;
  readonly retry: (scope: ChatScope, key: string) => void;
  readonly stop: (scope: ChatScope, key: string) => void;
  readonly sendWithout: (
    scope: ChatScope,
    key: string,
    files: readonly ChosenFile[],
  ) => void;
  readonly remove: (scope: ChatScope, key: string) => void;
  readonly hasUnsentDraft: () => boolean;
  readonly hasUnsentWork: () => boolean;
  readonly countUnsent: () => UnsentCount;
  readonly takeAllFilesBack: () => Promise<void>;
  readonly stayAfterAll: () => void;
  readonly showSentUpTo: (scope: ChatScope, sequence: string) => void;
  readonly forgetSent: (scope: ChatScope) => void;
  readonly setWorkspaces: (ids: readonly string[] | null) => void;
  readonly setChats: (
    workspaceId: string,
    conversationIds: ReadonlySet<string>,
  ) => void;
  readonly openChat: (scope: ChatScope) => () => void;
  readonly clear: () => void;
}

export const EMPTY_DRAFT: Draft = {
  text: "",
  artefactVersionIds: [],
  files: [],
  leftOutCount: 0,
  syncExternal: undefined,
  isAlsoForChannel: false,
  messageKey: "",
  scheduleAt: undefined,
  mayHaveArrived: false,
};
const NO_DRAFTS: readonly Draft[] = [];

export function isEmptyDraft(draft: Draft): boolean {
  return (
    draft.text === "" &&
    draft.artefactVersionIds.length === 0 &&
    draft.files.length === 0
  );
}

const hasContent = (draft: Draft): boolean =>
  !isEmptyDraft({ ...draft, text: draft.text.trim() });

const toDraft = (
  submission: PendingSubmission,
  mayHaveArrived: boolean,
): Draft => ({
  ...EMPTY_DRAFT,
  text: submission.text,
  artefactVersionIds: submission.artefactVersionIds ?? [],
  files: submission.files ?? [],
  syncExternal: submission.syncExternal,
  isAlsoForChannel: submission.broadcastToChannel === true,
  messageKey: submission.idempotencyKey,
  mayHaveArrived,
});

export function threadScopeOf(
  scope: ChatScope,
  threadRootMessageId: string,
): ChatScope {
  return {
    ...scope,
    threadRootMessageId,
    label: `a thread in ${scope.label}`,
    href: `${scope.href}?thread=${encodeURIComponent(threadRootMessageId)}`,
  };
}

interface Sending {
  readonly control: AbortController;
  readonly ended: Promise<void>;
  readonly end: () => void;
  isMessageOut: boolean;
}

function startSending(): Sending {
  const { promise, resolve } = Promise.withResolvers<void>();
  return {
    control: new AbortController(),
    ended: promise,
    end: resolve,
    isMessageOut: false,
  };
}

export { keyOf as chatKey };

function keyOf(scope: ChatScope): string {
  return `${scope.workspaceId}:${scope.participantId}:${scope.conversationId}:${scope.threadRootMessageId ?? ""}`;
}

export function createChatMemory(effects: ChatMemoryEffects): ChatMemory {
  const listeners = new Set<() => void>();
  let drafts: ReadonlyMap<string, Draft> = new Map();
  let older: ReadonlyMap<string, readonly Draft[]> = new Map();
  let outboxes: ReadonlyMap<string, Outbox> = new Map();
  let workspaces: ReadonlySet<string> | null = null;
  const restoredFrom = new WeakMap<Draft, ChatScope>();
  const openChats = new Set<string>();
  const told = new Map<string, ChatScope>();
  const heldBack = new Map<string, ChatScope>();
  const sending = new Map<string, Sending>();
  const scopes = new Map<string, ChatScope>();
  const refused = new Set<string>();
  const chats = new Map<string, ReadonlySet<string>>();
  const onceListed = new Set<string>();
  const dropping = new Set<Promise<unknown>>();
  let person = 0;
  let isSigningOut = false;

  function announce(): void {
    for (const listener of listeners) listener();
  }

  function getOutbox(scope: ChatScope): Outbox {
    return outboxes.get(keyOf(scope)) ?? EMPTY_OUTBOX;
  }

  function apply(scope: ChatScope, event: OutboxEvent): void {
    outboxes = new Map(outboxes).set(
      keyOf(scope),
      reduceOutbox(getOutbox(scope), event),
    );
    announce();
  }

  async function dropFiles(
    scope: ChatScope,
    files: readonly ChosenFile[],
  ): Promise<void> {
    const drop = Promise.all(
      files.map(async (file) => {
        await effects.dropFiles(scope, [file]);
        effects.nameFiles(scope, [file]);
      }),
    );
    dropping.add(drop);
    await drop;
    dropping.delete(drop);
  }

  async function letFilesGo(
    scope: ChatScope,
    { submission: { files = [] }, mayFilesHaveArrived }: OutboxEntry,
  ): Promise<void> {
    if (mayFilesHaveArrived) effects.nameFiles(scope, files);
    else await dropFiles(scope, files);
  }

  function forgetTold(key: string): void {
    const scope = told.get(key);
    if (scope === undefined) return;
    told.delete(key);
    effects.forgetFailedElsewhere(scope);
  }

  function clear(): void {
    person += 1;
    for (const key of told.keys()) forgetTold(key);
    for (const { control, end } of sending.values()) {
      control.abort();
      end();
    }
    sending.clear();
    isSigningOut = false;
    heldBack.clear();
    scopes.clear();
    refused.clear();
    workspaces = null;
    chats.clear();
    onceListed.clear();
    dropping.clear();
    effects.forgetFiles();
    drafts = new Map();
    older = new Map();
    outboxes = new Map();
    announce();
  }

  function tellUnlessOpen(scope: ChatScope): void {
    if (openChats.has(keyOf(scope))) return;
    told.set(keyOf(scope), scope);
    effects.tellFailedElsewhere(scope);
  }

  function stopForSignOut(scope: ChatScope, key: string): void {
    heldBack.set(keyOf(scope), scope);
    apply(scope, {
      kind: "fail",
      key,
      reason: "It waited, because you selected Sign out.",
      mayHaveArrived: false,
    });
  }

  function isGone({ workspaceId, conversationId }: ChatScope): boolean {
    return (
      workspaces?.has(workspaceId) === false ||
      (onceListed.has(conversationId) &&
        chats.get(workspaceId)?.has(conversationId) === false)
    );
  }

  function moveRefusedIntoToast(scope: ChatScope): void {
    const place = keyOf(scope);
    if (openChats.has(place)) return;
    const isLost = isGone(scope);
    if (isLost) {
      const field = drafts.get(place);
      const waiting = older.get(place) ?? NO_DRAFTS;
      for (const draft of field ? [field, ...waiting] : waiting) {
        const origin = restoredFrom.get(draft);
        if (!origin || draft.mayHaveArrived) continue;
        restoredFrom.delete(draft);
        forgetTold(place);
        effects.tellRefused(origin, draft);
        announce();
      }
    }
    for (const entry of getOutbox(scope)) {
      const { submission, status, mayHaveArrived } = entry;
      const { idempotencyKey: key } = submission;
      if (status.kind !== "failed") continue;
      const isRefused = refused.delete(key);
      if (!isRefused && (!isLost || mayHaveArrived)) continue;
      apply(scope, { kind: "delete", key });
      if (!getOutbox(scope).some(({ status }) => status.kind === "failed"))
        forgetTold(keyOf(scope));
      void letFilesGo(scope, entry);
      if (isRefused)
        effects.tellRefused(scope, toDraft(submission, mayHaveArrived));
      else {
        restoreOne({
          place: keyOf(scope),
          draft: toDraft(submission, hasUsedKey(entry)),
          sentFrom: scope,
          isRefused: true,
        });
        announce();
      }
    }
  }

  async function sendWaiting(scope: ChatScope): Promise<void> {
    const sender = person;
    for (
      let next = nextToSend(getOutbox(scope));
      next !== null && !isSigningOut;
      next = nextToSend(getOutbox(scope))
    ) {
      const { submission } = next;
      const key = submission.idempotencyKey;
      apply(scope, { kind: "send", key });
      refused.delete(key);
      const current = startSending();
      sending.set(key, current);
      const outcome = await effects.send(
        scope,
        submission,
        current.control.signal,
        () => {
          current.isMessageOut = true;
          announce();
        },
      );
      if (person !== sender) return;
      sending.delete(key);
      current.end();
      switch (outcome.kind) {
        case "sent":
          apply(scope, {
            kind: "confirm",
            key,
            messageId: outcome.messageId,
            sequence: outcome.sequence,
          });
          effects.refreshFeed(scope);
          break;
        case "stopped":
          if (isSigningOut) stopForSignOut(scope, key);
          else {
            apply(scope, { kind: "stop", key });
            moveRefusedIntoToast(scope);
          }
          break;
        case "failed":
          if (outcome.isRefused === true) {
            for (const { submission: one, status } of getOutbox(scope))
              if (status.kind === "sending" || status.kind === "waiting")
                refused.add(one.idempotencyKey);
          }
          apply(scope, {
            kind: "fail",
            key,
            reason: outcome.reason,
            mayHaveArrived: outcome.mayHaveArrived,
            isFileGone: outcome.isFileGone,
            ...(outcome.needsNewKey === true
              ? { nextKey: crypto.randomUUID() }
              : {}),
          });
          moveRefusedIntoToast(scope);
          if (entryOf(scope, key) !== undefined) tellUnlessOpen(scope);
          break;
        case "signed-out":
          clear();
          effects.leave();
          return;
        default: {
          const unhandled: never = outcome;
          return unhandled;
        }
      }
    }
  }

  function showSentUpTo(scope: ChatScope, sequence: string): void {
    const outbox = getOutbox(scope);
    const left = reduceOutbox(outbox, { kind: "show", upTo: sequence });
    if (left.length !== outbox.length)
      apply(scope, { kind: "show", upTo: sequence });
  }

  function entryOf(scope: ChatScope, key: string): OutboxEntry | undefined {
    return getOutbox(scope).find(
      ({ submission }) => submission.idempotencyKey === key,
    );
  }

  const listDrafts = (): readonly Draft[] =>
    [...drafts.values(), ...older.values()].flat();

  const hasChosenFiles = (): boolean =>
    listDrafts().some(({ files }) => filesToSend(files).length > 0);

  function restoreOne({ place, draft, sentFrom, isRefused }: KeptText): void {
    if (hasContent(drafts.get(place) ?? EMPTY_DRAFT))
      older = new Map(older).set(place, [...(older.get(place) ?? []), draft]);
    else drafts = new Map(drafts).set(place, draft);
    if (sentFrom === null) return;
    if (
      isRefused ||
      (!openChats.has(place) && isGone(sentFrom) && !draft.mayHaveArrived)
    ) {
      effects.tellRefused(sentFrom, draft);
      return;
    }
    scopes.set(place, sentFrom);
    restoredFrom.set(draft, sentFrom);
    tellUnlessOpen(sentFrom);
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getDraft: (scope) => drafts.get(keyOf(scope)) ?? EMPTY_DRAFT,
    setDraft: (scope, change) => {
      const key = keyOf(scope);
      const next = { ...(drafts.get(key) ?? EMPTY_DRAFT), ...change };
      drafts = new Map(drafts).set(
        key,
        isEmptyDraft(next)
          ? {
              ...next,
              messageKey: "",
              scheduleAt: undefined,
              mayHaveArrived: false,
            }
          : { ...next, messageKey: next.messageKey || crypto.randomUUID() },
      );
      announce();
    },
    getOlder: (scope) => older.get(keyOf(scope)) ?? NO_DRAFTS,
    bringBack: (scope) => {
      const place = keyOf(scope);
      const [first, ...rest] = older.get(place) ?? NO_DRAFTS;
      if (first === undefined) return;
      const field = drafts.get(place) ?? EMPTY_DRAFT;
      drafts = new Map(drafts).set(place, first);
      older = new Map(older).set(
        place,
        hasContent(field) ? [...rest, field] : rest,
      );
      announce();
    },
    deleteOlder: (scope) => {
      const place = keyOf(scope);
      older = new Map(older).set(place, (older.get(place) ?? []).slice(1));
      announce();
    },
    listTexts: () => {
      const typed = [
        ...[...drafts].map(([place, draft]) => ({ place, draft })),
        ...[...older].flatMap(([place, waiting]) =>
          waiting.map((draft) => ({ place, draft })),
        ),
      ].map((text) => ({
        ...text,
        sentFrom: restoredFrom.get(text.draft) ?? null,
        isRefused: false,
      }));
      const unsent = [...scopes.values()].flatMap((scope) =>
        getOutbox(scope).flatMap((entry) => {
          const { submission, status } = entry;
          const key = submission.idempotencyKey;
          const mayHaveArrived =
            entry.mayHaveArrived ||
            hasUsedKey(entry) ||
            sending.get(key)?.isMessageOut === true;
          return status.kind === "sent"
            ? []
            : [
                {
                  place: keyOf(scope),
                  draft: toDraft(submission, mayHaveArrived),
                  sentFrom: scope,
                  isRefused: refused.has(key),
                },
              ];
        }),
      );
      return [...typed, ...unsent].filter(({ draft }) => hasContent(draft));
    },
    restore: (texts) => {
      for (const text of texts) restoreOne(text);
      announce();
    },
    getOutbox,
    write: (scope, submission, afterSequence, mayHaveArrived) => {
      scopes.set(keyOf(scope), scope);
      apply(scope, {
        kind: "write",
        submission,
        afterSequence,
        mayHaveArrived,
      });
      void sendWaiting(scope);
    },
    retry: (scope, key) => {
      apply(scope, { kind: "retry", key });
      void sendWaiting(scope);
    },
    stop: (scope, key) => {
      const running = sending.get(key);
      if (running !== undefined) running.control.abort();
      else if (entryOf(scope, key)?.status.kind === "waiting")
        apply(scope, { kind: "stop", key });
    },
    sendWithout: (scope, key, files) => {
      apply(scope, {
        kind: "send-without",
        key,
        fileIds: files.map(({ id }) => id),
      });
      void dropFiles(scope, files);
      void sendWaiting(scope);
    },
    remove: (scope, key) => {
      const entry = entryOf(scope, key);
      if (entry === undefined || entry.status.kind !== "failed") return;
      apply(scope, { kind: "delete", key });
      refused.delete(key);
      void letFilesGo(scope, entry);
    },
    hasUnsentDraft: () =>
      listDrafts().some(
        ({ text, artefactVersionIds }) =>
          text.trim() !== "" || artefactVersionIds.length > 0,
      ),
    hasUnsentWork: () =>
      hasChosenFiles() ||
      [...outboxes.values()].some((outbox) =>
        outbox.some(({ status }) => status.kind !== "sent"),
      ),
    countUnsent: () => {
      const unsent = [...outboxes.values()]
        .flat()
        .filter(({ status }) => status.kind !== "sent");
      const unconfirmed = unsent.filter(
        ({ submission, mayHaveArrived }) =>
          mayHaveArrived ||
          sending.get(submission.idempotencyKey)?.isMessageOut === true,
      ).length;
      return {
        notOut: unsent.length - unconfirmed,
        unconfirmed,
        hasChosenFiles: hasChosenFiles(),
      };
    },
    takeAllFilesBack: async () => {
      isSigningOut = true;
      await Promise.all(
        [...scopes.values()].flatMap((scope) =>
          getOutbox(scope).map(async ({ submission }) => {
            const key = submission.idempotencyKey;
            const running = sending.get(key);
            if (running?.isMessageOut === false) running.control.abort();
            await running?.ended;
            if (!isSigningOut) return;
            const entry = entryOf(scope, key);
            if (
              entry === undefined ||
              entry.status.kind === "sent" ||
              entry.mayFilesHaveArrived
            )
              return;
            await effects.dropFiles(scope, entry.submission.files ?? []);
          }),
        ),
      );
      await Promise.all(dropping);
    },
    stayAfterAll: () => {
      isSigningOut = false;
      for (const scope of scopes.values()) {
        for (const { submission, status } of getOutbox(scope))
          if (status.kind !== "sent")
            effects.keepFilesAfterAll(submission.files ?? []);
        const next = getOutbox(scope).find(
          ({ status }) => status.kind === "waiting",
        );
        if (next !== undefined)
          stopForSignOut(scope, next.submission.idempotencyKey);
      }
      for (const scope of heldBack.values()) tellUnlessOpen(scope);
      heldBack.clear();
    },
    showSentUpTo,
    forgetSent: (scope) => {
      for (const { status } of getOutbox(scope))
        if (status.kind === "sent") showSentUpTo(scope, status.sequence);
    },
    setWorkspaces: (ids) => {
      if (ids === null) return;
      workspaces = new Set(ids);
      for (const scope of scopes.values()) moveRefusedIntoToast(scope);
    },
    setChats: (workspaceId, conversationIds) => {
      chats.set(workspaceId, conversationIds);
      for (const id of conversationIds) onceListed.add(id);
      for (const scope of scopes.values()) moveRefusedIntoToast(scope);
    },
    openChat: (scope) => {
      openChats.add(keyOf(scope));
      forgetTold(keyOf(scope));
      return () => {
        openChats.delete(keyOf(scope));
        setTimeout(() => moveRefusedIntoToast(scope), 0);
      };
    },
    clear,
  };
}
