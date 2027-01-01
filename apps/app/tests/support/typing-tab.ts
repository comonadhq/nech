import {
  createChatMemory,
  EMPTY_DRAFT,
  type ChatScope,
  type SendOutcome,
} from "../../src/lib/chat-memory";
import type { ChosenFile } from "../../src/lib/chosen-files";
import { createFileSending } from "../../src/lib/file-sending";
import { sendWithFiles } from "../../src/lib/file-upload";
import { readTexts, writeTexts } from "../../src/lib/kept-texts";
import {
  createPendingSubmission,
  type PendingSubmission,
} from "../../src/lib/pending-send";
import {
  createTextKeeper,
  type KeptStore,
  type TextKeeper,
} from "../../src/lib/text-keeper";

const keyOf = (sign: string): string =>
  Buffer.alloc(32, sign).toString("base64url");
export const KEY = keyOf("k");
export const KEY_OF_THE_NEXT_SESSION = keyOf("n");

export const OFFICE: ChatScope = {
  workspaceId: "w1",
  workspaceSlug: "northwind",
  participantId: "alice-in-w1",
  conversationId: "office",
  label: "#office",
  href: "/w/northwind/channels/office",
};

export interface TabStorage extends KeptStore {
  readonly put: (locked: string | null) => void;
}

export function createTabStorage(): TabStorage {
  let kept: string | null = null;
  const put = (locked: string | null) => {
    kept = locked;
  };
  return { read: () => kept, write: put, remove: () => put(null), put };
}

const lastTabs = new Map<TabStorage, TextKeeper>();
const ROUNDS = 8;

export async function settle(): Promise<void> {
  for (let round = 0; round < ROUNDS; round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.all([...lastTabs.values()].map((tab) => tab.save()));
  }
}

export const chosen = (name: string): ChosenFile => ({
  id: `id-${name}`,
  file: new File(["1"], name),
  name,
  refusal: null,
});

type Answer = SendOutcome | "never";

export function openTab(
  store: TabStorage,
  {
    person = "alice",
    key = KEY,
    answers = [],
    openChats = [],
  }: {
    readonly person?: string;
    readonly key?: string;
    readonly answers?: readonly Answer[];
    readonly openChats?: readonly ChatScope[];
  } = {},
) {
  const queue = [...answers];
  const sent: PendingSubmission[] = [];
  const keptAtSend: (string | null)[] = [];
  const told: string[] = [];
  const files = createFileSending({
    upload: (_scope, _file, _key, person) =>
      new Promise((_resolve, reject) => {
        person.addEventListener("abort", () => reject(new Error("ended")));
      }),
    lookForFile: async () => ({ kind: "none" }),
    readScans: async () => ({ kind: "no-answer" }),
    takeBack: async () => true,
    tellNotTakenBack: () => undefined,
    wait: async () => undefined,
  });
  const memory = createChatMemory({
    send: sendWithFiles(files, async (_scope, submission) => {
      await keeper.save();
      sent.push(submission);
      keptAtSend.push(store.read());
      const answer = queue.shift() ?? {
        kind: "sent",
        messageId: "m",
        sequence: "8",
      };
      return answer === "never" ? new Promise(() => undefined) : answer;
    }),
    dropFiles: files.takeBack,
    keepFilesAfterAll: files.keepAfterAll,
    nameFiles: files.name,
    forgetFiles: () => {
      files.clear();
      keeper.forget();
    },
    refreshFeed: () => undefined,
    tellRefused: ({ label }, { text }) =>
      told.push(`refused in ${label}: ${text}`),
    tellFailedElsewhere: ({ label }) => told.push(`waits in ${label}`),
    forgetFailedElsewhere: () => undefined,
    leave: () => told.push("left"),
  });
  const keeper = createTextKeeper({
    store,
    takeCopy: () => writeTexts(memory.listTexts()),
    restore: (copy) => memory.restore(readTexts(copy)),
  });
  memory.subscribe(keeper.change);
  for (const scope of openChats) memory.openChat(scope);
  lastTabs.set(store, keeper);
  keeper.start(person, key);
  const press = (scope: ChatScope = OFFICE) => {
    const draft = memory.getDraft(scope);
    memory.write(
      scope,
      createPendingSubmission({
        idempotencyKey: draft.messageKey,
        conversationId: scope.conversationId,
        channelSlug: "office",
        channelName: "Office",
        text: draft.text,
        broadcastToChannel: draft.isAlsoForChannel,
        artefactVersionIds: draft.artefactVersionIds,
        files: draft.files.filter(({ refusal }) => refusal === null),
      }),
      "7",
      draft.mayHaveArrived,
    );
    memory.setDraft(scope, EMPTY_DRAFT);
  };
  const type = (text: string, scope: ChatScope = OFFICE) =>
    memory.setDraft(scope, { text });
  const read = (scope: ChatScope = OFFICE) => {
    const seen = ({
      text,
      messageKey,
      mayHaveArrived,
      files: shown,
    }: ReturnType<typeof memory.getDraft>) => ({
      text,
      messageKey,
      mayHaveArrived,
      files: shown.map(({ name, refusal }) => `${name}: ${refusal ?? "goes"}`),
    });
    return {
      field: seen(memory.getDraft(scope)),
      older: memory.getOlder(scope).map(seen),
    };
  };
  return { memory, keeper, sent, told, keptAtSend, press, type, read };
}
