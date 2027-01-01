import { describe, expect, test } from "bun:test";
import { EMPTY_DRAFT, threadScopeOf } from "../src/lib/chat-memory";
import { addFiles, CHOOSE_AGAIN } from "../src/lib/chosen-files";
import { createTextLock } from "../src/lib/text-lock";
import {
  chosen,
  createTabStorage,
  KEY,
  KEY_OF_THE_NEXT_SESSION,
  OFFICE,
  openTab,
  settle,
} from "./support/typing-tab";

const THREAD = threadScopeOf(OFFICE, "root");
const AGAIN = `prices.csv: ${CHOOSE_AGAIN}`;

async function openCopy(locked: string | null): Promise<string> {
  const lock = await createTextLock(KEY, "alice");
  return (locked === null ? null : await lock.open(locked)) ?? "";
}

const USED_KEY = {
  kind: "failed",
  reason: "Other",
  mayHaveArrived: false,
  needsNewKey: true,
} as const;

describe("a typed text after a load of the page", () => {
  test("[control:text-back-draft] the text of a chat and of a thread come back with their keys, and a new file only as a name", async () => {
    const store = createTabStorage();
    const { memory, read } = openTab(store);
    memory.setDraft(OFFICE, {
      text: "The off",
      artefactVersionIds: ["stored-1"],
      files: [
        chosen("prices.csv"),
        { ...chosen("huge.zip"), refusal: "30 MB. The limit is 25 MB" },
      ],
    });
    memory.setDraft(THREAD, { text: "A reply", isAlsoForChannel: true });
    const { messageKey } = read().field;
    memory.setDraft(OFFICE, { text: "The offer for the fair" });
    await settle();
    expect(store.read()).not.toContain("offer");

    const back = openTab(store);
    await settle();
    expect(back.memory.getDraft(OFFICE)).toMatchObject({
      artefactVersionIds: ["stored-1"],
      mayHaveArrived: false,
    });
    expect(back.read().field).toMatchObject({
      text: "The offer for the fair",
      messageKey,
      files: [AGAIN, "huge.zip: 30 MB. The limit is 25 MB"],
    });
    expect(back.memory.getDraft(THREAD)).toMatchObject({
      text: "A reply",
      isAlsoForChannel: true,
    });
    expect(back.told).toEqual([]);
  });

  test("[control:text-back-choose-again] each new choice takes one file from the list, also when two files have the same name", () => {
    const asked = ["1", "2"].map((id) => ({
      ...chosen("image.jpg"),
      id,
      refusal: CHOOSE_AGAIN,
    }));
    const choose = (chosenBefore: typeof asked) =>
      addFiles({
        chosen: chosenBefore,
        storedCount: 0,
        added: [new File(["1"], "image.jpg")],
        isPasted: false,
        now: new Date(0),
        newId: () => crypto.randomUUID(),
      }).files.map(({ refusal }) => refusal);
    expect(choose(asked)).toEqual([CHOOSE_AGAIN, null]);
    expect(choose(asked.slice(1))).toEqual([null]);
  });

  test("[control:text-back-early] an early text keeps its field, and the older ones wait until the person decides", async () => {
    const store = createTabStorage();
    openTab(store).type("Old");
    await settle();
    const { memory, type, read } = openTab(store);
    type("Early");
    await settle();
    const texts = () => [
      read().field.text,
      ...read().older.map(({ text }) => text),
    ];
    expect(texts()).toEqual(["Early", "Old"]);
    memory.bringBack(OFFICE);
    expect(texts()).toEqual(["Old", "Early"]);
    expect(memory.hasUnsentDraft()).toBe(true);
    type(" \n");
    memory.bringBack(OFFICE);
    expect(texts()).toEqual(["Early"]);
    memory.deleteOlder(OFFICE);
    memory.setDraft(OFFICE, EMPTY_DRAFT);
    await settle();
    expect(store.read()).toBeNull();
  });
});

