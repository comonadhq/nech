import { describe, expect, test } from "bun:test";
import { threadScopeOf } from "../src/lib/chat-scope";
import { chooseAgainWords } from "../src/lib/chosen-files";
import { EMPTY_DRAFT } from "../src/lib/drafts";
import {
  COPIED_REASON,
  NO_ANSWER_REASON,
  NOT_SENT_REASON,
} from "../src/lib/kept-texts";
import { SIGNED_OUT_UNCLEAR_REASON, USED_KEY_REASON } from "../src/lib/outbox";
import {
  chosen,
  createTabStorage,
  KEY,
  NEW_KEY,
  OFFICE,
  openTab,
  readLocked,
  settle,
  until,
} from "./support/typing-tab";

const THREAD = threadScopeOf(OFFICE, "root");
const readyFile = (name: string) => ({
  [name]: {
    kind: "ready" as const,
    stored: { artefactId: `stored ${name}`, versionId: `version ${name}` },
  },
});
const unsentOf = ({ memory }: ReturnType<typeof openTab>) =>
  memory.getOutbox(OFFICE).map(({ submission, status, mayHaveArrived }) => ({
    text: submission.text,
    key: submission.idempotencyKey,
    files: [
      ...(submission.artefactVersionIds ?? []),
      ...(submission.files ?? []).map(({ name }) => name),
    ],
    status: status.kind === "failed" ? status.reason : status.kind,
    mayHaveArrived,
  }));

