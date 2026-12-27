import { placeOf, type ChatScope } from "./chat-scope";
import { filesToSend, type ChosenFile } from "./chosen-files";
import { createDrafts, hasContent, type Draft } from "./drafts";
import type { FileProgress, FileSending } from "./file-sending";
import { COPIED_REASON, type TextsBack, type TextsNow } from "./kept-texts";
import {
  EMPTY_OUTBOX,
  nextToSend,
  reduceOutbox,
  SIGNED_OUT_REASON,
  SIGNED_OUT_UNCLEAR_REASON,
  USED_KEY_REASON,
  type Outbox,
  type OutboxEntry,
  type OutboxEvent,
} from "./outbox";
import type { PendingSubmission } from "./pending-send";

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
    }
  | { readonly kind: "key-used" }
  | { readonly kind: "stopped" }
  | { readonly kind: "signed-out" };

export type FailedState = "not sent" | "unclear" | "back in the field";

export interface ChatMemoryEffects {
  readonly send: (
    scope: ChatScope,
    submission: PendingSubmission,
    signal: AbortSignal,
    tellMessageGoesOut: () => Promise<void>,
  ) => Promise<SendOutcome>;
  readonly keepFilesAfterAll: (files: readonly ChosenFile[]) => void;
  readonly dropFiles: (
    scope: ChatScope,
    files: readonly ChosenFile[],
  ) => Promise<void>;
  readonly nameFiles: (scope: ChatScope, files: readonly ChosenFile[]) => void;
  readonly tellRefused: (
    scope: ChatScope,
    submission: PendingSubmission,
    mayHaveArrived: boolean,
  ) => void;
  readonly forgetFiles: () => void;
  readonly refreshFeed: (scope: ChatScope) => void;
  readonly tellFailedElsewhere: (scope: ChatScope, state: FailedState) => void;
  readonly forgetFailedElsewhere: (scope: ChatScope) => void;
  readonly progressOf: (file: ChosenFile) => FileProgress;
  readonly restoreFiles: FileSending["restore"];
  readonly saveCopy: () => Promise<void>;
  readonly endSession: () => void;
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
  readonly writeEarly: (scope: ChatScope, text: string) => void;
  readonly getOlderDrafts: (scope: ChatScope) => readonly Draft[];
  readonly bringBack: (scope: ChatScope) => void;
  readonly deleteOlder: (scope: ChatScope) => void;
  readonly listTexts: () => Omit<TextsNow, "pageId">;
  readonly restore: (kept: TextsBack, isCopied: boolean) => void;
  readonly getOutbox: (scope: ChatScope) => Outbox;
  readonly write: (
    scope: ChatScope,
    submission: PendingSubmission,
    afterSequence: string,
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
  readonly openChat: (scope: ChatScope) => () => void;
  readonly clear: () => void;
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

export function createChatMemory(effects: ChatMemoryEffects): ChatMemory {
  const listeners = new Set<() => void>();
  const drafts = createDrafts(() => crypto.randomUUID());
  let outboxes: ReadonlyMap<string, Outbox> = new Map();
  const openChats = new Set<string>();
  const told = new Map<string, ChatScope>();
  const heldBack = new Map<string, ChatScope>();
  const sending = new Map<string, Sending>();
  const scopes = new Map<string, ChatScope>();
  const refused = new Set<string>();
  const newKeys = new Set<string>();
  const dropping = new Set<Promise<unknown>>();
  let person = 0;
  let isSigningOut = false;

  function announce(): void {
    for (const listener of listeners) listener();
  }

  function getOutbox(scope: ChatScope): Outbox {
    return outboxes.get(placeOf(scope)) ?? EMPTY_OUTBOX;
  }

  function apply(scope: ChatScope, event: OutboxEvent): void {
    outboxes = new Map(outboxes).set(
      placeOf(scope),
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
    { submission: { files = [] }, mayHaveArrived }: OutboxEntry,
  ): Promise<void> {
    if (mayHaveArrived) effects.nameFiles(scope, files);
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
    dropping.clear();
    effects.forgetFiles();
    newKeys.clear();
    drafts.clear();
    outboxes = new Map();
    announce();
  }

  function stateOfFailed(scope: ChatScope): FailedState {
    const failed = getOutbox(scope).filter(
      ({ status }) => status.kind === "failed",
    );
    if (failed.length === 0) return "back in the field";
    return failed.every(({ mayHaveArrived }) => mayHaveArrived)
      ? "unclear"
      : "not sent";
  }

  function tellUnlessOpen(scope: ChatScope): void {
    if (openChats.has(placeOf(scope))) return;
    told.set(placeOf(scope), scope);
    effects.tellFailedElsewhere(scope, stateOfFailed(scope));
  }

  function stopForSignOut(scope: ChatScope, key: string): void {
    heldBack.set(placeOf(scope), scope);
    apply(scope, {
      kind: "fail",
      key,
      reason: "It waited, because you selected Sign out.",
      mayHaveArrived: false,
    });
  }

  function moveRefusedIntoToast(scope: ChatScope): void {
    if (openChats.has(placeOf(scope))) return;
    for (const entry of getOutbox(scope)) {
      const { idempotencyKey: key } = entry.submission;
      if (entry.status.kind !== "failed" || !refused.delete(key)) continue;
      apply(scope, { kind: "delete", key });
      void letFilesGo(scope, entry);
      effects.tellRefused(scope, entry.submission, entry.mayHaveArrived);
    }
  }

  function sendWithNewKey(scope: ChatScope, key: string): void {
    const entry = entryOf(scope, key);
    if (entry === undefined) return;
    const { files = [], artefactVersionIds = [] } = entry.submission;
    const isChangedText =
      !entry.mayHaveArrived &&
      !newKeys.has(key) &&
      files.length + artefactVersionIds.length === 0;
    const newKey = crypto.randomUUID();
    newKeys.add(newKey);
    if (!isChangedText)
      apply(scope, {
        kind: "fail",
        key,
        reason: USED_KEY_REASON,
        mayHaveArrived: false,
      });
    apply(scope, { kind: "new-key", key, newKey });
    if (!isChangedText) tellUnlessOpen(scope);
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
        async () => {
          current.isMessageOut = true;
          announce();
          await effects.saveCopy();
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
        case "key-used":
          sendWithNewKey(scope, key);
          break;
        case "stopped":
          if (isSigningOut) stopForSignOut(scope, key);
          else apply(scope, { kind: "stop", key });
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
          });
          moveRefusedIntoToast(scope);
          if (outcome.isRefused !== true) tellUnlessOpen(scope);
          break;
        case "signed-out":
          apply(scope, {
            kind: "fail",
            key,
            reason: next.mayHaveArrived
              ? SIGNED_OUT_UNCLEAR_REASON
              : SIGNED_OUT_REASON,
            mayHaveArrived: false,
          });
          effects.endSession();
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
    drafts.list().flatMap(([, { field, older }]) => [field, ...older]);

  const hasChosenFiles = (): boolean =>
    listDrafts().some(({ files }) => filesToSend(files).length > 0);

  function restoreUnsent(
    { scope, unsent, backInField }: TextsBack["chats"][number],
    isCopied: boolean,
  ): void {
    scopes.set(placeOf(scope), scope);
    for (const { entry, isRefused, files } of unsent) {
      effects.restoreFiles(files);
      if (isRefused) refused.add(entry.submission.idempotencyKey);
    }
    outboxes = new Map(outboxes).set(placeOf(scope), [
      ...unsent.map(({ entry }): OutboxEntry =>
        isCopied
          ? {
              ...entry,
              mayHaveArrived: true,
              status: { kind: "failed", reason: COPIED_REASON },
            }
          : entry,
      ),
      ...getOutbox(scope),
    ]);
    drafts.restore(placeOf(scope), backInField);
    moveRefusedIntoToast(scope);
    if (getOutbox(scope).length + backInField.length > 0) tellUnlessOpen(scope);
  }

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getDraft: (scope) => drafts.get(placeOf(scope)).field,
    setDraft: (scope, change) => {
      drafts.change(placeOf(scope), change);
      announce();
    },
    writeEarly: (scope, text) => {
      drafts.writeEarly(placeOf(scope), text);
      announce();
    },
    getOlderDrafts: (scope) => drafts.get(placeOf(scope)).older,
    bringBack: (scope) => {
      drafts.bringBack(placeOf(scope));
      announce();
    },
    deleteOlder: (scope) => {
      drafts.deleteOlder(placeOf(scope));
      announce();
    },
    listTexts: () => ({
      places: drafts.list(),
      chats: [...scopes.values()].map((scope) => ({
        scope,
        unsent: getOutbox(scope).map((entry) => {
          const key = entry.submission.idempotencyKey;
          return {
            entry,
            isMessageOut: sending.get(key)?.isMessageOut === true,
            isRefused: refused.has(key),
          };
        }),
      })),
      progressOf: effects.progressOf,
    }),
    restore: ({ places, chats }, isCopied) => {
      for (const { place, drafts: kept } of places) drafts.restore(place, kept);
      for (const chat of chats) restoreUnsent(chat, isCopied);
      announce();
    },
    getOutbox,
    write: (scope, submission, afterSequence) => {
      scopes.set(placeOf(scope), scope);
      apply(scope, { kind: "write", submission, afterSequence });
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
      listDrafts().some((draft) => hasContent({ ...draft, files: [] })),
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
              entry.mayHaveArrived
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
    openChat: (scope) => {
      openChats.add(placeOf(scope));
      forgetTold(placeOf(scope));
      return () => {
        openChats.delete(placeOf(scope));
        setTimeout(() => moveRefusedIntoToast(scope), 0);
      };
    },
    clear,
  };
}