describe("one text arrives one time", () => {
  test("[control:text-back-one-message] a message leaves only after its copy, and an older copy sends the same key again", async () => {
    const store = createTabStorage();
    const { type, press, read, sent, keptAtSend } = openTab(store);
    type("The invoice is paid");
    const { messageKey } = read().field;
    await settle();
    const olderCopy = store.read();
    press();
    await settle();
    expect(await openCopy(keptAtSend[0] ?? null)).toContain(
      '"mayHaveArrived":true',
    );
    expect(sent.map(({ idempotencyKey }) => idempotencyKey)).toEqual([
      messageKey,
    ]);
    expect(store.read()).toBeNull();

    store.put(olderCopy);
    const back = openTab(store);
    back.type("Good morning");
    await settle();
    back.press();
    back.memory.bringBack(OFFICE);
    back.press();
    await settle();
    expect(
      back.sent.map(({ text, idempotencyKey }) => [
        text,
        idempotencyKey === messageKey,
      ]),
    ).toEqual([
      ["Good morning", false],
      ["The invoice is paid", true],
    ]);
  });

  test("[control:text-back-unsent] an unsent message comes back as a text with its first key, and nothing goes out by itself", async () => {
    const store = createTabStorage();
    const { memory, type, press, read } = openTab(store, {
      answers: ["never"],
    });
    const keys: string[] = [];
    for (const text of ["One", "Two", "Three"]) {
      memory.setDraft(OFFICE, {
        text,
        files: text === "Three" ? [chosen("prices.csv")] : [],
      });
      keys.push(read().field.messageKey);
      press();
    }
    type("Four");
    keys.push(read().field.messageKey);
    await settle();

    const back = openTab(store);
    await settle();
    const [one = "", two = "", three = "", four = ""] = keys;
    expect(back.read()).toEqual({
      field: {
        text: "Four",
        messageKey: four,
        mayHaveArrived: false,
        files: [],
      },
      older: [
        { text: "One", messageKey: one, mayHaveArrived: true, files: [] },
        { text: "Two", messageKey: two, mayHaveArrived: false, files: [] },
        {
          text: "Three",
          messageKey: three,
          mayHaveArrived: false,
          files: [AGAIN],
        },
      ],
    });
    expect(new Set(back.told)).toEqual(new Set(["waits in #office"]));
    expect(back.sent).toEqual([]);
    await settle();
    const second = openTab(store);
    await settle();
    expect(new Set(second.told)).toEqual(new Set(["waits in #office"]));
    expect(openTab(store, { openChats: [OFFICE] }).told).toEqual([]);
  });

  test("[control:text-back-used-key] when the server has an earlier form, a changed text waits, and only Retry sends it with a new key", async () => {
    const { memory, type, press, sent } = openTab(createTabStorage(), {
      answers: [USED_KEY],
    });
    type("Changed after it arrived");
    memory.setDraft(OFFICE, { mayHaveArrived: true });
    press();
    await settle();
    expect(sent).toHaveLength(1);
    const [entry] = memory.getOutbox(OFFICE);
    expect(entry).toMatchObject({
      status: { kind: "failed", reason: "Other" },
      mayHaveArrived: false,
    });
    memory.retry(OFFICE, entry?.submission.idempotencyKey ?? "");
    await settle();
    expect(sent.map(({ text }) => text)).toEqual([
      "Changed after it arrived",
      "Changed after it arrived",
    ]);
    expect(sent[1]?.idempotencyKey).not.toBe(sent[0]?.idempotencyKey ?? "");
  });

  test("[control:text-back-used-key-load] after a load, a text whose key was used still warns, and Send asks the server with the first key", async () => {
    const store = createTabStorage();
    const before = openTab(store, { answers: [USED_KEY] });
    before.type("Changed after it arrived");
    before.memory.setDraft(OFFICE, { mayHaveArrived: true });
    before.press();
    await settle();
    const firstKey = before.sent[0]?.idempotencyKey ?? "";
    const back = openTab(store, { answers: [USED_KEY] });
    await settle();
    expect(back.read().field).toEqual({
      text: "Changed after it arrived",
      messageKey: firstKey,
      mayHaveArrived: true,
      files: [],
    });
    back.press();
    await settle();
    expect(back.sent.map((one) => one.idempotencyKey)).toEqual([firstKey]);
    expect(back.memory.getOutbox(OFFICE)[0]?.status).toMatchObject({
      kind: "failed",
      reason: "Other",
    });
    back.memory.retry(OFFICE, firstKey);
    await settle();
    expect(back.sent).toHaveLength(2);
    expect(back.sent[1]?.idempotencyKey).not.toBe(firstKey);
  });

  test("[control:text-back-still-unclear] a text that perhaps arrived stays unclear when the next try is refused", async () => {
    const store = createTabStorage();
    const { memory, type, press } = openTab(store, {
      answers: [{ kind: "failed", reason: "Busy", mayHaveArrived: false }],
    });
    type("Perhaps there");
    memory.setDraft(OFFICE, { mayHaveArrived: true });
    press();
    await settle();
    expect(memory.getOutbox(OFFICE)[0]?.mayHaveArrived).toBe(true);
    const back = openTab(store);
    await settle();
    expect(back.read().field.mayHaveArrived).toBe(true);
    back.memory.setDraft(OFFICE, { text: "" });
    expect(back.read().field).toMatchObject({
      messageKey: "",
      mayHaveArrived: false,
    });
  });

  test("[control:text-back-refused] a message to a chat that the person lost shows its text in a note, and the text stays kept", async () => {
    const store = createTabStorage();
    const { type, press } = openTab(store, {
      openChats: [OFFICE],
      answers: [
        {
          kind: "failed",
          reason: "No access",
          mayHaveArrived: false,
          isRefused: true,
        },
      ],
    });
    type("To a lost chat");
    press();
    await settle();
    const back = openTab(store);
    await settle();
    expect(back.told).toEqual(["refused in #office: To a lost chat"]);
    const later = openTab(store);
    await settle();
    expect(later.told).toEqual([]);
    expect(later.read().field.text).toBe("To a lost chat");
  });

  test("[control:text-back-chat-gone] a message whose chat left the list shows its text in a note, and the text is still there after a load", async () => {
    const store = createTabStorage();
    const { type, press, told, memory } = openTab(store, {
      answers: [{ kind: "failed", reason: "Busy", mayHaveArrived: false }],
    });
    memory.setChats(OFFICE.workspaceId, new Set([OFFICE.conversationId]));
    type("To a chat that goes away");
    press();
    await settle();
    memory.setChats(OFFICE.workspaceId, new Set());
    await settle();
    expect(told.at(-1)).toBe("refused in #office: To a chat that goes away");
    const back = openTab(store);
    await settle();
    expect(back.told).toEqual([]);
    expect(back.read().field.text).toBe("To a chat that goes away");
  });

  test("[control:text-back-full-storage] a message still goes out when the browser stores nothing", async () => {
    const full = createTabStorage();
    const { type, press, sent } = openTab({
      ...full,
      write: () => {
        throw new Error("QuotaExceededError");
      },
    });
    type("The storage is full");
    press();
    await settle();
    expect(sent).toHaveLength(1);
  });
});

