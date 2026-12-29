import { describe, expect, test } from "bun:test";
import {
  createChatMemory,
  EMPTY_DRAFT,
  threadScopeOf,
  type ChatScope,
  type SendOutcome,
} from "../src/lib/chat-memory";
import type { ChosenFile } from "../src/lib/chosen-files";
import {
  createFileSending,
  type FileSendingEffects,
  type StoredFile,
  type UploadInParts,
  type UploadOutcome,
} from "../src/lib/file-sending";
import { browserFileEffects, sendWithFiles } from "../src/lib/file-upload";
import type { FileScan } from "../src/lib/file-words";
import { countRetried, isBehindFiles, STOPPED_REASON } from "../src/lib/outbox";
import {
  createPendingSubmission,
  type PendingSubmission,
} from "../src/lib/pending-send";

const office: ChatScope = {
  workspaceId: "w1",
  workspaceSlug: "northwind",
  participantId: "alice",
  conversationId: "office",
  label: "#office",
  href: "/w/northwind/channels/office",
};

const fileOf = (id: string): ChosenFile => ({
  id,
  file: new File(["x"], `${id}.jpg`),
  name: `${id}.jpg`,
  refusal: null,
});
const storedOf = (id: string): StoredFile => ({
  artefactId: `artefact-${id}`,
  versionId: `version-${id}`,
});
const storedAs = (id: string) =>
  ({ kind: "stored", stored: storedOf(id) }) as const;
const stored = (id: string): UploadOutcome => storedAs(id);
const thereAs = (id: string) =>
  ({ kind: "there", artefactId: storedOf(id).artefactId }) as const;
const CLEAN: FileScan = {
  scanStatus: "clean",
  scanVerdict: null,
  revoked: false,
};
const VIRUS: FileScan = {
  scanStatus: "quarantined",
  scanVerdict: "Eicar",
  revoked: false,
};
const CHECKING: FileScan = {
  scanStatus: "scanning",
  scanVerdict: null,
  revoked: false,
};
const FAILED_CHECK: FileScan = {
  scanStatus: "scan_failed",
  scanVerdict: null,
  revoked: false,
};

const STOPPED = {
  kind: "failed",
  reason: STOPPED_REASON,
  isStopped: true,
} as const;

const LOST_ANSWER = {
  kind: "failed",
  reason: "No answer",
  mayHaveArrived: true,
} as const;
const ARCHIVED = {
  kind: "failed",
  reason: "Archived",
  mayHaveArrived: false,
  isRefused: true,
} as const;
const USED_KEY = {
  kind: "failed",
  reason: "Used",
  mayHaveArrived: false,
  needsNewKey: true,
} as const;

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const neverStops = (): UploadInParts => ({
  stop: new AbortController().signal,
  tell: () => undefined,
});

type Upload = FileSendingEffects["upload"];

function createHarness({
  upload = async (_scope, file) => stored(file.id),
  scanOf = () => CLEAN,
  answers = [],
  takeBack = () => true,
  lookForFile = async () => ({ kind: "unknown" }),
  look = () => "read",
  onLook = () => undefined,
  waitsUntilStopped = false,
  isSecondTry = false,
}: {
  readonly upload?: Upload;
  readonly scanOf?: (versionId: string, read: number) => FileScan | undefined;
  readonly answers?: readonly (SendOutcome | Promise<SendOutcome>)[];
  readonly takeBack?: () => boolean | Promise<boolean>;
  readonly lookForFile?: FileSendingEffects["lookForFile"];
  readonly look?: () => "read" | "no-answer" | "no-access" | "signed-out";
  readonly onLook?: (files: readonly StoredFile[]) => void;
  readonly waitsUntilStopped?: boolean;
  readonly isSecondTry?: boolean;
} = {}) {
  const calls: string[] = [];
  const messages: PendingSubmission[] = [];
  const refused: { label: string; mayHaveArrived: boolean }[] = [];
  const toldElsewhere: string[] = [];
  const forgotten: string[] = [];
  const uploaded = new Set<string>();
  const queue = [...answers];
  let reads = 0;
  let waited = 0;
  const files = createFileSending({
    upload: async (scope, file, key, person, inParts) => {
      calls.push(`upload ${key}`);
      const outcome = await upload(scope, file, key, person, inParts);
      if (outcome.kind === "stored") uploaded.add(outcome.stored.versionId);
      return outcome;
    },
    lookForFile: async (scope, key) => {
      calls.push(`look for ${key}`);
      return lookForFile(scope, key);
    },
    readScans: async (_scope, waiting) => {
      reads += 1;
      onLook(waiting);
      const kind = look();
      if (kind !== "read") return { kind };
      const scans = new Map<string, FileScan>();
      for (const { versionId } of waiting) {
        const scan = scanOf(versionId, reads);
        if (scan !== undefined) scans.set(versionId, scan);
      }
      return { kind: "read", scans };
    },
    takeBack: async (_scope, { artefactId }) => {
      calls.push(`take back ${artefactId}`);
      return takeBack();
    },
    tellNotTakenBack: (_scope, { name }) => {
      calls.push(`still there ${name}`);
    },
    wait: async (ms, signal) => {
      waited += ms;
      if (waitsUntilStopped && !signal.aborted)
        await new Promise((resolve) => {
          signal.addEventListener("abort", resolve, { once: true });
        });
    },
  });
  const memory = createChatMemory({
    send: sendWithFiles(files, async (_scope, submission) => {
      messages.push(submission);
      calls.push("message");
      return queue.shift() ?? { kind: "sent", messageId: "m1", sequence: "8" };
    }),
    dropFiles: files.takeBack,
    keepFilesAfterAll: files.keepAfterAll,
    nameFiles: files.name,
    forgetFiles: files.clear,
    refreshFeed: () => undefined,
    tellRefused: ({ label }, { text, mayHaveArrived }) => {
      refused.push({ label, mayHaveArrived });
      calls.push(`refused in ${label}: ${text}`);
    },
    tellFailedElsewhere: ({ label }) => {
      toldElsewhere.push(label);
    },
    forgetFailedElsewhere: ({ label }) => {
      forgotten.push(label);
    },
    leave: () => {
      calls.push("leave");
    },
  });
  const writeAs = (key: string, text: string, ...ids: readonly string[]) =>
    memory.write(
      office,
      createPendingSubmission({
        idempotencyKey: key,
        conversationId: "office",
        channelSlug: "office",
        channelName: "Office",
        text,
        artefactVersionIds: ["from-the-chat"],
        files: ids.map(fileOf),
      }),
      "7",
      isSecondTry,
    );
  const write = (...ids: readonly string[]) =>
    writeAs("key", "The window of today", ...ids);
  return {
    memory,
    files,
    calls,
    messages,
    refused,
    toldElsewhere,
    forgotten,
    write,
    writeAs,
    listOpenFiles: () =>
      [...uploaded]
        .map((versionId) => versionId.replace("version-", ""))
        .filter((id) => !calls.includes(`take back artefact-${id}`)),
    countWaited: () => waited,
    status: () => memory.getOutbox(office)[0]?.status,
    kinds: (...ids: readonly string[]) =>
      ids.map((id) => files.getProgress(id).kind),
  };
}

describe("A file taken back after the upload", () => {
  const unavailable = {
    kind: "failed",
    reason: "A file is gone",
    isFileGone: true,
    mayHaveArrived: false,
  } as const;
  const revoked = { ...CLEAN, revoked: true };

  test("[control:chat-files-revoked-retry] one Retry finds the closed upload and keeps both good files and the text", async () => {
    const looks: string[][] = [];
    const run = createHarness({
      answers: [LOST_ANSWER, unavailable],
      onLook: (files) => looks.push(files.map(({ versionId }) => versionId)),
      scanOf: (id, read) => (read > 1 && id === "version-a" ? revoked : CLEAN),
      takeBack: () => false,
    });
    run.write("a", "b");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    expect(run.kinds("a", "b")).toEqual(["failed", "ready"]);
    expect(looks).toEqual([
      ["version-a", "version-b"],
      ["version-a", "version-b"],
    ]);
    expect(run.memory.getOutbox(office)[0]?.mayHaveArrived).toBe(true);
    expect(run.files.getProgress("a")).toEqual({
      kind: "failed",
      reason: "Somebody took this file back, so nobody can open it",
      stored: null,
    });
    run.memory.sendWithout(office, "key", [fileOf("a")]);
    await settle();
    expect(run.messages[2]).toMatchObject({
      text: "The window of today",
      artefactVersionIds: ["from-the-chat", "version-b"],
    });
    expect(run.calls).toEqual([
      "upload a:0",
      "upload b:0",
      "message",
      "message",
      "message",
    ]);
  });

  test("[control:chat-files-recheck-deleted] Delete leaves a revoked or quarantined upload alone", async () => {
    for (const scan of [
      revoked,
      VIRUS,
      { ...VIRUS, scanVerdict: "MALWARE_EXECUTABLE" },
      { ...VIRUS, scanVerdict: "MIME_SPOOFING_DETECTED" },
    ]) {
      const run = createHarness({
        answers: [unavailable],
        scanOf: (_, read) => (read === 1 ? CLEAN : scan),
        takeBack: () => false,
      });
      run.write("a");
      await settle();
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls).toEqual(["upload a:0", "message"]);
      expect(run.files.isHeld("version-a")).toBe(true);
    }
  });

  test("[control:chat-files-both-gone] the closed chat file can go after the closed upload", async () => {
    const run = createHarness({
      answers: [unavailable, unavailable],
      scanOf: (_, read) => (read === 1 ? CLEAN : revoked),
    });
    run.write("a");
    await settle();
    expect(run.status()).not.toHaveProperty("isFileGone", true);
    run.memory.sendWithout(office, "key", [fileOf("a")]);
    await settle();
    expect(run.messages[1]?.artefactVersionIds).toEqual(["from-the-chat"]);
    expect(run.status()).toMatchObject({ isFileGone: true });
    run.memory.sendWithout(office, "key", []);
    await settle();
    expect(run.messages[2]?.artefactVersionIds).toBeUndefined();
    expect(run.status()?.kind).toBe("sent");
  });

  test("[control:chat-files-recheck-offline] one unanswered read stops the send and Retry checks before posting again", async () => {
    let reads = 0;
    const run = createHarness({
      answers: [unavailable],
      look: () => (++reads === 2 ? "no-answer" : "read"),
      scanOf: (_, read) => (read === 1 ? CLEAN : revoked),
    });
    run.write("a");
    await settle();
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "No answer from the server. Check your connection and try again.",
    });
    expect(reads).toBe(2);
    expect(run.countWaited()).toBe(1_000);
    expect(run.kinds("a")).toEqual(["checking"]);
    run.memory.retry(office, "key");
    await settle();
    expect(run.kinds("a")).toEqual(["failed"]);
    expect(run.messages).toHaveLength(1);
  });

  test("[control:chat-files-recheck-partial] an incomplete check leaves only the uncertain upload to check on Retry", async () => {
    for (const missing of [undefined, CHECKING]) {
      const looks: string[][] = [];
      const run = createHarness({
        answers: [unavailable],
        onLook: (files) => looks.push(files.map(({ versionId }) => versionId)),
        scanOf: (id, read) => {
          if (read === 1 || id === "version-a") return CLEAN;
          return read === 2 ? missing : revoked;
        },
      });
      run.write("a", "b");
      await settle();
      expect(run.kinds("a", "b")).toEqual(["ready", "checking"]);
      expect(run.status()).toMatchObject({
        kind: "failed",
        reason:
          missing === undefined
            ? "No answer from the server. Check your connection and try again."
            : "The virus check needs more time. Try again in a minute.",
      });
      run.memory.retry(office, "key");
      await settle();
      expect(looks).toEqual([
        ["version-a", "version-b"],
        ["version-a", "version-b"],
        ["version-b"],
      ]);
      expect(run.kinds("a", "b")).toEqual(["ready", "failed"]);
      expect(run.messages).toHaveLength(1);
    }
  });

  test("[control:chat-files-recheck-session] a lost session or lost access during the read ends the send", async () => {
    for (const result of ["signed-out", "no-access"] as const) {
      let first = true;
      const run = createHarness({
        answers: [LOST_ANSWER, unavailable],
        look: () => (first ? "read" : result),
      });
      run.write("a");
      await settle();
      first = false;
      run.memory.retry(office, "key");
      await settle();
      expect(run.memory.getOutbox(office)).toEqual([]);
      if (result === "signed-out") expect(run.calls.at(-1)).toBe("leave");
      else
        expect(run.refused).toEqual([
          { label: "#office", mayHaveArrived: true },
        ]);
    }
  });

  test("[control:chat-files-stop-recheck] Stop leaves the upload for a fresh check on Retry", async () => {
    let stop = false;
    const run = createHarness({
      answers: [unavailable],
      onLook: () => {
        if (stop) run.memory.stop(office, "key");
        stop = true;
      },
    });
    run.write("a");
    await settle();
    expect(run.status()).toEqual(STOPPED);
    expect(run.kinds("a")).toEqual(["checking"]);
    stop = false;
    run.memory.retry(office, "key");
    await settle();
    expect(run.status()?.kind).toBe("sent");
  });
});