describe("a typed text after a load of the page", () => {
  test("[control:text-back-draft] the text of a chat and of a thread come back in their fields, and a new file only as a name", async () => {
    const store = createTabStorage();
    const { memory } = openTab(store);
    await settle();
    memory.setDraft(OFFICE, {
      text: "The off",
      artefactVersionIds: ["stored-1"],
      files: [
        chosen("prices.csv"),
        { ...chosen("huge.zip"), refusal: "This file is too large" },
      ],
      leftOutCount: 2,
    });
    memory.setDraft(THREAD, { text: "A reply", isAlsoForChannel: true });
    const { messageKey } = memory.getDraft(OFFICE);
    memory.setDraft(OFFICE, { text: "The offer for the fair" });
    await until(() => store.peek() !== null);
    expect(store.peek()).not.toContain("offer");

    const back = openTab(store);
    await settle();
    expect(back.memory.getDraft(OFFICE)).toEqual({
      ...EMPTY_DRAFT,
      text: "The offer for the fair",
      artefactVersionIds: ["stored-1"],
      files: [
        {
          id: "id-huge.zip",
          file: null,
          name: "huge.zip",
          refusal: "This file is too large",
        },
      ],
      missingFiles: ["prices.csv"],
      messageKey,
    });
    expect(back.memory.getDraft(THREAD)).toMatchObject({
      text: "A reply",
      isAlsoForChannel: true,
    });
  });

  test("[control:text-back-missing-files] each new choice takes one file from the list, also when two files have the same name", async () => {
    const store = createTabStorage();
    const { memory } = openTab(store);
    await settle();
    const [first, second] = ["1", "2"].map((id) => ({
      ...chosen("image.jpg"),
      id,
    }));
    if (first === undefined || second === undefined) throw new Error("No file");
    memory.setDraft(OFFICE, { text: "Two photos", files: [first, second] });
    await settle();
    const back = openTab(store);
    await settle();
    const missing = () => back.memory.getDraft(OFFICE).missingFiles;
    expect(missing()).toEqual(["image.jpg", "image.jpg"]);
    expect(chooseAgainWords(missing())).toBe(
      "Choose image.jpg (2 files) again, because the page was closed.",
    );
    const again = { ...chosen("image.jpg"), id: "3" };
    back.memory.setDraft(OFFICE, { files: [again] });
    back.memory.setDraft(OFFICE, { text: "Two photos of the van" });
    expect(missing()).toEqual(["image.jpg"]);
    back.memory.setDraft(OFFICE, {
      files: [again, { ...chosen("image.jpg"), id: "4" }],
    });
    expect(missing()).toEqual([]);
  });

  test("[control:text-back-blank] a field with only a space never waits as an older text", async () => {
    const store = createTabStorage();
    const { memory } = openTab(store);
    await settle();
    memory.setDraft(OFFICE, { text: " \n" });
    memory.writeEarly(OFFICE, "Early");
    expect(memory.getOlderDrafts(OFFICE)).toEqual([]);
    memory.setDraft(OFFICE, { text: " " });
    await settle();
    expect(store.peek()).toBeNull();
  });

  test("[control:text-back-early] an early text keeps its field, and each older one waits until the person decides", async () => {
    const store = createTabStorage();
    const first = openTab(store);
    await settle();
    first.memory.setDraft(OFFICE, { text: "Old" });
    await settle();

    const early = openTab(store);
    early.memory.writeEarly(OFFICE, "Early");
    await settle();
    const texts = () => [
      early.memory.getDraft(OFFICE).text,
      ...early.memory.getOlderDrafts(OFFICE).map(({ text }) => text),
    ];
    expect(texts()).toEqual(["Early", "Old"]);
    early.memory.bringBack(OFFICE);
    expect(texts()).toEqual(["Old", "Early"]);
    await settle();

    const again = openTab(store);
    await settle();
    again.memory.writeEarly(OFFICE, "Typed before the page was live");
    expect(again.memory.getOlderDrafts(OFFICE).map(({ text }) => text)).toEqual(
      ["Old", "Early"],
    );
    again.memory.deleteOlder(OFFICE);
    expect(again.memory.getOlderDrafts(OFFICE).map(({ text }) => text)).toEqual(
      ["Early"],
    );
  });

  test("[control:text-back-one-message] a message leaves only after a copy that has it, and an older copy sends it with the same key", async () => {
    const store = createTabStorage();
    const { memory, keptAtSend, sent, press } = openTab(store);
    await settle();
    memory.setDraft(OFFICE, { text: "The invoice is paid" });
    await settle();
    const olderCopy = store.peek();
    press();
    await settle();
    const atSend = await readLocked(keptAtSend[0] ?? null);
    expect(atSend).toContain(NO_ANSWER_REASON);
    expect(atSend).toContain('"mayHaveArrived":true');
    expect(store.peek()).toBeNull();

    store.put(olderCopy);
    const back = openTab(store);
    await settle();
    back.press();
    await settle();
    expect(back.sent[0]?.idempotencyKey).toBe(sent[0]?.idempotencyKey ?? "");
  });

  test("[control:text-back-unsent] an unsent message comes back with Retry and its first key, and says if it perhaps arrived", async () => {
    const store = createTabStorage();
    const { memory, press } = openTab(store, {
      outcomes: ["never"],
      progress: readyFile("ready.pdf"),
    });
    await settle();
    memory.setDraft(OFFICE, { text: "One", files: [chosen("ready.pdf")] });
    const keys = [memory.getDraft(OFFICE).messageKey];
    press();
    memory.setDraft(OFFICE, { text: "Two", artefactVersionIds: ["stored-1"] });
    keys.push(memory.getDraft(OFFICE).messageKey);
    press();
    memory.setDraft(OFFICE, { text: "Three", files: [chosen("prices.csv")] });
    keys.push(memory.getDraft(OFFICE).messageKey);
    press();
    await settle();

    const back = openTab(store);
    await settle();
    expect(unsentOf(back)).toEqual([
      {
        text: "One",
        key: keys[0] ?? "",
        files: ["ready.pdf"],
        status: NO_ANSWER_REASON,
        mayHaveArrived: true,
      },
      {
        text: "Two",
        key: keys[1] ?? "",
        files: ["stored-1"],
        status: NOT_SENT_REASON,
        mayHaveArrived: false,
      },
    ]);
    expect(back.memory.getDraft(OFFICE)).toMatchObject({
      text: "Three",
      missingFiles: ["prices.csv"],
      messageKey: keys[2],
    });
    expect(back.told).toEqual(["not sent: #office"]);
    expect(back.sent).toEqual([]);
    back.memory.remove(OFFICE, keys[0] ?? "");
    await settle();
    expect(back.told).toEqual(["not sent: #office"]);
    back.memory.retry(OFFICE, keys[1] ?? "");
    await settle();
    expect(back.sent.map(({ idempotencyKey }) => idempotencyKey)).toEqual([
      keys[1] ?? "",
    ]);
  });

  test("[control:text-back-file-goes-back] Delete takes the file of an unsent message back after a load, but not in a copied tab", async () => {
    const store = createTabStorage();
    const { memory, press } = openTab(store, {
      outcomes: [{ kind: "failed", reason: "Busy", mayHaveArrived: false }],
      progress: readyFile("salaries.xlsx"),
    });
    memory.openChat(OFFICE);
    await settle();
    memory.setDraft(OFFICE, { files: [chosen("salaries.xlsx")] });
    const key = memory.getDraft(OFFICE).messageKey ?? "";
    press();
    await settle();
    const copy = store.peek();
    for (const hasFirstTab of [false, true]) {
      store.put(copy);
      const back = openTab(store, { hasFirstTab });
      back.memory.openChat(OFFICE);
      await settle();
      expect(unsentOf(back)).toMatchObject([
        {
          files: ["salaries.xlsx"],
          status: hasFirstTab ? COPIED_REASON : "Busy",
          mayHaveArrived: hasFirstTab,
        },
      ]);
      back.memory.remove(OFFICE, key);
      await settle();
      expect(back.told).toEqual(
        hasFirstTab ? [] : ["takes back stored salaries.xlsx"],
      );
    }
  });

  test("[control:text-back-refused-file] a file that Nech refused keeps its reason, and the text comes back into the field when no other file is there", async () => {
    const REFUSED = "Nech did not take this file";
    const refused = {
      "setup.exe": { kind: "failed" as const, reason: REFUSED, stored: null },
    };
    for (const names of [["setup.exe"], ["prices.csv", "setup.exe"]]) {
      const store = createTabStorage();
      const { memory, press } = openTab(store, {
        progress: { ...refused, ...readyFile("prices.csv") },
      });
      memory.openChat(OFFICE);
      await settle();
      memory.setDraft(OFFICE, {
        text: "Install this",
        files: names.map(chosen),
      });
      press();
      await settle();
      const back = openTab(store);
      await settle();
      const { text, files, missingFiles } = back.memory.getDraft(OFFICE);
      if (names.length === 1) {
        expect(unsentOf(back)).toEqual([]);
        expect({ text, missingFiles }).toEqual({
          text: "Install this",
          missingFiles: [],
        });
        expect(files).toMatchObject([{ name: "setup.exe", refusal: REFUSED }]);
      } else {
        expect(text).toBe("");
        expect(unsentOf(back)).toMatchObject([
          { text: "Install this", files: names },
        ]);
      }
    }
  });

  test("[control:text-back-field-note] a message that is a text in its field again gets a note when a different chat is open", async () => {
    const store = createTabStorage();
    const { memory, press } = openTab(store);
    await settle();
    memory.setDraft(OFFICE, { text: "With a photo", files: [chosen("a.jpg")] });
    press();
    await settle();
    const back = openTab(store);
    await settle();
    expect(back.told).toEqual(["back in the field: #office"]);
    const later = openTab(store);
    await settle();
    expect(later.told).toEqual([]);
    expect(later.memory.getDraft(OFFICE).text).toBe("With a photo");
  });

  test.each([
    ["with only a text", []],
    ["with a file that did not arrive", [chosen("prices.csv")]],
  ])(
    "[control:text-back-refused] a message to a chat that the person lost comes back as a note, %s",
    async (_name, files) => {
      const store = createTabStorage();
      const { memory, press } = openTab(store, {
        outcomes: [
          {
            kind: "failed",
            reason: "No access",
            mayHaveArrived: false,
            isRefused: true,
          },
        ],
        isRefusedBeforeFiles: files.length > 0,
      });
      memory.openChat(OFFICE);
      await settle();
      memory.setDraft(OFFICE, { text: "To a lost chat", files });
      press();
      await settle();

      const back = openTab(store);
      await settle();
      expect(back.told).toEqual(["refused: To a lost chat"]);
      expect(unsentOf(back)).toEqual([]);
    },
  );
});