describe("the person of a kept text", () => {
  test.each([
    ["a different person", "bob", KEY_OF_THE_NEXT_SESSION],
    ["a different person with the same key", "bob", KEY],
    ["the same person in the next session", "alice", KEY_OF_THE_NEXT_SESSION],
  ])(
    "[control:text-back-one-person] %s finds no text, and the old one is deleted",
    async (_name, person, key) => {
      const store = createTabStorage();
      openTab(store).type("Only for Alice");
      await settle();
      expect(store.read()).not.toBeNull();
      const other = openTab(store, { person, key });
      await settle();
      expect(other.memory.getDraft(OFFICE)).toBe(EMPTY_DRAFT);
      expect(store.read()).toBeNull();
    },
  );

  test("[control:text-back-first-key] a page never locks a text with a second key", async () => {
    const store = createTabStorage();
    const { type, keeper } = openTab(store);
    type("Only for Alice");
    await settle();
    keeper.start("bob", KEY_OF_THE_NEXT_SESSION);
    keeper.start("alice", KEY_OF_THE_NEXT_SESSION);
    type("Only for Alice, and longer");
    await settle();
    expect(await openCopy(store.read())).toContain("and longer");
  });

  test("[control:text-back-forget] the end of the session deletes the texts, also while a write runs", async () => {
    const store = createTabStorage();
    const { memory, keeper, type } = openTab(store);
    type("Before the sign-out");
    await settle();
    type("Before the sign-out, and longer");
    const running = keeper.save();
    await Promise.resolve();
    memory.clear();
    await running;
    await settle();
    expect(store.read()).toBeNull();
    type("After it");
    await settle();
    expect(store.read()).toBeNull();
  });

  test.each(["", "a.b", "no text of this app"])(
    "[control:text-back-damaged] a damaged text %p shows nothing and goes away",
    async (damaged) => {
      const store = createTabStorage();
      store.put(damaged);
      const { memory } = openTab(store);
      await settle();
      expect(memory.getDraft(OFFICE)).toBe(EMPTY_DRAFT);
      expect(store.read()).toBeNull();
    },
  );

  test("[control:text-back-other-form] a copy of a different form shows nothing", async () => {
    const store = createTabStorage();
    const lock = await createTextLock(KEY, "alice");
    for (const copy of [
      '{"version":2,"texts":[]}',
      '{"version":1,"texts":[{"place":"w1:alice-in-w1:office:","password":"x"}]}',
    ]) {
      store.put(await lock.lock(copy));
      const { memory } = openTab(store);
      await settle();
      expect(memory.getDraft(OFFICE)).toBe(EMPTY_DRAFT);
      expect(store.read()).toBeNull();
    }
  });
});