describe("A reply of a Thread", () => {
  test("[control:reply-draft-scope] a reply belongs to its own Thread, and the chat and the other Threads do not have it", () => {
    const { memory } = createHarness();
    const invoice = threadScopeOf(office, "invoice");
    memory.setDraft(invoice, { text: "I have it", isAlsoForChannel: true });
    memory.setDraft(office, { text: "Good morning" });
    expect(memory.getDraft(invoice)).toMatchObject({
      text: "I have it",
      isAlsoForChannel: true,
    });
    expect(memory.getDraft(office).text).toBe("Good morning");
    expect(memory.getDraft(threadScopeOf(office, "trip"))).toBe(EMPTY_DRAFT);
    expect(invoice.href).toBe("/w/northwind/channels/office?thread=invoice");
    expect(memory.getDraft({ ...invoice, participantId: "bob" })).toBe(
      EMPTY_DRAFT,
    );
    memory.clear();
    expect(memory.getDraft(invoice)).toBe(EMPTY_DRAFT);
  });
});

describe("A Thread that opens again", () => {
  test("[control:reply-sent-while-away] a reply that was sent before stands no longer beside the replies, and a failed one stays", async () => {
    const run = createHarness({
      answers: [
        { kind: "sent", messageId: "m1", sequence: "8" },
        { kind: "failed", reason: "Offline", mayHaveArrived: false },
      ],
    });
    const write = (key: string) =>
      run.memory.write(
        office,
        createPendingSubmission({
          idempotencyKey: key,
          conversationId: "office",
          channelSlug: "office",
          channelName: "Office",
          text: key,
        }),
        "7",
      );
    write("first");
    write("second");
    await settle();
    run.memory.forgetSent(office);
    expect(
      run.memory
        .getOutbox(office)
        .map(({ submission, status }) => [submission.text, status.kind]),
    ).toEqual([["second", "failed"]]);
  });
});