describe("the person of a kept text", () => {
  test.each([
    ["a different person", { person: "bob", key: NEW_KEY }],
    ["a different person with the same key", { person: "bob", key: KEY }],
    ["the same person with a new key", { person: "alice", key: NEW_KEY }],
  ])(
    "[control:text-back-one-person] %s finds no text, and the old one is deleted",
    async (_name, next) => {
      const store = createTabStorage();
      openTab(store).memory.setDraft(OFFICE, { text: "Only for Alice" });
      await settle();
      expect(store.peek()).not.toBeNull();
      const other = openTab(store, next);
      await settle();
      expect(other.memory.getDraft(OFFICE)).toBe(EMPTY_DRAFT);
      expect(store.peek()).toBeNull();
    },
  );

  test("[control:text-back-second-person] a page of Alice never locks her text with the key of Bob", async () => {
    const store = createTabStorage();
    const { memory, keeper } = openTab(store);
    await settle();
    memory.setDraft(OFFICE, { text: "Only for Alice" });
    await settle();
    keeper.start("bob", NEW_KEY);
    memory.setDraft(OFFICE, { text: "Only for Alice, and longer" });
    await keeper.save();
    await settle();
    expect(store.peek()).toBeNull();
  });

  test("[control:text-back-new-key] a new key of the same person locks the texts again", async () => {
    const store = createTabStorage();
    let next: string | null = null;
    const { memory, keeper } = openTab(store, { askForKey: async () => next });
    await settle();
    memory.setDraft(OFFICE, { text: "Typed with the first key" });
    await settle();
    await keeper.look();
    expect(await readLocked(store.peek(), KEY)).toContain("first key");
    next = NEW_KEY;
    await keeper.look();
    expect(await readLocked(store.peek(), NEW_KEY)).toContain("first key");

    const back = openTab(store, { key: NEW_KEY });
    await settle();
    expect(back.memory.getDraft(OFFICE).text).toBe("Typed with the first key");
  });

  test("[control:text-back-no-key] with no key the page keeps nothing and deletes nothing, and a later key starts it", async () => {
    const store = createTabStorage();
    openTab(store).memory.setDraft(OFFICE, { text: "Before" });
    await settle();
    const before = store.peek();
    let next: string | null = null;
    const { memory, keeper } = openTab(store, {
      key: null,
      askForKey: async () => next,
    });
    await settle();
    memory.setDraft(OFFICE, { text: "Now" });
    await settle();
    expect(store.peek()).toBe(before);
    next = KEY;
    await keeper.look();
    expect(memory.getDraft(OFFICE).text).toBe("Now");
    expect(memory.getOlderDrafts(OFFICE).map(({ text }) => text)).toEqual([
      "Before",
    ]);
  });

  test.each(["", "v1.a.b", "no text of this app"])(
    "[control:text-back-damaged] a damaged text %p shows nothing and goes away",
    async (damaged) => {
      const store = createTabStorage();
      store.put(damaged);
      const { memory } = openTab(store);
      await settle();
      expect(memory.getDraft(OFFICE)).toBe(EMPTY_DRAFT);
      expect(store.peek()).toBeNull();
    },
  );
});