describe("[control:text-back-after-loss] a failed send after a reload", () => {
  const failed = {
    kind: "failed",
    reason: "Busy",
    mayHaveArrived: false,
  } as const;
  const listed = new Set([OFFICE.conversationId]);

  test("a second load in the open chat keeps the failed text until the chat goes away", async () => {
    const store = createTabStorage();
    const before = openTab(store, { openChats: [OFFICE], answers: [failed] });
    before.type("The invoice is paid");
    before.press();
    await settle();
    const first = openTab(store, { openChats: [OFFICE] });
    await settle();
    expect(first.read().field.text).toBe("The invoice is paid");
    const { memory, told } = openTab(store);
    const close = memory.openChat(OFFICE);
    memory.setChats(OFFICE.workspaceId, listed);
    await settle();
    memory.setChats(OFFICE.workspaceId, new Set());
    expect(told).toEqual([]);
    close();
    await settle();
    memory.setChats(OFFICE.workspaceId, new Set());
    expect(told).toEqual(["refused in #office: The invoice is paid"]);
    const back = openTab(store);
    back.memory.setChats(OFFICE.workspaceId, listed);
    await settle();
    expect(back.told).toEqual([]);
    expect(back.read().field.text).toBe("The invoice is paid");
  });

  test("only the older failed messages get notes, even if the workspace list arrives first", async () => {
    const store = createTabStorage();
    const before = openTab(store, {
      answers: [failed, failed, { ...failed, mayHaveArrived: true }],
    });
    for (const text of ["One", "Two", "Perhaps"]) {
      before.type(text);
      before.press();
      await settle();
    }
    before.type("Still typing");
    await settle();
    const back = openTab(store);
    back.memory.setWorkspaces([]);
    await settle();
    back.memory.setWorkspaces([]);
    expect(back.told.filter((line) => line.startsWith("refused"))).toEqual([
      "refused in #office: One",
      "refused in #office: Two",
    ]);
    expect(back.read().field.text).toBe("Still typing");
    expect(back.read().older.map(({ text }) => text)).toEqual([
      "One",
      "Two",
      "Perhaps",
    ]);
    expect(back.read().older.at(-1)?.mayHaveArrived).toBe(true);
  });

  test("a typed text beside a failed message never borrows its send history", async () => {
    const before = openTab(createTabStorage(), { answers: [failed] });
    before.type("The offer");
    before.press();
    await settle();
    before.type("Still typing");
    expect(before.memory.listTexts().map(({ sentFrom }) => sentFrom)).toEqual([
      null,
      OFFICE,
    ]);
  });

  test("editing or deleting a restored text ends its failed send", async () => {
    for (const change of ["New words", ""]) {
      const store = createTabStorage();
      const before = openTab(store, { answers: [failed] });
      before.type("The offer");
      before.press();
      await settle();
      const back = openTab(store, { openChats: [OFFICE] });
      await settle();
      back.type(change);
      await settle();
      const later = openTab(store);
      later.memory.setWorkspaces([]);
      await settle();
      expect(later.told).toEqual([]);
    }
  });
});