describe("A message with files", () => {
  test("[control:chat-files-draft] a chosen file starts no upload, a new text keeps it, and a new file keeps the text", async () => {
    const { memory, calls } = createHarness();
    memory.setDraft(office, { files: [fileOf("a")] });
    memory.setDraft(office, { text: "The window" });
    memory.setDraft(office, { files: [fileOf("a"), fileOf("b")] });
    const { text, files } = memory.getDraft(office);
    expect(text).toBe("The window");
    expect(files.map(({ id }) => id)).toEqual(["a", "b"]);
    await settle();
    expect(calls).toEqual([]);
  });

  test("[control:chat-files-order] the files go up one after the other, and the message leaves after the last check", async () => {
    const run = createHarness({
      scanOf: (_id, read) => (read < 3 ? CHECKING : CLEAN),
    });
    run.write("a", "b");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload b:0", "message"]);
    expect(run.messages[0]?.artefactVersionIds).toEqual([
      "from-the-chat",
      "version-a",
      "version-b",
    ]);
    expect(run.status()?.kind).toBe("sent");
  });

  test("[control:chat-files-one-fails] one refused file stops the message, the text stays, and it can go without that file", async () => {
    const run = createHarness({
      scanOf: (id) => (id === "version-b" ? VIRUS : CLEAN),
    });
    run.write("a", "b", "c");
    await settle();
    expect(run.messages).toEqual([]);
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "One of the files did not go out. The reason stands at the file.",
    });
    expect(run.memory.getOutbox(office)[0]?.submission.text).toBe(
      "The window of today",
    );
    expect(run.kinds("a", "b", "c")).toEqual(["ready", "failed", "ready"]);
    run.memory.sendWithout(office, "key", [fileOf("b")]);
    await settle();
    expect(run.messages[0]?.artefactVersionIds).toEqual([
      "from-the-chat",
      "version-a",
      "version-c",
    ]);
    expect(run.calls.filter((call) => call.startsWith("upload"))).toHaveLength(
      3,
    );
  });

  test("[control:chat-files-retry] a lost answer repeats the same upload with the same key, and no file goes up two times", async () => {
    let isOnline = false;
    const run = createHarness({
      upload: async (_scope, file) =>
        file.id === "b" && !isOnline ? { kind: "no-answer" } : stored(file.id),
    });
    run.write("a", "b", "c");
    await settle();
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "No answer from the server. Check your connection and try again.",
    });
    expect(run.kinds("a", "b", "c")).toEqual(["checking", "failed", "waiting"]);
    isOnline = true;
    run.memory.retry(office, "key");
    await settle();
    expect(run.calls).toEqual([
      "upload a:0",
      "upload b:0",
      "upload b:0",
      "upload c:0",
      "message",
    ]);
  });

  test("[control:chat-files-new-check] a file whose check failed goes up again as a new file", async () => {
    let isBroken = true;
    const run = createHarness({
      scanOf: () => (isBroken ? FAILED_CHECK : CLEAN),
    });
    run.write("a");
    await settle();
    expect(run.kinds("a")).toEqual(["failed"]);
    isBroken = false;
    run.memory.retry(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:1", "message"]);
  });

  test("[control:chat-files-busy] a busy server gets the file again after a wait, and the wait has an end", async () => {
    let left = 2;
    const run = createHarness({
      upload: async (_scope, file) =>
        left-- > 0 ? { kind: "busy" } : stored(file.id),
    });
    run.write("a");
    await settle();
    expect(run.status()?.kind).toBe("sent");

    const always = createHarness({ upload: async () => ({ kind: "busy" }) });
    always.write("a");
    await settle();
    expect(always.calls).toHaveLength(5);
    expect(always.countWaited()).toBe(30_000);
    expect(always.status()?.kind).toBe("failed");
  });

  test("[control:chat-files-slow-check] a check that does not end stops after three minutes, and Retry goes on with the same file", async () => {
    let isSlow = true;
    const run = createHarness({
      scanOf: () => (isSlow ? CHECKING : CLEAN),
    });
    run.write("a");
    await settle();
    expect(run.countWaited()).toBe(182_000);
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "The virus check needs more time. Try again in a minute.",
    });
    isSlow = false;
    run.memory.retry(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "message"]);
  });

  test.each([
    { words: "a new text", isSecondTry: false },
    { words: "a text that perhaps arrived before", isSecondTry: true },
  ])(
    "[control:chat-files-stop] Stop ends $words at once, and Delete takes back each file that went up, also a late one",
    async ({ isSecondTry }) => {
      const gate = Promise.withResolvers<void>();
      const run = createHarness({
        isSecondTry,
        upload: async (_scope, file) => {
          if (file.id === "b") await gate.promise;
          return stored(file.id);
        },
      });
      run.write("a", "b", "c");
      await settle();
      expect(run.kinds("a", "b", "c")).toEqual([
        "checking",
        "uploading",
        "waiting",
      ]);
      run.memory.stop(office, "key");
      await settle();
      expect(run.status()).toEqual(STOPPED);
      run.memory.remove(office, "key");
      gate.resolve();
      await settle();
      expect(run.calls).toEqual([
        "upload a:0",
        "upload b:0",
        "take back artefact-a",
        "take back artefact-b",
      ]);
      expect(run.memory.getOutbox(office)).toEqual([]);
      expect(run.messages).toEqual([]);
    },
  );

  test("[control:chat-files-stop-waiting] Stop also ends a message that waits behind the files of another one", async () => {
    const gate = Promise.withResolvers<void>();
    const run = createHarness({
      upload: async (_scope, file) => {
        await gate.promise;
        return stored(file.id);
      },
    });
    run.write("a");
    run.memory.write(
      office,
      createPendingSubmission({
        idempotencyKey: "next",
        conversationId: "office",
        channelSlug: "office",
        channelName: "Office",
        text: "And one more thing",
      }),
      "7",
    );
    const outbox = run.memory.getOutbox(office);
    expect(outbox.map((entry) => isBehindFiles(outbox, entry))).toEqual([
      false,
      true,
    ]);
    run.memory.stop(office, "next");
    gate.resolve();
    await settle();
    expect(run.messages.map(({ text }) => text)).toEqual([
      "The window of today",
    ]);
    expect(run.memory.getOutbox(office)[1]?.status).toEqual(STOPPED);
  });

  test("[control:chat-files-stop-retry] Retry after Stop waits for the upload that still runs", async () => {
    const gate = Promise.withResolvers<void>();
    const run = createHarness({
      upload: async (_scope, file) => {
        await gate.promise;
        return stored(file.id);
      },
    });
    run.write("a");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.retry(office, "key");
    gate.resolve();
    await settle();
    expect(run.calls).toEqual(["upload a:0", "message"]);
  });

  test("[control:chat-files-keep-arrived] Delete takes no file back when the message can be in the chat already, and it names the file", async () => {
    const run = createHarness({
      answers: [{ kind: "failed", reason: "No answer", mayHaveArrived: true }],
    });
    run.write("a");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "message", "still there a.jpg"]);
  });

  test("[control:chat-files-used-key] a used key says that this form never arrived, so Delete takes its file back", async () => {
    const run = createHarness({
      isSecondTry: true,
      answers: [LOST_ANSWER, USED_KEY],
    });
    run.write("a");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    const [entry] = run.memory.getOutbox(office);
    run.memory.remove(office, entry?.submission.idempotencyKey ?? "");
    await settle();
    expect(run.memory.getOutbox(office)).toEqual([]);
    expect(run.calls).toEqual([
      "upload a:0",
      "message",
      "message",
      "take back artefact-a",
    ]);
  });

  test("[control:chat-files-used-key-elsewhere] a message with a used key says that it waits when its chat is not open", async () => {
    const run = createHarness({ answers: [USED_KEY] });
    run.write("a");
    await settle();
    expect(run.toldElsewhere).toEqual(["#office"]);
    expect(run.memory.getOutbox(office)).toHaveLength(1);
  });

  test("[control:chat-files-not-taken-back] a file that Nech could not take back is named", async () => {
    const run = createHarness({
      takeBack: () => false,
      answers: [
        { kind: "failed", reason: "Not allowed", mayHaveArrived: false },
      ],
    });
    run.write("a");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls.slice(-2)).toEqual([
      "take back artefact-a",
      "still there a.jpg",
    ]);
  });

  test("[control:chat-files-receiver] files and text go to the chat and the Thread where the person pressed Send, also when a different chat is open then", async () => {
    const gate = Promise.withResolvers<void>();
    const uploads: string[] = [];
    const sent: string[] = [];
    const placeOf = ({ workspaceSlug, conversationId }: ChatScope) =>
      `${workspaceSlug}/${conversationId}`;
    const files = createFileSending({
      upload: async (scope, file) => {
        await gate.promise;
        uploads.push(`${file.id} to ${placeOf(scope)}`);
        return stored(file.id);
      },
      lookForFile: async () => ({ kind: "unknown" }),
      readScans: async () => ({
        kind: "read",
        scans: new Map(
          ["chat", "reply"].map((id) => [storedOf(id).versionId, CLEAN]),
        ),
      }),
      takeBack: async () => true,
      tellNotTakenBack: () => undefined,
      wait: async () => undefined,
    });
    const memory = createChatMemory({
      send: sendWithFiles(files, async (scope, submission) => {
        sent.push(
          `${submission.text} to ${placeOf(scope)}, ${submission.conversationId}, ${submission.threadRootMessageId ?? "no thread"}, ${submission.artefactVersionIds?.join()}`,
        );
        return { kind: "sent", messageId: submission.text, sequence: "8" };
      }),
      dropFiles: files.takeBack,
      keepFilesAfterAll: files.keepAfterAll,
      nameFiles: files.name,
      tellRefused: () => undefined,
      forgetFiles: files.clear,
      refreshFeed: () => undefined,
      tellFailedElsewhere: () => undefined,
      forgetFailedElsewhere: () => undefined,
      leave: () => undefined,
    });
    const invoice = threadScopeOf(office, "invoice");
    const press = (scope: ChatScope, text: string) =>
      memory.write(
        scope,
        createPendingSubmission({
          idempotencyKey: `key-${text}`,
          conversationId: scope.conversationId,
          channelSlug: "office",
          channelName: "Office",
          text,
          threadRootMessageId: scope.threadRootMessageId,
          files: [fileOf(text)],
        }),
        "7",
      );
    const closeOffice = memory.openChat(office);
    const closeInvoice = memory.openChat(invoice);
    press(office, "chat");
    press(invoice, "reply");
    closeOffice();
    closeInvoice();
    const money: ChatScope = {
      ...office,
      workspaceId: "w2",
      workspaceSlug: "harbour",
      conversationId: "money",
      label: "#money",
      href: "/w/harbour/channels/money",
    };
    memory.openChat(money);
    memory.setDraft(money, { text: "Something else" });
    gate.resolve();
    await settle();
    expect(uploads).toEqual([
      "chat to northwind/office",
      "reply to northwind/office",
    ]);
    expect(sent).toEqual([
      "chat to northwind/office, office, no thread, version-chat",
      "reply to northwind/office, office, invoice, version-reply",
    ]);
    expect(memory.getOutbox(money)).toEqual([]);
    expect(memory.getDraft(money).text).toBe("Something else");
  });

  test("[control:chat-files-unknown] Delete names a file whose upload got no answer, because Nech can have it", async () => {
    const run = createHarness({ upload: async () => ({ kind: "no-answer" }) });
    run.write("a", "b");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls).toEqual([
      "upload a:0",
      "look for a:0",
      "still there a.jpg",
    ]);

    const refused = createHarness({
      upload: async () => ({ kind: "refused", reason: "Too large" }),
    });
    refused.write("a");
    await settle();
    refused.memory.remove(office, "key");
    await settle();
    expect(refused.calls).toEqual(["upload a:0"]);
  });

  test("[control:chat-files-still-unknown] a file with a lost answer stays unknown after a refusal, and only a stored file ends this", async () => {
    const nextTry: readonly (readonly [UploadOutcome, readonly string[]])[] = [
      [{ kind: "no-access" }, ["look for a:0", "still there a.jpg"]],
      [
        { kind: "refused", reason: "Too large" },
        ["look for a:0", "still there a.jpg"],
      ],
      [stored("a"), ["take back artefact-a"]],
    ];
    for (const [second, callsAfter] of nextTry) {
      const outcomes: UploadOutcome[] = [{ kind: "no-answer" }, second];
      const run = createHarness({
        upload: async () => outcomes.shift() ?? second,
        scanOf: () => VIRUS,
      });
      run.memory.openChat(office);
      run.write("a");
      await settle();
      run.memory.retry(office, "key");
      await settle();
      expect(run.status()?.kind).toBe("failed");
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls.slice(2)).toEqual([...callsAfter]);
    }
  });

  test("[control:chat-files-doubt-of-a-try] a lost answer stays a doubt when the next tries meet a busy server, and also after Stop", async () => {
    const busy: UploadOutcome = { kind: "busy" };
    const inDoubt: UploadOutcome = { kind: "busy", why: "can-be-there" };
    for (const [isStopped, tries] of [
      [false, [inDoubt]],
      [true, [inDoubt]],
      [false, [busy, busy, busy, busy, inDoubt]],
    ] as const) {
      const outcomes = [...tries];
      const run = createHarness({
        upload: async () => outcomes.shift() ?? busy,
        waitsUntilStopped: isStopped,
      });
      run.write("a");
      await settle();
      if (isStopped) run.memory.stop(office, "key");
      else
        expect(run.files.getProgress("a")).toMatchObject({
          reason:
            "Nech does not know if this file arrived. It is safe to try again",
        });
      await settle();
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls.slice(-2)).toEqual([
        "look for a:0",
        "still there a.jpg",
      ]);
    }
  });

  test("[control:chat-files-busy-no-doubt] a server that was only busy has no file, and Delete names nothing", async () => {
    for (const outcome of [
      { kind: "busy" },
      { kind: "busy", why: "no-line" },
    ] as const) {
      const run = createHarness({ upload: async () => outcome });
      run.write("a");
      await settle();
      expect(run.files.getProgress("a")).toMatchObject({
        reason: "Nech did not get this file",
      });
      run.memory.remove(office, "key");
      await settle();
      expect(new Set(run.calls)).toEqual(new Set(["upload a:0"]));
    }
  });

  test("[control:large-page-changed-later] a film that changed before Retry keeps what the close says about the first try", async () => {
    let tries = 0;
    const run = createHarness({
      upload: async (_scope, _file, _key, _person, { tell }) => {
        tries += 1;
        if (tries > 1)
          return { kind: "refused", reason: "Changed", isFromDevice: true };
        tell({ kind: "saving" });
        return { kind: "no-answer" };
      },
      lookForFile: async () => ({ kind: "none" }),
    });
    run.write("a");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:0", "look for a:0"]);
  });

  test("[control:large-page-asked-nobody] a Stop that asked nobody keeps the doubt of the first try", async () => {
    for (const kind of ["waiting", "no-connection"] as const) {
      let tries = 0;
      const run = createHarness({
        upload: async (_scope, _file, _key, _person, { stop, tell }) => {
          tries += 1;
          if (tries === 1) return { kind: "no-answer" };
          tell({ kind });
          await new Promise((resolve) =>
            stop.addEventListener("abort", resolve),
          );
          return { kind: "stopped" };
        },
      });
      run.write("a");
      await settle();
      run.memory.retry(office, "key");
      await settle();
      run.memory.stop(office, "key");
      await settle();
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls.slice(2)).toEqual(["look for a:0", "still there a.jpg"]);
    }
  });

  describe("[control:chat-files-workspace-gone] a successful list no longer includes a workspace", () => {
    test("each failed and stopped message has its own text and names its files once", async () => {
      for (const stopped of [false, true]) {
        const run = createHarness({
          takeBack: () => false,
          upload: async (_scope, file) =>
            file.id === "a"
              ? stored("a")
              : stopped
                ? { kind: "busy", why: "can-be-there" }
                : { kind: "no-answer" },
          waitsUntilStopped: stopped,
        });
        const close = run.memory.openChat(office);
        run.write("a", "b");
        run.writeAs("next", "The second one");
        await settle();
        if (stopped) run.memory.stop(office, "key");
        await settle();
        run.memory.setWorkspaces(["w2"]);
        close();
        await settle();
        run.memory.setWorkspaces(["w2"]);
        expect(run.calls.filter((line) => line.startsWith("refused"))).toEqual([
          "refused in #office: The window of today",
          "refused in #office: The second one",
        ]);
        expect(
          run.calls.filter((line) => line.startsWith("still there")).sort(),
        ).toEqual(["still there a.jpg", "still there b.jpg"]);
        expect(run.memory.getOutbox(office)).toEqual([]);
        run.memory.setWorkspaces(["w1", "w2"]);
        expect(run.memory.getDraft(office).text).toBe("The window of today");
        expect(run.memory.getOlder(office).map(({ text }) => text)).toEqual([
          "The second one",
        ]);
      }
    });

    test("a lost workspace leaves an unconfirmed message and its file in the outbox", async () => {
      const run = createHarness({ answers: [LOST_ANSWER] });
      run.write("a");
      await settle();
      const before = run.memory.getOutbox(office);
      run.memory.setWorkspaces([]);
      await settle();
      expect(run.memory.getOutbox(office)).toBe(before);
      expect(run.calls).toEqual(["upload a:0", "message"]);
    });
  });

  describe("[control:chat-files-chat-gone] a chat that is no longer in the list of the person", () => {
    const list = (run: ReturnType<typeof createHarness>, ...ids: string[]) =>
      run.memory.setChats(office.workspaceId, new Set(ids));
    const noAnswer: Upload = async () => ({ kind: "no-answer" });
    const moved = [
      "look for a:0",
      "refused in #office: The window of today",
      "still there a.jpg",
    ];
    const lookAt = async (run: ReturnType<typeof createHarness>) => {
      await settle();
      return run.calls.filter((call) => !call.startsWith("upload")).sort();
    };

    test("a stopped or failed message stays while its page is open, and then it moves into a note", async () => {
      for (const isStopped of [true, false]) {
        const run = createHarness({
          upload: isStopped
            ? async () => ({ kind: "busy", why: "can-be-there" })
            : noAnswer,
          waitsUntilStopped: isStopped,
        });
        list(run, "office", "sales");
        const leave = run.memory.openChat(office);
        run.write("a");
        await settle();
        if (isStopped) run.memory.stop(office, "key");
        await settle();
        list(run, "sales");
        expect(await lookAt(run)).toEqual([]);
        expect(run.status()?.kind).toBe("failed");
        leave();
        expect(await lookAt(run)).toEqual(moved);
        expect(run.memory.getOutbox(office)).toEqual([]);
        list(run, "sales");
        expect(await lookAt(run)).toEqual(moved);
      }
    });

    test("a message that waits elsewhere moves too, and its old note goes away", async () => {
      const run = createHarness({ upload: noAnswer });
      list(run, "office");
      run.write("a");
      await settle();
      expect([run.toldElsewhere, run.forgotten]).toEqual([["#office"], []]);
      run.memory.setChats("a different workspace", new Set(["sales"]));
      expect(await lookAt(run)).toEqual([]);
      list(run);
      expect(await lookAt(run)).toEqual(moved);
      expect(run.forgotten).toEqual(["#office"]);
    });

    test("a message that fails only after the loss moves at once, and no note says that it waits", async () => {
      const answer = Promise.withResolvers<UploadOutcome>();
      const run = createHarness({ upload: () => answer.promise });
      list(run, "office");
      run.write("a");
      await settle();
      list(run);
      answer.resolve({ kind: "no-answer" });
      expect(await lookAt(run)).toEqual(moved);
      expect(run.toldElsewhere).toEqual([]);
    });

    test("the text and the file stay in the field of the chat, also when a second message or a typed text is there", async () => {
      const run = createHarness({ upload: noAnswer });
      list(run, "office");
      run.write("a");
      await settle();
      run.writeAs("next", "The second one", "b");
      await settle();
      list(run);
      await settle();
      const { text, files, mayHaveArrived } = run.memory.getDraft(office);
      expect([text, mayHaveArrived]).toEqual(["The window of today", false]);
      expect(files.map(({ id }) => id)).toEqual(["a"]);
      expect(run.memory.getOlder(office).map((draft) => draft.text)).toEqual([
        "The second one",
      ]);
    });

    test("a person who gets the chat again sends the same text, and a file that went back goes up again with a new key", async () => {
      const outcomes: UploadOutcome[] = [{ kind: "no-answer" }];
      const run = createHarness({
        upload: async () => outcomes.shift() ?? stored("a"),
        lookForFile: async () => thereAs("a"),
      });
      list(run, "office");
      run.write("a");
      await settle();
      list(run);
      await settle();
      list(run, "office");
      const { text, files, messageKey } = run.memory.getDraft(office);
      expect(run.kinds("a")).toEqual(["waiting"]);
      run.memory.write(
        office,
        createPendingSubmission({
          idempotencyKey: messageKey,
          conversationId: "office",
          channelSlug: "office",
          channelName: "Office",
          text,
          files,
        }),
        "7",
      );
      await settle();
      expect(run.calls).toEqual([
        "upload a:0",
        "look for a:0",
        "refused in #office: The window of today",
        "take back artefact-a",
        "upload a:1",
        "message",
      ]);
      expect(run.messages[0]).toMatchObject({
        text: "The window of today",
        artefactVersionIds: ["version-a"],
      });
    });

    test("a message stays when the chat is back, when no list ever had the chat, and when it perhaps arrived", async () => {
      const back = createHarness({ upload: noAnswer });
      list(back, "office");
      const leave = back.memory.openChat(office);
      back.write("a");
      await settle();
      list(back);
      list(back, "office");
      leave();
      expect(await lookAt(back)).toEqual([]);

      const newChat = createHarness({ upload: noAnswer });
      list(newChat, "sales");
      newChat.write("a");
      expect(await lookAt(newChat)).toEqual([]);

      const arrived = createHarness({ answers: [LOST_ANSWER] });
      list(arrived, "office");
      arrived.write("a");
      await settle();
      list(arrived);
      expect(await lookAt(arrived)).toEqual(["message"]);
      for (const run of [back, newChat, arrived])
        expect(run.memory.getOutbox(office)).toHaveLength(1);
    });
  });

  test("[control:large-page-lost-chat] a person who loses the chat after the last byte hears about the message and about the file", async () => {
    for (const [canBeThere, last] of [
      [true, ["look for a:0", "still there a.jpg"]],
      [false, []],
    ] as const) {
      const run = createHarness({
        upload: async () => ({
          kind: "no-access",
          ...(canBeThere ? { canBeThere } : {}),
        }),
      });
      run.write("a");
      await settle();
      expect([...run.calls].sort()).toEqual(
        [
          "upload a:0",
          "refused in #office: The window of today",
          ...last,
        ].sort(),
      );
    }
  });

  test("[control:chat-files-stopped-stays] a message that the person stopped goes out only with its own Retry", async () => {
    const gate = Promise.withResolvers<void>();
    const run = createHarness({
      upload: async (_scope, file) => {
        if (file.id === "salaries") await gate.promise;
        return file.id === "old"
          ? { kind: "refused", reason: "Too old" }
          : stored(file.id);
      },
    });
    run.writeAs("wrong", "Wrong chat", "salaries");
    await settle();
    run.memory.stop(office, "wrong");
    await settle();
    gate.resolve();
    run.writeAs("offer", "The offer", "new", "old");
    await settle();
    expect(countRetried(run.memory.getOutbox(office), "offer")).toBe(1);
    run.memory.sendWithout(office, "offer", [fileOf("old")]);
    await settle();
    expect(run.messages.map(({ text }) => text)).toEqual(["The offer"]);
    expect(run.memory.getOutbox(office)[0]?.status).toEqual(STOPPED);
    run.memory.retry(office, "wrong");
    await settle();
    expect(run.messages.map(({ text }) => text)).toEqual([
      "The offer",
      "Wrong chat",
    ]);
  });

  test("[control:chat-files-lost-after-stop] a file whose answer got lost after Stop is named, before and after Delete", async () => {
    for (const isDeletedFirst of [true, false]) {
      const gate = Promise.withResolvers<void>();
      const run = createHarness({
        upload: async () => {
          await gate.promise;
          return { kind: "no-answer" };
        },
      });
      run.write("a");
      await settle();
      run.memory.stop(office, "key");
      await settle();
      if (isDeletedFirst) run.memory.remove(office, "key");
      gate.resolve();
      await settle();
      if (!isDeletedFirst) run.memory.remove(office, "key");
      await settle();
      expect(run.calls).toEqual([
        "upload a:0",
        "look for a:0",
        "still there a.jpg",
      ]);
    }
  });

  test("[control:chat-files-lost-then-retry] a lost upload is named also when Retry stops before its turn", async () => {
    const gate = Promise.withResolvers<void>();
    let isSecondTry = false;
    const run = createHarness({
      upload: async (_scope, file) => {
        if (file.id === "b") return { kind: "no-answer" };
        if (isSecondTry) await gate.promise;
        return isSecondTry
          ? stored(file.id)
          : { kind: "refused", reason: "Not now" };
      },
    });
    run.write("a", "b");
    await settle();
    isSecondTry = true;
    run.memory.retry(office, "key");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.remove(office, "key");
    gate.resolve();
    await settle();
    expect(run.calls).toEqual([
      "upload a:0",
      "upload b:0",
      "upload a:0",
      "look for b:0",
      "take back artefact-a",
      "still there b.jpg",
    ]);
  });

  test("[control:chat-files-busy-after-stop] Retry after Stop tries again when the server was busy for the first try", async () => {
    const gate = Promise.withResolvers<void>();
    let isFirst = true;
    const run = createHarness({
      upload: async (_scope, file) => {
        if (!isFirst) return stored(file.id);
        isFirst = false;
        await gate.promise;
        return { kind: "busy" };
      },
    });
    run.write("a");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.retry(office, "key");
    gate.resolve();
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:0", "message"]);
  });

  test("[control:chat-files-busy-after-delete] a second try that waited for a busy server sends nothing after Stop and Delete", async () => {
    const gate = Promise.withResolvers<void>();
    let isFirst = true;
    const run = createHarness({
      upload: async (_scope, file) => {
        if (!isFirst) return stored(file.id);
        isFirst = false;
        await gate.promise;
        return { kind: "busy" };
      },
    });
    run.write("a");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    gate.resolve();
    await settle();
    expect(run.calls).toEqual(["upload a:0"]);
    expect(run.listOpenFiles()).toEqual([]);
  });

  test("[control:large-page-tile] a message shows the steps of a large file, and Stop ends the bytes at once", async () => {
    const steps: UploadInParts[] = [];
    const run = createHarness({
      upload: (_scope, file, _key, _person, inParts) => {
        steps.push(inParts);
        if (steps.length > 1) return Promise.resolve(stored(file.id));
        return new Promise((resolve) => {
          inParts.stop.addEventListener("abort", () =>
            resolve({ kind: "stopped" }),
          );
        });
      },
    });
    run.write("a");
    await settle();
    const [first] = steps;
    for (const step of [
      { kind: "waiting" },
      { kind: "uploading", percent: 43, isAgain: false },
      { kind: "no-connection" },
      { kind: "uploading", percent: 8, isAgain: true },
      { kind: "saving" },
    ] as const) {
      first?.tell(step);
      expect(run.files.getProgress("a")).toEqual(step);
    }
    run.memory.stop(office, "key");
    await settle();
    expect(run.kinds("a")).toEqual(["waiting"]);
    first?.tell({ kind: "saving" });
    expect(run.kinds("a")).toEqual(["waiting"]);
    run.memory.retry(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:0", "message"]);
  });

  test("[control:large-page-soon-again] Retry right after Stop waits until the upload is closed, and then sends the file again", async () => {
    const closed = Promise.withResolvers<void>();
    let isFirst = true;
    const run = createHarness({
      upload: async (_scope, file, _key, _person, { stop }) => {
        if (!isFirst) return stored(file.id);
        isFirst = false;
        await new Promise((resolve) => stop.addEventListener("abort", resolve));
        await closed.promise;
        return { kind: "stopped" };
      },
    });
    run.write("a");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0"]);
    closed.resolve();
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:0", "message"]);
  });

  test("[control:large-page-asks-again] Delete of a file with an unknown end asks for it again, and warns only when nobody knows", async () => {
    const lost =
      (isLarge: boolean): Upload =>
      async (_scope, _file, _key, _person, { tell }) => {
        if (isLarge) tell({ kind: "saving" });
        return { kind: "no-answer" };
      };
    for (const [isLarge, found, calls] of [
      [true, { kind: "none" }, []],
      [true, { kind: "unknown" }, ["still there a.jpg"]],
      [true, thereAs("a"), ["take back artefact-a"]],
      [false, thereAs("a"), ["take back artefact-a"]],
      [false, { kind: "none" }, ["still there a.jpg"]],
    ] as const) {
      const run = createHarness({
        upload: lost(isLarge),
        lookForFile: async () => found,
      });
      run.write("a");
      await settle();
      expect(run.files.getProgress("a")).toEqual({
        kind: "failed",
        reason:
          "Nech does not know if this file arrived. It is safe to try again",
        stored: null,
      });
      expect(run.status()).toMatchObject({
        kind: "failed",
        reason:
          "No answer from the server. Check your connection and try again.",
      });
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls.slice(1)).toEqual(["look for a:0", ...calls]);
    }
  });

  test("[control:large-page-stays] after a sign-out with no answer, the look for a file takes nothing back, and Retry waits for its end", async () => {
    const look = Promise.withResolvers<void>();
    const run = createHarness({
      upload: async () =>
        run.calls.length === 1 ? { kind: "no-answer" } : stored("a"),
      lookForFile: async () => {
        await look.promise;
        return thereAs("a");
      },
    });
    run.write("a");
    await settle();
    void run.memory.takeAllFilesBack();
    await settle();
    run.memory.stayAfterAll();
    run.memory.retry(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "look for a:0"]);
    look.resolve();
    await settle();
    expect(run.calls).toEqual([
      "upload a:0",
      "look for a:0",
      "upload a:0",
      "message",
    ]);
    expect(run.listOpenFiles()).toEqual(["a"]);
  });

  test("[control:large-page-stays-late] an upload that ends with no answer after the person stayed starts no look", async () => {
    const answer = Promise.withResolvers<void>();
    const run = createHarness({
      upload: async () => {
        await answer.promise;
        return { kind: "no-answer" };
      },
      lookForFile: async () => thereAs("a"),
    });
    run.write("a");
    await settle();
    void run.memory.takeAllFilesBack();
    await settle();
    run.memory.stayAfterAll();
    answer.resolve();
    await settle();
    expect(run.calls).toEqual(["upload a:0"]);
  });

  test("[control:large-page-still-unknown] a Retry that reaches nobody does not say that the file is not there", async () => {
    const outcomes: UploadOutcome[] = [{ kind: "no-answer" }];
    const run = createHarness({
      upload: async () => outcomes.shift() ?? { kind: "busy" },
    });
    run.write("a");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    expect(run.files.getProgress("a")).toMatchObject({
      reason:
        "Nech does not know if this file arrived. It is safe to try again",
    });
    expect(run.status()).toMatchObject({
      reason: "No answer from the server. Check your connection and try again.",
    });
  });

  test("[control:large-page-small-again] a photo that went in parts at first and then small keeps its warning", async () => {
    let tries = 0;
    const run = createHarness({
      upload: async (_scope, _file, _key, _person, { stop, tell }) => {
        tries += 1;
        if (tries > 1) return { kind: "no-answer" };
        tell({ kind: "uploading", percent: 8, isAgain: false });
        await new Promise((resolve) => stop.addEventListener("abort", resolve));
        return { kind: "stopped" };
      },
      lookForFile: async () => ({ kind: "none" }),
    });
    run.write("a");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls.slice(2)).toEqual(["look for a:0", "still there a.jpg"]);

    let isInParts = true;
    const both = createHarness({
      upload: async (_scope, _file, _key, _person, { tell }) => {
        if (isInParts) tell({ kind: "saving" });
        isInParts = false;
        return { kind: "no-answer" };
      },
      lookForFile: async () => ({ kind: "none" }),
    });
    both.write("a");
    await settle();
    both.memory.retry(office, "key");
    await settle();
    both.memory.remove(office, "key");
    await settle();
    expect(both.calls.at(-1)).toBe("still there a.jpg");
  });

  test("[control:large-page-stopped-known] a close that found no file ends an old doubt", async () => {
    let tries = 0;
    const run = createHarness({
      upload: async (_scope, _file, _key, _person, { stop }) => {
        tries += 1;
        if (tries === 1) return { kind: "no-answer" };
        await new Promise((resolve) => stop.addEventListener("abort", resolve));
        return { kind: "stopped", hasNoFile: true };
      },
    });
    run.write("a");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:0"]);
  });

  test("[control:large-page-throws] an upload that throws ends the message, and the next one goes out", async () => {
    let isFirst = true;
    const run = createHarness({
      upload: async (_scope, file) => {
        if (!isFirst) return stored(file.id);
        isFirst = false;
        throw new Error("the disk went away");
      },
    });
    run.write("a");
    await settle();
    expect(run.status()).toMatchObject({ kind: "failed" });
    run.writeAs("next", "The next one", "b");
    await settle();
    expect(run.calls.at(-1)).toBe("message");
  });

  test("[control:large-page-known-again] a new start that found no file ends the doubt about it, and Delete names nothing", async () => {
    let tries = 0;
    const run = createHarness({
      upload: async (_scope, _file, _key, _person, { stop, tell }) => {
        tries += 1;
        if (tries > 1) tell({ kind: "uploading", percent: 0, isAgain: false });
        await new Promise((resolve) => stop.addEventListener("abort", resolve));
        return { kind: tries > 1 ? "stopped" : "no-answer" };
      },
    });
    run.write("a");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    run.memory.stop(office, "key");
    await settle();
    run.memory.remove(office, "key");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "upload a:0"]);
  });

  test("[control:large-page-delete] Delete after Stop takes back a large file that was there already, and names one with an unknown end", async () => {
    const untilStop =
      (outcome: UploadOutcome): Upload =>
      (_scope, _file, _key, _person, { stop }) =>
        new Promise((resolve) => {
          stop.addEventListener("abort", () => resolve(outcome));
        });
    for (const [outcome, calls] of [
      [{ kind: "stopped" }, ["upload a:0"]],
      [stored("a"), ["upload a:0", "take back artefact-a"]],
      [
        { kind: "no-answer" },
        ["upload a:0", "look for a:0", "still there a.jpg"],
      ],
    ] as const) {
      const run = createHarness({ upload: untilStop(outcome) });
      run.write("a");
      await settle();
      run.memory.stop(office, "key");
      run.memory.remove(office, "key");
      await settle();
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls).toEqual([...calls]);
    }
  });

  test("[control:chat-files-held] a file of an unsent message is held for it, and it is free after the message arrived", async () => {
    const run = createHarness({
      answers: [
        { kind: "failed", reason: "Not now", mayHaveArrived: false },
        { kind: "sent", messageId: "m1", sequence: "8" },
      ],
    });
    run.write("a");
    await settle();
    expect(run.files.isHeld("version-a")).toBe(true);
    expect(run.files.isHeld("version-of-bob")).toBe(false);
    run.memory.retry(office, "key");
    await settle();
    expect(run.files.isHeld("version-a")).toBe(false);
  });

  test("[control:chat-files-no-access] when the person cannot write there any more, the text goes into a note, and the files go back", async () => {
    const lost = createHarness({ upload: async () => ({ kind: "no-access" }) });
    lost.write("a");
    await settle();
    expect(lost.calls).toEqual([
      "upload a:0",
      "refused in #office: The window of today",
    ]);
    expect(lost.memory.hasUnsentWork()).toBe(false);

    const open = createHarness({ answers: [ARCHIVED] });
    const close = open.memory.openChat(office);
    open.write("a");
    await settle();
    expect(open.status()?.kind).toBe("failed");
    close();
    const closeAgain = open.memory.openChat(office);
    await settle();
    expect(open.status()?.kind).toBe("failed");
    closeAgain();
    await settle();
    expect(open.memory.getOutbox(office)).toEqual([]);
    expect(open.refused).toEqual([{ label: "#office", mayHaveArrived: false }]);
    expect(open.calls.slice(2)).toEqual([
      "take back artefact-a",
      "refused in #office: The window of today",
    ]);
  });

  test("[control:chat-files-refused-retry] Retry of a refused message takes no file back when the person leaves before its answer", async () => {
    const sent: SendOutcome = { kind: "sent", messageId: "m1", sequence: "8" };
    const leaveDuringRetry = async (last: SendOutcome) => {
      const answer = Promise.withResolvers<SendOutcome>();
      const run = createHarness({ answers: [ARCHIVED, answer.promise] });
      const close = run.memory.openChat(office);
      run.write("a");
      await settle();
      run.memory.retry(office, "key");
      await settle();
      close();
      await settle();
      answer.resolve(last);
      await settle();
      return { calls: run.calls, status: run.status()?.kind };
    };
    expect(await leaveDuringRetry(sent)).toEqual({
      calls: ["upload a:0", "message", "message"],
      status: "sent",
    });
    expect(await leaveDuringRetry(ARCHIVED)).toEqual({
      calls: [
        "upload a:0",
        "message",
        "message",
        "take back artefact-a",
        "refused in #office: The window of today",
      ],
      status: undefined,
    });

    const answer = Promise.withResolvers<SendOutcome>();
    const behind = createHarness({ answers: [ARCHIVED, answer.promise] });
    const closeBehind = behind.memory.openChat(office);
    behind.write("a");
    await settle();
    behind.writeAs("next", "The door");
    behind.memory.retry(office, "key");
    await settle();
    closeBehind();
    await settle();
    answer.resolve(sent);
    await settle();
    expect(behind.calls).toEqual([
      "upload a:0",
      "message",
      "message",
      "message",
    ]);

    const uploads = [
      Promise.resolve<UploadOutcome>({ kind: "no-access" }),
      new Promise<UploadOutcome>(() => {}),
    ];
    const stopped = createHarness({
      upload: async () => (await uploads.shift()) ?? stored("a"),
    });
    const closeStopped = stopped.memory.openChat(office);
    stopped.write("a");
    await settle();
    stopped.memory.retry(office, "key");
    await settle();
    stopped.memory.stop(office, "key");
    await settle();
    closeStopped();
    await settle();
    expect(stopped.status()).toEqual(STOPPED);
    expect(stopped.calls).toEqual(["upload a:0", "upload a:0"]);
  });

  test("[control:message-files-refused] a message with only files that Nech refuses stays, Retry sends the same files, and Delete takes them back", async () => {
    const refusal: SendOutcome = {
      kind: "failed",
      reason: "Not without a text",
      mayHaveArrived: false,
    };
    const run = createHarness({ answers: [refusal, refusal] });
    run.writeAs("key", "", "a");
    await settle();
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "Not without a text",
    });
    run.memory.retry(office, "key");
    await settle();
    expect(
      run.messages.map(({ text, artefactVersionIds }) => [
        text,
        artefactVersionIds,
      ]),
    ).toEqual([
      ["", ["from-the-chat", "version-a"]],
      ["", ["from-the-chat", "version-a"]],
    ]);
    run.memory.remove(office, "key");
    await settle();
    expect(run.memory.getOutbox(office)).toEqual([]);
    expect(run.calls).toEqual([
      "upload a:0",
      "message",
      "message",
      "take back artefact-a",
    ]);
  });

  test("[control:chat-files-sign-out] before a sign-out, each stored file of an unsent message goes back", async () => {
    const gate = Promise.withResolvers<void>();
    const run = createHarness({
      upload: async (_scope, file) => {
        if (file.id === "b") await gate.promise;
        return stored(file.id);
      },
    });
    run.write("a", "b");
    await settle();
    expect(run.memory.countUnsent()).toEqual({
      notOut: 1,
      unconfirmed: 0,
      hasChosenFiles: false,
    });
    const end = run.memory.takeAllFilesBack();
    gate.resolve();
    await end;
    expect(run.calls.slice(0, 4)).toEqual([
      "upload a:0",
      "upload b:0",
      "take back artefact-a",
      "take back artefact-b",
    ]);
    expect(run.messages).toEqual([]);
  });

  test("[control:chat-files-access-again] after a refused access, Retry uploads the file again", async () => {
    const outcomes: UploadOutcome[] = [{ kind: "no-access" }];
    const run = createHarness({
      upload: async () => outcomes.shift() ?? stored("a"),
    });
    run.memory.openChat(office);
    run.write("a");
    await settle();
    expect(run.status()).toMatchObject({
      kind: "failed",
      reason: "You cannot write in this chat any more.",
    });
    run.memory.retry(office, "key");
    await settle();
    expect(run.status()?.kind).toBe("sent");
    expect(run.calls).toEqual(["upload a:0", "upload a:0", "message"]);
  });

  test("[control:chat-files-own-check] the check asks for each file by its own number, and one file with no answer does not stop the others", async () => {
    const own = "0b8f1c6e-52a7-4f3d-9a10-3f1f5f0a7c21";
    const other = "7d2f6a34-91c5-4e0b-8c77-5a0c1f3b2e90";
    const time = "2026-12-26T00:55:14.000Z";
    const asked: string[] = [];
    const browserFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (input: Parameters<typeof fetch>[0]) => {
        const address = String(input);
        asked.push(address);
        if (address.endsWith(other))
          return Response.json(
            { error: { code: "NOT_FOUND" } },
            { status: 404 },
          );
        return Response.json({
          artefact: {
            id: own,
            conversationId: "office",
            requestId: null,
            sourceMessageId: null,
            title: "a.jpg",
            description: null,
            latestVersionNumber: 1,
            createdByParticipantId: "alice",
            revokedAt: null,
            revokedByParticipantId: null,
            revokeReason: null,
            isRestricted: false,
            createdAt: time,
            updatedAt: time,
          },
          versions: [
            {
              id: "version-a",
              artefactId: own,
              versionNumber: 1,
              filename: "a.jpg",
              declaredMimeType: "image/jpeg",
              detectedMimeType: "image/jpeg",
              sizeBytes: 1,
              sha256: "0",
              scanStatus: "clean",
              scanEngine: "http-v1",
              scanVerdict: null,
              scannedAt: time,
              uploadedByParticipantId: "alice",
              revokedAt: null,
              revokedByParticipantId: null,
              revokeReason: null,
              createdAt: time,
              updatedAt: time,
            },
          ],
          content: null,
          contentEncoding: null,
          contentTruncated: false,
          contentVersionNumber: null,
          previewUnavailableReason: null,
        });
      },
      { preconnect: browserFetch.preconnect },
    );
    try {
      const outcome = await browserFileEffects.readScans(
        office,
        [
          { artefactId: own, versionId: "version-a" },
          { artefactId: other, versionId: "version-b" },
        ],
        new AbortController().signal,
      );
      expect(asked).toEqual(
        [own, other].map((id) => `/api/workspaces/northwind/artefacts/${id}`),
      );
      expect(outcome).toEqual({
        kind: "read",
        scans: new Map([["version-a", CLEAN]]),
      });
      expect(
        await browserFileEffects.readScans(
          office,
          [{ artefactId: other, versionId: "version-b" }],
          new AbortController().signal,
        ),
      ).toEqual({ kind: "no-access" });
    } finally {
      globalThis.fetch = browserFetch;
    }
  });

  test("[control:chat-files-check-waiting] each look asks only for the files that still wait", async () => {
    const asked: string[][] = [];
    const run = createHarness({
      scanOf: (versionId, read) =>
        versionId === "version-b" && read === 1 ? CHECKING : CLEAN,
      onLook: (files) => asked.push(files.map(({ versionId }) => versionId)),
    });
    run.write("a", "b");
    await settle();
    expect(run.status()?.kind).toBe("sent");
    expect(asked).toEqual([["version-a", "version-b"], ["version-b"]]);
  });

  describe("[control:chat-files-sign-out-table] what a sign-out leaves in the chat", () => {
    const trip: ChatScope = {
      ...office,
      conversationId: "trip",
      label: "#trip",
    };
    const signOut = (run: ReturnType<typeof createHarness>) =>
      run.memory.takeAllFilesBack().then(run.memory.clear);
    const slowUpload = () => {
      const { promise, resolve } = Promise.withResolvers<void>();
      return {
        answer: resolve,
        upload: async (_scope: ChatScope, file: ChosenFile) => {
          await promise;
          return stored(file.id);
        },
      };
    };

    test("a chosen file that did not start: nothing goes up", async () => {
      const run = createHarness();
      run.memory.setDraft(office, { files: [fileOf("a")] });
      await signOut(run);
      expect(run.calls).toEqual([]);
    });

    test("an upload that runs and gets its answer in time: the file goes back", async () => {
      const { upload, answer } = slowUpload();
      const run = createHarness({ upload });
      run.write("a", "b");
      await settle();
      const end = signOut(run);
      await settle();
      answer();
      await end;
      await settle();
      expect(run.listOpenFiles()).toEqual([]);
      expect(run.calls).toEqual(["upload a:0", "take back artefact-a"]);
    });

    test("an upload with no answer in time: the sign-out ends, and nothing more goes up", async () => {
      const { upload, answer } = slowUpload();
      const run = createHarness({ upload });
      run.write("a", "b");
      await settle();
      void run.memory.takeAllFilesBack();
      await settle();
      run.memory.clear();
      answer();
      await settle();
      expect(run.calls).toEqual(["upload a:0"]);
      expect(run.memory.getOutbox(office)).toEqual([]);
    });

    test("an upload that runs and a sign-out with no answer: the file stays, and Retry sends both messages in order", async () => {
      const { upload, answer } = slowUpload();
      const run = createHarness({ upload });
      run.writeAs("first", "First", "a");
      run.writeAs("second", "Second");
      await settle();
      void run.memory.takeAllFilesBack();
      await settle();
      run.memory.stayAfterAll();
      answer();
      await settle();
      expect(run.calls).toEqual(["upload a:0"]);
      expect(run.status()).toEqual({
        kind: "failed",
        reason: "It waited, because you selected Sign out.",
      });
      run.memory.retry(office, "second");
      await settle();
      expect(run.calls).toEqual(["upload a:0", "message", "message"]);
      expect(run.messages.map(({ text }) => text)).toEqual(["First", "Second"]);
    });

    test.each([
      { isOpen: false, told: ["#office"] },
      { isOpen: true, told: [] },
    ])(
      "a waiting message and a sign-out with no answer: the person hears about it when its chat is open = $isOpen",
      async ({ isOpen, told }) => {
        const { upload } = slowUpload();
        const run = createHarness({ upload });
        if (isOpen) run.memory.openChat(office);
        run.writeAs("first", "First", "a");
        run.writeAs("second", "Second");
        await settle();
        void run.memory.takeAllFilesBack();
        await settle();
        expect(run.toldElsewhere).toEqual([]);
        run.memory.stayAfterAll();
        expect(run.toldElsewhere).toEqual([...told]);
      },
    );

    test("a message that is out and a sign-out with no answer: Retry sends it with the same file", async () => {
      const gate = Promise.withResolvers<SendOutcome>();
      const run = createHarness({ answers: [gate.promise] });
      run.write("a");
      await settle();
      void run.memory.takeAllFilesBack();
      await settle();
      run.memory.stayAfterAll();
      gate.resolve({
        kind: "failed",
        reason: "No answer",
        mayHaveArrived: true,
      });
      await settle();
      run.memory.retry(office, "key");
      await settle();
      expect(run.calls).toEqual(["upload a:0", "message", "message"]);
      expect(run.messages[1]?.artefactVersionIds).toEqual(
        run.messages[0]?.artefactVersionIds,
      );
    });

    test("a busy server and a wait for the next try: there is no next try", async () => {
      const run = createHarness({
        upload: async () => ({ kind: "busy" }),
        waitsUntilStopped: true,
      });
      run.write("a");
      await settle();
      await signOut(run);
      expect(run.calls).toEqual(["upload a:0"]);
    });

    test("a file in the check and a ready one: both go back", async () => {
      const run = createHarness({
        scanOf: (versionId) => (versionId === "version-a" ? CLEAN : CHECKING),
      });
      run.write("a", "b");
      await settle();
      expect(run.kinds("a", "b")).toEqual(["ready", "checking"]);
      await signOut(run);
      expect(run.listOpenFiles()).toEqual([]);
      expect(run.messages).toEqual([]);
    });

    test("a new file at a text that perhaps arrived before: it goes back", async () => {
      const run = createHarness({ scanOf: () => CHECKING, isSecondTry: true });
      run.write("a");
      await settle();
      await signOut(run);
      expect(run.calls).toEqual(["upload a:0", "take back artefact-a"]);
    });

    test("a refused file that Nech stored: it goes back", async () => {
      const run = createHarness({ scanOf: () => VIRUS });
      run.write("a");
      await settle();
      expect(run.kinds("a")).toEqual(["failed"]);
      await signOut(run);
      expect(run.listOpenFiles()).toEqual([]);
    });

    test("a file with no answer: the sign-out says nothing, and Delete names the file, because it can be there", async () => {
      const run = createHarness({
        upload: async () => ({ kind: "no-answer" }),
      });
      run.write("a");
      await settle();
      await run.memory.takeAllFilesBack();
      expect(run.calls).toEqual(["upload a:0", "look for a:0"]);
      run.memory.stayAfterAll();
      run.memory.remove(office, "key");
      await settle();
      expect(run.calls).toEqual([
        "upload a:0",
        "look for a:0",
        "look for a:0",
        "still there a.jpg",
      ]);
    });

    test("two chats at the same time: each one by its own rule", async () => {
      const { upload, answer } = slowUpload();
      const message = Promise.withResolvers<SendOutcome>();
      const run = createHarness({
        upload: (scope, file) =>
          scope.conversationId === "trip"
            ? upload(scope, file)
            : Promise.resolve(stored(file.id)),
        answers: [message.promise],
      });
      run.write("a");
      run.memory.write(
        trip,
        createPendingSubmission({
          idempotencyKey: "trip",
          conversationId: "trip",
          channelSlug: "trip",
          channelName: "Trip",
          text: "The tickets",
          files: [fileOf("b")],
        }),
        "0",
      );
      await settle();
      const end = signOut(run);
      await settle();
      message.resolve({ kind: "sent", messageId: "m1", sequence: "8" });
      await settle();
      answer();
      await end;
      await settle();
      expect(run.listOpenFiles()).toEqual(["a"]);
      expect(run.messages).toHaveLength(1);
    });

    test("Stop with an upload that runs, and then the sign-out: the file goes back", async () => {
      const { upload, answer } = slowUpload();
      const run = createHarness({ upload });
      run.write("a");
      await settle();
      run.memory.stop(office, "key");
      await settle();
      expect(run.status()).toEqual(STOPPED);
      const end = signOut(run);
      await settle();
      answer();
      await end;
      await settle();
      expect(run.listOpenFiles()).toEqual([]);
    });

    test("Delete with an upload that runs, and then the sign-out: the file goes back", async () => {
      const { upload, answer } = slowUpload();
      const run = createHarness({ upload });
      run.write("a");
      await settle();
      run.memory.stop(office, "key");
      await settle();
      run.memory.remove(office, "key");
      expect(run.memory.hasUnsentWork()).toBe(false);
      const end = signOut(run);
      await settle();
      answer();
      await end;
      await settle();
      expect(run.listOpenFiles()).toEqual([]);
    });
  });

  test("[control:chat-files-sign-out-message] a sign-out waits for the answer to a message, and takes its files back only when Nech refused it", async () => {
    const cases: readonly {
      readonly answer: SendOutcome;
      readonly callsAfter: readonly string[];
    }[] = [
      {
        answer: { kind: "sent", messageId: "m1", sequence: "8" },
        callsAfter: [],
      },
      { answer: LOST_ANSWER, callsAfter: [] },
      {
        answer: { kind: "failed", reason: "Refused", mayHaveArrived: false },
        callsAfter: ["take back artefact-a"],
      },
      { answer: USED_KEY, callsAfter: ["take back artefact-a"] },
    ];
    for (const { answer, callsAfter } of cases) {
      const gate = Promise.withResolvers<SendOutcome>();
      const run = createHarness({ answers: [gate.promise] });
      const heard = new Set<number>();
      run.memory.subscribe(() =>
        heard.add(run.memory.countUnsent().unconfirmed),
      );
      run.write("a");
      await settle();
      expect(run.memory.countUnsent()).toEqual({
        notOut: 0,
        unconfirmed: 1,
        hasChosenFiles: false,
      });
      expect([...heard]).toEqual([0, 1]);
      const end = run.memory.takeAllFilesBack();
      await settle();
      expect(run.calls).toEqual(["upload a:0", "message"]);
      gate.resolve(answer);
      await end;
      expect(run.calls.slice(2)).toEqual([...callsAfter]);
    }
  });

  test("[control:chat-files-sign-out-next] after the start of a sign-out, no other message goes out", async () => {
    const gate = Promise.withResolvers<SendOutcome>();
    const run = createHarness({ answers: [gate.promise] });
    run.write("a");
    run.writeAs("second", "The prices", "b");
    await settle();
    const end = run.memory.takeAllFilesBack();
    gate.resolve({ kind: "sent", messageId: "m1", sequence: "8" });
    await end;
    await settle();
    expect(run.messages).toHaveLength(1);
    expect(run.calls).toEqual(["upload a:0", "message"]);
  });

  describe("[control:chat-files-sign-out-stay] a person who stays after a sign-out with no answer keeps the files of each message", () => {
    const REFUSED: SendOutcome = {
      kind: "failed",
      reason: "Not now",
      mayHaveArrived: false,
    };
    const stayAfterNoAnswer = async (
      run: ReturnType<typeof createHarness>,
    ): Promise<void> => {
      await run.memory.takeAllFilesBack();
      run.memory.stayAfterAll();
    };

    test("a file that went back: nothing goes out by itself, and Retry sends the message with a new upload of its file", async () => {
      const gate = Promise.withResolvers<SendOutcome>();
      const run = createHarness({ answers: [gate.promise] });
      run.write("a");
      run.writeAs("second", "The prices", "b");
      await settle();
      const end = run.memory.takeAllFilesBack();
      gate.resolve({
        kind: "failed",
        reason: "Refused",
        mayHaveArrived: false,
      });
      await end;
      run.memory.stayAfterAll();
      await settle();
      expect(
        run.memory.getOutbox(office).map(({ status }) => status.kind),
      ).toEqual(["failed", "failed"]);
      expect(run.messages).toHaveLength(1);
      expect(run.calls).toEqual([
        "upload a:0",
        "message",
        "take back artefact-a",
      ]);

      run.memory.retry(office, "key");
      await settle();
      expect(run.calls.slice(3)).toEqual(["upload a:1", "message"]);
      run.writeAs("third", "And the date", "c");
      await settle();
      expect(run.messages).toHaveLength(3);
    });

    test("a message that perhaps arrived: Nech touches no file and names no file, and Retry sends the same file", async () => {
      const run = createHarness({
        answers: [
          { kind: "failed", reason: "No answer", mayHaveArrived: true },
        ],
      });
      run.write("a");
      await settle();
      expect(run.memory.countUnsent()).toMatchObject({
        notOut: 0,
        unconfirmed: 1,
      });
      await stayAfterNoAnswer(run);
      await stayAfterNoAnswer(run);
      expect(run.calls).toEqual(["upload a:0", "message"]);
      expect(run.kinds("a")).toEqual(["ready"]);
      run.memory.retry(office, "key");
      await settle();
      expect(run.calls).toEqual(["upload a:0", "message", "message"]);
      expect(run.messages[1]?.artefactVersionIds).toEqual([
        "from-the-chat",
        "version-a",
      ]);
    });

    test("a file that did not go back: Retry sends the same file, after one more look at it", async () => {
      const looks: string[][] = [];
      const run = createHarness({
        answers: [REFUSED],
        takeBack: () => false,
        onLook: (files) => looks.push(files.map(({ versionId }) => versionId)),
      });
      run.write("a");
      await settle();
      await stayAfterNoAnswer(run);
      expect(run.kinds("a")).toEqual(["ready"]);
      run.memory.retry(office, "key");
      await settle();
      expect(run.calls).toEqual([
        "upload a:0",
        "message",
        "take back artefact-a",
        "message",
      ]);
      expect(looks).toEqual([["version-a"], ["version-a"]]);
      expect(run.status()?.kind).toBe("sent");
    });

    test.each([
      { isBackNow: true, named: [] },
      { isBackNow: false, named: ["still there a.jpg"] },
    ])(
      "a file that did not go back: Delete tries it again, and it names the file when it is still there = $named",
      async ({ isBackNow, named }) => {
        const answers = [false, isBackNow];
        const run = createHarness({
          answers: [REFUSED],
          takeBack: () => answers.shift() ?? false,
        });
        run.write("a");
        await settle();
        await stayAfterNoAnswer(run);
        run.memory.remove(office, "key");
        await settle();
        expect(run.calls.slice(2)).toEqual([
          "take back artefact-a",
          "take back artefact-a",
          ...named,
        ]);
      },
    );

    test("a file that did not go back: the next sign-out tries it again", async () => {
      const answers = [false, true];
      const run = createHarness({
        answers: [REFUSED],
        takeBack: () => answers.shift() ?? false,
      });
      run.write("a");
      await settle();
      await stayAfterNoAnswer(run);
      await stayAfterNoAnswer(run);
      await stayAfterNoAnswer(run);
      expect(run.calls.slice(2)).toEqual([
        "take back artefact-a",
        "take back artefact-a",
      ]);
    });

    test.each([{ isTakenBack: true }, { isTakenBack: false }])(
      "a file with a virus keeps its reason, and the message can go without it, when the files went back = $isTakenBack",
      async ({ isTakenBack }) => {
        const run = createHarness({
          scanOf: (id) => (id === "version-b" ? VIRUS : CLEAN),
          takeBack: () => isTakenBack,
        });
        run.write("a", "b");
        await settle();
        await stayAfterNoAnswer(run);
        expect(run.files.getProgress("b")).toMatchObject({
          kind: "failed",
          reason: "Nech found a virus and deleted the file",
        });
        run.memory.sendWithout(office, "key", [fileOf("b")]);
        await settle();
        expect(run.messages).toHaveLength(1);
        expect(run.calls.filter((call) => call.startsWith("upload"))).toEqual([
          "upload a:0",
          "upload b:0",
          ...(isTakenBack ? ["upload a:1"] : []),
        ]);
      },
    );

    test.each([
      { isTakenBack: true, after: ["upload a:1", "message"] },
      { isTakenBack: false, after: ["message"] },
    ])(
      "a file that is still on its way back: Retry waits for the answer, and then it does $after",
      async ({ isTakenBack, after }) => {
        const answer = Promise.withResolvers<boolean>();
        const run = createHarness({
          answers: [REFUSED],
          takeBack: () => answer.promise,
        });
        run.write("a");
        await settle();
        void run.memory.takeAllFilesBack();
        await settle();
        run.memory.stayAfterAll();
        run.memory.retry(office, "key");
        await settle();
        expect(run.calls.slice(2)).toEqual(["take back artefact-a"]);
        expect(run.kinds("a")).toEqual(["checking"]);
        run.memory.stop(office, "key");
        await settle();
        expect(run.status()).toEqual(STOPPED);
        run.memory.retry(office, "key");
        answer.resolve(isTakenBack);
        await settle();
        expect(run.calls.slice(3)).toEqual([...after]);
      },
    );

    test.each([
      { next: "Retry", after: ["upload a:1", "message"] },
      { next: "Delete", after: [] },
    ])(
      "two sign-outs, and only the first one takes the file back: $next waits for both answers",
      async ({ next, after }) => {
        const first = Promise.withResolvers<boolean>();
        const answers = [first.promise, false];
        const run = createHarness({
          answers: [REFUSED],
          takeBack: () => answers.shift() ?? false,
        });
        run.write("a");
        await settle();
        for (let tries = 0; tries < 2; tries += 1) {
          void run.memory.takeAllFilesBack();
          await settle();
          run.memory.stayAfterAll();
        }
        if (next === "Retry") run.memory.retry(office, "key");
        else run.memory.remove(office, "key");
        await settle();
        first.resolve(true);
        await settle();
        expect(
          run.calls.slice(2).filter((call) => !call.startsWith("take back")),
        ).toEqual([...after]);
      },
    );

    test("a file that went back without an answer: the message does not go out with it, and the next Retry uploads it again", async () => {
      let isRevoked = false;
      const run = createHarness({
        answers: [REFUSED],
        upload: async (_scope, _file, key) => stored(key),
        scanOf: (id) => ({
          ...CLEAN,
          revoked: id === "version-a:0" && isRevoked,
        }),
        takeBack: () => {
          isRevoked = true;
          return false;
        },
      });
      run.write("a");
      await settle();
      await stayAfterNoAnswer(run);
      run.memory.retry(office, "key");
      await settle();
      expect(run.files.getProgress("a")).toMatchObject({
        kind: "failed",
        reason: "Somebody took this file back, so nobody can open it",
      });
      expect(run.messages).toHaveLength(1);
      run.memory.retry(office, "key");
      await settle();
      expect(run.messages[1]?.artefactVersionIds).toEqual([
        "from-the-chat",
        "version-a:1",
      ]);
    });

    test("a file that went back is not one of the free files of the chat", async () => {
      const run = createHarness({ answers: [REFUSED] });
      run.write("a");
      await settle();
      await stayAfterNoAnswer(run);
      expect(run.files.isHeld("version-a")).toBe(true);
    });
  });

  test("[control:chat-files-retry-offline] Retry of stored files ends soon when the server does not answer, and it does not name the virus check", async () => {
    let isOnline = true;
    const run = createHarness({
      answers: [{ kind: "failed", reason: "Not now", mayHaveArrived: false }],
      takeBack: () => false,
      look: () => (isOnline ? "read" : "no-answer"),
    });
    run.write("a");
    await settle();
    isOnline = false;
    await run.memory.takeAllFilesBack();
    run.memory.stayAfterAll();
    const waitedBefore = run.countWaited();
    run.memory.retry(office, "key");
    await settle();
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "No answer from the server. Check your connection and try again.",
    });
    expect(run.countWaited() - waitedBefore).toBe(9_000);
    isOnline = true;
    run.memory.retry(office, "key");
    await settle();
    expect(run.status()?.kind).toBe("sent");
  });

  test("[control:chat-files-look-refused] a person who cannot read the chat any more hears this after the look, and the text goes into a note", async () => {
    const run = createHarness({ look: () => "no-access" });
    run.write("a");
    await settle();
    expect(run.memory.getOutbox(office)).toEqual([]);
    expect(run.calls).toEqual([
      "upload a:0",
      "take back artefact-a",
      "refused in #office: The window of today",
    ]);
  });

  test("[control:chat-files-refused-behind] when the chat refuses a message, each text that waits behind it goes into its own note", async () => {
    const run = createHarness({ look: () => "no-access" });
    run.write("a");
    run.writeAs("second", "And the prices");
    await settle();
    expect(run.memory.getOutbox(office)).toEqual([]);
    expect(run.toldElsewhere).toEqual([]);
    expect(run.calls.filter((call) => call.startsWith("refused"))).toEqual([
      "refused in #office: The window of today",
      "refused in #office: And the prices",
    ]);

    const open = createHarness({ look: () => "no-access" });
    const close = open.memory.openChat(office);
    open.write("a");
    open.writeAs("second", "And the prices");
    await settle();
    expect(
      open.memory.getOutbox(office).map(({ status }) => status.kind),
    ).toEqual(["failed", "failed"]);
    close();
    await settle();
    expect(open.memory.getOutbox(office)).toEqual([]);
  });

  test("[control:chat-files-no-look] a message whose check got no answer at all does not name the virus check", async () => {
    const run = createHarness({ look: () => "no-answer" });
    run.write("a");
    await settle();
    expect(run.status()).toEqual({
      kind: "failed",
      reason: "No answer from the server. Check your connection and try again.",
    });
  });

  test("[control:chat-files-short-gap] a message whose files just went up waits through a gap in the connection", async () => {
    let looks = 0;
    const run = createHarness({
      onLook: () => {
        looks += 1;
      },
      look: () => (looks > 10 ? "read" : "no-answer"),
    });
    run.write("a");
    await settle();
    expect(run.calls).toEqual(["upload a:0", "message"]);
    expect(run.status()?.kind).toBe("sent");
  });

  test("[control:chat-files-refused-later] a message that perhaps arrived keeps its files, also when the chat ends before the next try", async () => {
    const run = createHarness({ answers: [LOST_ANSWER, ARCHIVED] });
    run.write("a");
    await settle();
    run.memory.retry(office, "key");
    await settle();
    expect(run.memory.getOutbox(office)).toEqual([]);
    expect(run.listOpenFiles()).toEqual(["a"]);
    expect(run.refused).toEqual([{ label: "#office", mayHaveArrived: true }]);
    expect(run.calls).toEqual([
      "upload a:0",
      "message",
      "message",
      "still there a.jpg",
      "refused in #office: The window of today",
    ]);
  });

  test("[control:chat-refused-after-lost-answer] leaving a thread or restoring its refused reply keeps the first try unconfirmed", async () => {
    const run = createHarness({ answers: [LOST_ANSWER, ARCHIVED] });
    const thread = threadScopeOf(office, "invoice");
    const leave = run.memory.openChat(thread);
    run.memory.write(
      thread,
      createPendingSubmission({
        idempotencyKey: "reply",
        conversationId: office.conversationId,
        channelSlug: "office",
        channelName: "Office",
        threadRootMessageId: "invoice",
        text: "The invoice is paid",
      }),
      "7",
    );
    await settle();
    run.memory.retry(thread, "reply");
    await settle();
    expect(run.refused).toEqual([]);
    const saved = run.memory.listTexts();
    leave();
    await settle();
    const expected = [{ label: "a thread in #office", mayHaveArrived: true }];
    expect(run.refused).toEqual(expected);
    const restored = createHarness();
    restored.memory.restore(saved);
    expect(restored.refused).toEqual(expected);
  });

  test("[control:chat-files-endless-answer] Stop and the time limit end an answer whose text never ends", async () => {
    const browserFetch = globalThis.fetch;
    globalThis.fetch = Object.assign(
      async (_input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        new Response(
          new ReadableStream({
            start: (stream) => {
              init?.signal?.addEventListener("abort", () => {
                stream.error(new DOMException("Stopped", "AbortError"));
              });
            },
          }),
          { status: 201 },
        ),
      { preconnect: browserFetch.preconnect },
    );
    try {
      for (const ask of [
        (signal: AbortSignal) =>
          browserFileEffects.upload(
            office,
            fileOf("a"),
            "a:0",
            signal,
            neverStops(),
          ),
        (signal: AbortSignal) =>
          browserFileEffects.readScans(office, [storedOf("a")], signal),
      ]) {
        const control = new AbortController();
        const answer = ask(control.signal);
        await Bun.sleep(20);
        control.abort();
        expect(
          await Promise.race([
            answer,
            Bun.sleep(500).then(() => "it still reads"),
          ]),
        ).toEqual({ kind: "no-answer" });
      }
    } finally {
      globalThis.fetch = browserFetch;
    }
  });

  test("[control:chat-files-changed] a file that changed on the disk after the choice says so and reaches no server", async () => {
    const changed = Object.assign(new File(["x"], "plan.csv"), {
      slice: () => ({ arrayBuffer: () => Promise.reject(new Error("gone")) }),
    });
    expect(
      await browserFileEffects.upload(
        office,
        { id: "a", file: changed, name: "plan.csv", refusal: null },
        "a:0",
        new AbortController().signal,
        neverStops(),
      ),
    ).toEqual({
      kind: "refused",
      reason: "This file changed after you chose it. Add it again",
      isFromDevice: true,
    });
  });

  test("[control:chat-files-signed-out] the end of the session stops the upload and forgets the files", async () => {
    const signals: AbortSignal[] = [];
    const run = createHarness({
      upload: (_scope, _file, _key, signal) => {
        signals.push(signal);
        return new Promise(() => undefined);
      },
    });
    run.memory.setDraft(office, { files: [fileOf("draft")] });
    run.write("a", "b");
    await settle();
    expect(run.memory.countUnsent()).toEqual({
      notOut: 1,
      unconfirmed: 0,
      hasChosenFiles: true,
    });
    run.memory.clear();
    expect(signals.map(({ aborted }) => aborted)).toEqual([true]);
    expect(run.memory.hasUnsentWork()).toBe(false);
    expect(run.kinds("a")).toEqual(["waiting"]);
    await settle();
    expect(run.calls).toEqual(["upload a:0"]);

    const ended = createHarness({
      upload: async () => ({ kind: "signed-out" }),
    });
    ended.write("a");
    await settle();
    expect(ended.calls).toEqual(["upload a:0", "leave"]);
  });
});
