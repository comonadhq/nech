import { createChatMemory, type SendOutcome } from "../../src/lib/chat-memory";
import type { ChatScope } from "../../src/lib/chat-scope";
import type { ChosenFile } from "../../src/lib/chosen-files";
import type { FileProgress } from "../../src/lib/file-sending";
import { writeTexts } from "../../src/lib/kept-texts";
import {
  createPendingSubmission,
  type PendingSubmission,
} from "../../src/lib/pending-send";
import {
  createTextKeeper,
  type KeptStore,
  type TextKeeper,
} from "../../src/lib/text-keeper";
import { createTextLock } from "../../src/lib/text-lock";
import { readKeptTexts } from "../../src/lib/read-kept-texts";

const keyOf = (sign: string): string =>
  Buffer.alloc(32, sign).toString("base64url");
export const KEY = keyOf("k");
export const NEW_KEY = keyOf("n");

export const OFFICE: ChatScope = {
  workspaceId: "w1",
  workspaceSlug: "northwind",
  participantId: "alice-in-w1",
  conversationId: "office",
  label: "#office",
  href: "/w/northwind/channels/office",
};

export interface TabStorage extends KeptStore {
  readonly peek: () => string | null;
  readonly put: (locked: string | null) => void;
}

export function createTabStorage(): TabStorage {
  let kept: string | null = null;
  return {
    read: () => kept,
    write: (locked) => {
      kept = locked;
    },
    remove: () => {
      kept = null;
    },
    peek: () => kept,
    put: (locked) => {
      kept = locked;
    },
  };
}

const lastTabs = new Map<TabStorage, TextKeeper>();
const ROUNDS = 6;

export async function settle(): Promise<void> {
  for (let round = 0; round < ROUNDS; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.all([...lastTabs.values()].map((tab) => tab.save()));
  }
}

export async function until(isTrue: () => boolean): Promise<void> {
  const end = Date.now() + 5_000;
  while (!isTrue() && Date.now() < end)
    await new Promise((resolve) => setTimeout(resolve, 5));
}

export const chosen = (name: string): ChosenFile => ({
  id: `id-${name}`,
  file: new File(["1"], name),
  name,
  refusal: null,
});

export function openTab(
  store: TabStorage,
  {
    person = "alice",
    key = KEY,
    outcomes = [],
    progress = {},
    hasFirstTab = false,
    isRefusedBeforeFiles = false,
    mayBeSignedOut = () => false,
    askForKey = async () => null,
    onLock = () => undefined,
  }: {
    readonly person?: string;
    readonly key?: string | null;
    readonly outcomes?: readonly (SendOutcome | "never")[];
    readonly progress?: Readonly<Record<string, FileProgress>>;
    readonly hasFirstTab?: boolean;
    readonly isRefusedBeforeFiles?: boolean;
    readonly mayBeSignedOut?: () => boolean;
    readonly askForKey?: () => Promise<string | null>;
    readonly onLock?: () => void;
  } = {},
) {
  const queue = [...outcomes];
  const restored = new Map<string, FileProgress>();
  const progressOf = ({ id, name }: ChosenFile): FileProgress =>
    restored.get(id) ?? progress[name] ?? { kind: "uploading" };
  const sent: PendingSubmission[] = [];
  const keptAtSend: (string | null)[] = [];
  const told: string[] = [];
  const memory = createChatMemory({
    send: async (_scope, submission, _signal, tellMessageGoesOut) => {
      if (
        !isRefusedBeforeFiles &&
        (submission.files ?? []).some(
          (file) => progressOf(file).kind !== "ready",
        )
      )
        return new Promise(() => undefined);
      await tellMessageGoesOut();
      sent.push(submission);
      keptAtSend.push(store.peek());
      const outcome = queue.shift() ?? {
        kind: "sent",
        messageId: "m",
        sequence: "8",
      };
      return outcome === "never" ? new Promise(() => undefined) : outcome;
    },
    dropFiles: async (_scope, files) => {
      for (const file of files) {
        const last = progressOf(file);
        if ("stored" in last && last.stored !== null)
          told.push(`takes back ${last.stored.artefactId}`);
      }
    },
    keepFilesAfterAll: () => undefined,
    nameFiles: () => undefined,
    forgetFiles: () => undefined,
    refreshFeed: () => undefined,
    tellRefused: (_scope, { text }, mayHaveArrived) =>
      told.push(`${mayHaveArrived ? "unclear" : "refused"}: ${text}`),
    tellFailedElsewhere: ({ label }, state) => told.push(`${state}: ${label}`),
    forgetFailedElsewhere: () => undefined,
    progressOf,
    restoreFiles: (files) => {
      for (const { id, progress: last } of files) restored.set(id, last);
    },
    saveCopy: () => keeper.save(),
    endSession: () => keeper.endSession(),
    leave: () => told.push("left"),
  });
  const keeper = createTextKeeper({
    store,
    createLock: async (lockKey, personId) => {
      const lock = await createTextLock(lockKey, personId);
      return lock === null
        ? null
        : {
            open: lock.open,
            lock: (text) => {
              const locked = lock.lock(text);
              onLock();
              return locked;
            },
          };
    },
    askForKey,
    takeCopy: () => writeTexts({ ...memory.listTexts(), pageId: "a page" }),
    isCopied: async () => hasFirstTab,
    mayBeSignedOut,
    restore: (copy, isCopied) => {
      const kept = readKeptTexts(copy);
      if (kept !== null) memory.restore(kept, isCopied);
    },
    pauseMs: 1,
  });
  memory.subscribe(keeper.change);
  lastTabs.set(store, keeper);
  keeper.start(person, key);
  const press = (scope: ChatScope = OFFICE) => {
    const draft = memory.getDraft(scope);
    if (draft.messageKey === null) throw new Error("Nothing to send");
    memory.write(
      scope,
      createPendingSubmission({
        idempotencyKey: draft.messageKey,
        conversationId: scope.conversationId,
        channelSlug: "office",
        channelName: "Office",
        text: draft.text,
        artefactVersionIds: draft.artefactVersionIds,
        files: draft.files,
      }),
      "7",
    );
    memory.setDraft(scope, {
      text: "",
      artefactVersionIds: [],
      files: [],
      missingFiles: [],
      messageKey: null,
    });
  };
  return { memory, keeper, sent, told, keptAtSend, press };
}

export async function readLocked(
  locked: string | null,
  key = KEY,
  person = "alice",
): Promise<string | null> {
  const lock = await createTextLock(key, person);
  return locked === null || lock === null ? null : lock.open(locked);
}