describe("the end of a session", () => {
  test("[control:text-back-session-end] an ended session keeps the last text, and a sign-out deletes it", async () => {
    const store = createTabStorage();
    const { memory, keeper } = openTab(store);
    await settle();
    memory.setDraft(OFFICE, { text: "Typed just now" });
    keeper.endSession();
    memory.clear();
    await settle();
    let onLock = () => undefined;
    const back = openTab(store, { onLock: () => onLock() });
    await settle();
    expect(back.memory.getDraft(OFFICE).text).toBe("Typed just now");

    onLock = () => {
      back.keeper.forget();
      return undefined;
    };
    back.memory.setDraft(OFFICE, { text: "A write that runs" });
    await back.keeper.save();
    expect(store.peek()).toBeNull();
  });

  test("[control:text-back-signed-out-send] a message that met the end of the session waits for the next one, and did not arrive", async () => {
    const store = createTabStorage();
    const { memory, press, told } = openTab(store, {
      outcomes: [{ kind: "signed-out" }],
    });
    await settle();
    memory.setDraft(OFFICE, { text: "Sent too late" });
    press();
    await settle();
    expect(told).toEqual(["left"]);
    expect(memory.getOutbox(OFFICE)).toEqual([]);

    const back = openTab(store);
    await settle();
    expect(unsentOf(back)).toMatchObject([
      { text: "Sent too late", mayHaveArrived: false },
    ]);
  });
});

describe("a sign-out with no answer", () => {
  test("[control:text-back-sign-out-unclear] the texts go away when the next call says that the person is out", async () => {
    const store = createTabStorage();
    const { memory, keeper } = openTab(store, { mayBeSignedOut: () => true });
    await settle();
    memory.setDraft(OFFICE, { text: "Before the sign-out" });
    await settle();
    expect(store.peek()).not.toBeNull();
    keeper.endSession();
    await settle();
    expect(store.peek()).toBeNull();
  });

  test("[control:text-back-signed-out-retry] a Retry that meets the end of the session does not say that the message did not go out", async () => {
    const store = createTabStorage();
    const { memory, press, sent } = openTab(store, {
      outcomes: [
        { kind: "failed", reason: "No answer", mayHaveArrived: true },
        { kind: "signed-out" },
      ],
    });
    await settle();
    memory.setDraft(OFFICE, { text: "Perhaps there" });
    press();
    await settle();
    memory.retry(OFFICE, sent[0]?.idempotencyKey ?? "");
    await settle();
    const back = openTab(store);
    await settle();
    expect(unsentOf(back)).toMatchObject([
      { status: SIGNED_OUT_UNCLEAR_REASON, mayHaveArrived: true },
    ]);
    expect(back.told).toEqual(["unclear: #office"]);
  });
});

describe("a key that the server knows already", () => {
  test("[control:text-key-used] a changed text goes out with a new key one time", async () => {
    const { memory, sent, press } = openTab(createTabStorage(), {
      outcomes: [
        { kind: "key-used" },
        { kind: "sent", messageId: "m", sequence: "8" },
        { kind: "key-used" },
        { kind: "key-used" },
      ],
    });
    memory.setDraft(OFFICE, { text: "Changed in a copied tab" });
    press();
    await settle();
    expect(new Set(sent.map(({ idempotencyKey: key }) => key)).size).toBe(2);
    expect(sent.map(({ text }) => text)).toEqual([
      "Changed in a copied tab",
      "Changed in a copied tab",
    ]);
    memory.setDraft(OFFICE, { text: "A server that always refuses" });
    press();
    await settle();
    expect(sent).toHaveLength(4);
    expect(memory.getOutbox(OFFICE).at(-1)?.status).toMatchObject({
      reason: USED_KEY_REASON,
    });
  });

  test("[control:text-key-used-unclear] a message that perhaps arrived, or that has a file, goes out with a second key only after Retry", async () => {
    for (const files of [[], [chosen("prices.csv")]]) {
      const { memory, sent, press } = openTab(createTabStorage(), {
        outcomes: [
          ...(files.length === 0
            ? [
                {
                  kind: "failed" as const,
                  reason: "No answer",
                  mayHaveArrived: true,
                },
              ]
            : []),
          { kind: "key-used" },
        ],
        progress: readyFile("prices.csv"),
      });
      memory.setDraft(OFFICE, { text: "Perhaps there", files });
      press();
      await settle();
      const firstKey = sent[0]?.idempotencyKey ?? "";
      if (files.length === 0) memory.retry(OFFICE, firstKey);
      await settle();
      const before = sent.length;
      const [entry] = memory.getOutbox(OFFICE);
      expect(entry).toMatchObject({
        mayHaveArrived: false,
        status: { kind: "failed", reason: USED_KEY_REASON },
      });
      expect(new Set(sent.map(({ idempotencyKey: key }) => key)).size).toBe(1);
      memory.retry(OFFICE, entry?.submission.idempotencyKey ?? "");
      await settle();
      expect(sent).toHaveLength(before + 1);
      expect(sent.at(-1)?.idempotencyKey).not.toBe(firstKey);
    }
  });
});
