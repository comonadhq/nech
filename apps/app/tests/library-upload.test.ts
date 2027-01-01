import { afterEach, describe, expect, test } from "bun:test";
import type { ChatScope } from "../src/lib/chat-memory";
import { chooseForLibrary, type ChosenFile } from "../src/lib/chosen-files";
import type {
  FileSendingEffects,
  UploadOutcome,
} from "../src/lib/file-sending";
import { browserFileEffects } from "../src/lib/file-upload";
import type { LargeStep } from "../src/lib/large-upload";
import {
  answerOfStart,
  browserLargeUploadEffects,
} from "../src/lib/large-upload-client";
import {
  createLibraryUploads,
  endWords,
  type LibraryUpload,
  type LibraryUploads,
} from "../src/lib/library-upload";

const savedFetch = globalThis.fetch;
const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const never = new AbortController().signal;

afterEach(() => {
  globalThis.fetch = savedFetch;
  if (savedWindow === undefined) Reflect.deleteProperty(globalThis, "window");
  else Object.defineProperty(globalThis, "window", savedWindow);
});

const office: ChatScope = {
  workspaceId: "w1",
  workspaceSlug: "northwind",
  participantId: "alice",
  conversationId: "office",
  label: "#office",
  href: "/w/northwind/artefacts",
};
const sales: ChatScope = {
  ...office,
  conversationId: "sales",
  label: "#sales",
};
const elsewhere: ChatScope = { ...office, workspaceId: "w2" };

const fileOf = (name: string, bytes: number): ChosenFile =>
  chooseForLibrary(new File([new Uint8Array(bytes)], name), name);
const FILM = fileOf("film.mov", 4_000_001);
const OFFER = fileOf("offer.txt", 12);
const stored = (artefactId: string): UploadOutcome => ({
  kind: "stored",
  stored: { artefactId, versionId: `version of ${artefactId}` },
});
const FILM_IS_THERE = stored("film");
const NO_FILE: UploadOutcome = { kind: "stopped", hasNoFile: true };
const NO_ANSWER: UploadOutcome = { kind: "no-answer" };
const NOTHING_LEFT = {
  draft: { conversationId: null, title: "", description: "", chosen: null },
  upload: { kind: "none" },
  arrived: null,
} as const;

type Call = Parameters<FileSendingEffects["upload"]>;

function createHarness() {
  const calls: Call[] = [];
  const answers: PromiseWithResolvers<UploadOutcome>[] = [];
  const told: string[] = [];
  let left = 0;
  const library = createLibraryUploads({
    upload: (...call) => {
      const answer = Promise.withResolvers<UploadOutcome>();
      calls.push(call);
      answers.push(answer);
      return answer.promise;
    },
    newKey: () => `key ${calls.length + 1}`,
    tellFailure: ({ label }, words) => told.push(`${label}, ${words}`),
    leave: () => {
      left += 1;
    },
  });
  return {
    library,
    calls,
    told,
    sent: () =>
      calls.map(([{ label }, { name, library: texts }, key]) =>
        [label, name, texts?.title, key].join(", "),
      ),
    answer: (outcome: UploadOutcome) => answers.at(-1)?.resolve(outcome),
    fail: () => answers.at(-1)?.reject(new Error("the page broke")),
    countLeft: () => left,
  };
}

const press = (
  library: LibraryUploads,
  scope: ChatScope,
  chosen: ChosenFile,
  title = "",
): Promise<void> => {
  library.write(scope.workspaceId, { chosen, title });
  return library.begin(scope);
};
const wordsOf = (library: LibraryUploads) => endWords(library.getState("w1"));
const kindOf = (library: LibraryUploads, workspaceId = "w1") =>
  library.getState(workspaceId).upload.kind;
const running = (library: LibraryUploads) =>
  library.listUnsent().filter((item) => item.kind === "running");

describe("the upload of one file into the Library", () => {
  test("[control:library-leave-text] a draft belongs to its workspace until the person removes it", () => {
    const { library } = createHarness();
    expect(library.listUnsent()).toEqual([]);
    library.write("w1", {
      conversationId: "office",
      title: " ",
      description: "\n",
    });
    expect(library.listUnsent()).toEqual([]);
    library.write("w1", { title: "Hire" });
    library.write("w2", { description: "Price of the tables" });
    expect(library.listUnsent()).toEqual([
      { workspaceId: "w1", kind: "text" },
      { workspaceId: "w2", kind: "text" },
    ]);
    library.write("w2", { chosen: OFFER });
    library.write("w1", { title: "" });
    expect(library.listUnsent()).toEqual([
      { workspaceId: "w2", kind: "file", name: "offer.txt" },
    ]);
    library.write("w2", { chosen: null });
    expect(library.listUnsent()).toEqual([{ workspaceId: "w2", kind: "text" }]);
    library.clear();
    expect(library.listUnsent()).toEqual([]);
  });

  test("[control:library-leave-outcomes] only an arrival clears the draft and a missing answer keeps its warning", async () => {
    const ends: readonly [UploadOutcome, "file" | "uncertain" | "clear"][] = [
      [NO_FILE, "file"],
      [{ kind: "refused", reason: "No space" }, "file"],
      [{ kind: "busy" }, "file"],
      [{ kind: "busy", why: "no-line" }, "file"],
      [{ kind: "no-access" }, "file"],
      [{ kind: "no-access", canBeThere: true }, "uncertain"],
      [{ kind: "busy", why: "can-be-there" }, "uncertain"],
      [NO_ANSWER, "uncertain"],
      [FILM_IS_THERE, "clear"],
    ];
    for (const [end, kind] of ends) {
      const { library, answer } = createHarness();
      const run = press(library, office, FILM, "Lisbon");
      const file = { workspaceId: "w1", name: "film.mov" };
      expect(library.listUnsent()).toEqual([{ ...file, kind: "running" }]);
      answer(end);
      await run;
      expect(library.listUnsent(), JSON.stringify(end)).toEqual(
        kind === "clear" ? [] : [{ ...file, kind }],
      );
      if (kind === "clear") {
        library.write("w1", { title: "Next film" });
        expect(library.listUnsent()).toEqual([
          { workspaceId: "w1", kind: "text" },
        ]);
      }
    }
  });

  test("[control:library-leave-retry] a retry that loses the chat keeps the doubt until the file is removed", async () => {
    const { library, answer } = createHarness();
    const first = press(library, office, OFFER);
    answer(NO_ANSWER);
    await first;
    const retry = library.tryAgain("w1");
    expect(library.listUnsent()).toEqual([
      { workspaceId: "w1", kind: "uncertain", name: "offer.txt" },
    ]);
    answer({ kind: "no-access" });
    await retry;
    expect(library.listUnsent()).toEqual([
      { workspaceId: "w1", kind: "uncertain", name: "offer.txt" },
    ]);
    library.write("w1", { chosen: null });
    expect(library.listUnsent()).toEqual([]);
  });

  test("[control:library-leave-progress] a fresh upload address ends the doubt about the previous attempt", async () => {
    const { library, answer, calls } = createHarness();
    const first = press(library, office, FILM);
    answer(NO_ANSWER);
    await first;
    const retry = library.tryAgain("w1");
    const file = { workspaceId: "w1", name: "film.mov" };
    calls[1]?.[4].tell({ kind: "waiting" });
    expect(library.listUnsent()).toEqual([{ ...file, kind: "uncertain" }]);
    calls[1]?.[4].tell({ kind: "uploading", percent: 0, isAgain: false });
    expect(library.listUnsent()).toEqual([{ ...file, kind: "running" }]);
    answer(FILM_IS_THERE);
    await retry;
    expect(library.listUnsent()).toEqual([]);
  });

  test("[control:library-file-arrives] a file that arrived is named with its chat, and the form is empty and has no chat", async () => {
    const { library, calls, sent, answer } = createHarness();
    library.write("w1", { description: "Day 2" });
    const run = press(library, office, FILM, "Workshop");
    expect(running(library)).toHaveLength(1);
    expect(library.getState("w1").draft.conversationId).toBe("office");
    calls[0]?.[4].tell({ kind: "uploading", percent: 43, isAgain: false });
    expect(library.getState("w1").upload).toMatchObject({
      kind: "running",
      sending: { scope: office },
      progress: { kind: "uploading", percent: 43, isAgain: false },
      isStopping: false,
    });
    expect(wordsOf(library)).toBeNull();
    answer(FILM_IS_THERE);
    await run;
    expect(library.getState("w1")).toEqual({
      ...NOTHING_LEFT,
      arrived: {
        artefactId: "film",
        name: "film.mov",
        label: "#office",
        wasStopped: false,
      },
    });
    expect(wordsOf(library)).toBe("film.mov arrived in #office.");
    expect(library.listUnsent()).toHaveLength(0);
    expect(sent()).toEqual(["#office, film.mov, Workshop, key 1"]);
    expect(calls[0]?.[1].library?.description).toBe("Day 2");
  });

  test("[control:library-file-stop] Stop ends the bytes, the form keeps everything, and the next press is a new upload", async () => {
    const { library, calls, sent, answer } = createHarness();
    const run = press(library, office, FILM, "Workshop");
    library.stop("w1");
    expect(calls[0]?.[4].stop.aborted).toBe(true);
    expect(library.getState("w1").upload).toMatchObject({ isStopping: true });
    calls[0]?.[4].tell({ kind: "waiting" });
    expect(library.getState("w1").upload).toMatchObject({
      progress: { kind: "uploading" },
    });
    answer(NO_FILE);
    await run;
    expect(library.getState("w1")).toMatchObject({
      draft: { title: "Workshop", chosen: FILM },
      upload: { kind: "stopped" },
    });
    expect(wordsOf(library)).toBe("The upload of film.mov stopped.");
    library.write("w1", { conversationId: "sales", title: "Lisbon" });
    void library.begin(sales);
    expect(sent()).toEqual([
      "#office, film.mov, Workshop, key 1",
      "#sales, film.mov, Lisbon, key 2",
    ]);
  });

  test("[control:library-file-stop-late] a file that arrived before Stop is named, and the form says that Stop came too late", async () => {
    const { library, answer } = createHarness();
    const run = press(library, office, FILM);
    library.stop("w1");
    answer(FILM_IS_THERE);
    await run;
    expect(kindOf(library)).toBe("none");
    expect(wordsOf(library)).toBe(
      "Stop came too late. film.mov arrived in #office.",
    );
  });

  test("[control:library-file-small] a small file has no Stop, and a press during its upload starts nothing", async () => {
    const { library, calls } = createHarness();
    void press(library, office, OFFER);
    library.stop("w1");
    expect(library.getState("w1").upload).toMatchObject({ isStopping: false });
    expect(calls[0]?.[4].stop.aborted).toBe(false);
    library.write("w1", { chosen: null, title: "Other" });
    void library.begin(sales);
    expect(library.getState("w1").draft).toMatchObject({
      chosen: OFFER,
      title: "",
    });
    expect(calls).toHaveLength(1);
  });

  test("[control:library-file-unknown] when nobody knows if the file arrived, the form is closed, and the next press sends exactly the same", async () => {
    for (const [end, words] of [
      [
        ({ answer }) => answer(NO_ANSWER),
        "offer.txt: Nech does not know if this file arrived. It is safe to try again.",
      ],
      [
        ({ fail }) => fail(),
        "offer.txt: Nech does not know if this file arrived. It is safe to try again.",
      ],
      [
        ({ answer }) => answer({ kind: "busy" }),
        "offer.txt: Nech takes no more files at this moment. Try again in one minute.",
      ],
    ] satisfies readonly [
      (harness: ReturnType<typeof createHarness>) => void,
      string,
    ][]) {
      const harness = createHarness();
      const { library, sent, answer } = harness;
      const first = press(library, office, OFFER, "Offer");
      end(harness);
      await first;
      expect(kindOf(library)).toBe("unknown");
      expect(wordsOf(library)).toBe(words);
      library.write("w1", { conversationId: "sales", title: "Other" });
      expect(library.getState("w1").draft).toMatchObject({
        conversationId: "office",
        title: "Offer",
      });
      await library.begin(sales);
      expect(sent()).toHaveLength(1);
      const second = library.tryAgain("w1");
      answer(stored("offer"));
      await second;
      expect(sent()).toEqual([
        "#office, offer.txt, Offer, key 1",
        "#office, offer.txt, Offer, key 1",
      ]);
      expect(wordsOf(library)).toBe("offer.txt arrived in #office.");
    }
  });

  describe("[control:library-file-doubt] a second try after an unknown end", () => {
    const UNKNOWN =
      "film.mov: Nech does not know if this file arrived. It is safe to try again.";
    const REFUSED = { kind: "refused", reason: "This file is too large" };
    const percent = { kind: "uploading", percent: 0, isAgain: false } as const;
    for (const [name, outcome, words, step] of [
      ["Stop with no question", { kind: "stopped" }, UNKNOWN],
      [
        "Stop before a percent",
        { kind: "stopped" },
        UNKNOWN,
        { kind: "waiting" },
      ],
      [
        "a file that changed",
        { ...REFUSED, isFromDevice: true },
        "film.mov: This file changed after you chose it. Nech does not know if the first one arrived. Look in the chat.",
      ],
      ["a busy API", { kind: "busy" }, UNKNOWN],
      ["no line", { kind: "busy", why: "no-line" }, UNKNOWN],
      ["no answer", NO_ANSWER, UNKNOWN],
      ["no file", NO_FILE, "The upload of film.mov stopped."],
      [
        "Stop after a percent",
        { kind: "stopped" },
        "The upload of film.mov stopped.",
        percent,
      ],
      ["a refusal of the API", REFUSED, "film.mov: This file is too large."],
      [
        "a lost access",
        { kind: "no-access" },
        "film.mov: You cannot write in this chat any more. Nech does not know if the file arrived there.",
      ],
      ["the file is there", FILM_IS_THERE, "film.mov arrived in #office."],
    ] as readonly (readonly [string, UploadOutcome, string, LargeStep?])[])
      test(name, async () => {
        const { library, calls, told, sent, answer } = createHarness();
        const first = press(library, office, FILM, "Workshop");
        answer(NO_ANSWER);
        await first;
        const second = library.tryAgain("w1");
        if (step !== undefined) calls[1]?.[4].tell(step);
        answer(outcome);
        await second;
        expect(wordsOf(library)).toBe(words);
        expect(told.slice(1)).toEqual(
          ["none", "stopped"].includes(kindOf(library))
            ? []
            : [`#office, ${words}`],
        );
        const isClosed = words === UNKNOWN || name === "a file that changed";
        expect(kindOf(library) === "unknown").toBe(isClosed);
        if (!isClosed) return;
        void library.tryAgain("w1");
        expect(sent()).toEqual(
          Array.from({ length: 3 }, () => "#office, film.mov, Workshop, key 1"),
        );
      });
  });

  test("[control:library-file-no-doubt] a file that never left the device makes no doubt, also after a second try", async () => {
    const { library, sent, answer } = createHarness();
    const NO_LINE = { kind: "busy", why: "no-line" } as const;
    const first = press(library, office, FILM);
    answer(NO_LINE);
    await first;
    const second = library.tryAgain("w1");
    answer(NO_LINE);
    await second;
    expect(wordsOf(library)).toBe("film.mov: The connection broke. Try again.");
    const third = library.tryAgain("w1");
    library.stop("w1");
    answer({ kind: "stopped" });
    await third;
    expect(wordsOf(library)).toBe("The upload of film.mov stopped.");
    const fourth = library.begin(office);
    answer({ kind: "busy", why: "can-be-there" });
    await fourth;
    const fifth = library.tryAgain("w1");
    answer(NO_LINE);
    await fifth;
    expect(wordsOf(library)).toBe(
      "film.mov: Nech does not know if this file arrived. It is safe to try again.",
    );
    expect(new Set(sent()).size).toBe(2);
  });

  test("[control:library-file-first-end] on the first try, Stop and a file that changed open the form, and a busy API has its own words", async () => {
    for (const [outcome, kind, words] of [
      [{ kind: "stopped" }, "stopped", "The upload of film.mov stopped."],
      [
        { kind: "refused", reason: "This file changed", isFromDevice: true },
        "refused",
        "film.mov: This file changed.",
      ],
      [
        { kind: "busy" },
        "unknown",
        "film.mov: Nech takes no more files at this moment. Try again in one minute.",
      ],
      [
        { kind: "busy", why: "no-line" },
        "unknown",
        "film.mov: The connection broke. Try again.",
      ],
      [
        { kind: "no-access", canBeThere: true },
        "refused",
        "film.mov: You cannot write in this chat any more. Nech does not know if the file arrived there.",
      ],
    ] satisfies readonly [UploadOutcome, LibraryUpload["kind"], string][]) {
      const { library, answer } = createHarness();
      const run = press(library, office, FILM);
      answer(outcome);
      await run;
      expect(kindOf(library)).toBe(kind);
      expect(wordsOf(library)).toBe(words);
    }
  });

  test("[control:library-file-remove] Remove opens the form again after an unknown end, and the next file has its own key", async () => {
    const { library, sent, answer } = createHarness();
    const run = press(library, office, OFFER, "Offer");
    answer(NO_ANSWER);
    await run;
    library.write("w1", { chosen: null });
    expect(library.getState("w1")).toMatchObject({
      draft: { title: "Offer", chosen: null },
      upload: { kind: "none" },
    });
    void press(library, sales, OFFER, "Offer");
    expect(sent()[1]).toBe("#sales, offer.txt, Offer, key 2");
  });

  test("[control:library-file-refused] a refusal stands at the file, everything stays, and the form is open", async () => {
    for (const [outcome, words] of [
      [
        {
          kind: "refused",
          reason: "This workspace has no space left for files",
        },
        "offer.txt: This workspace has no space left for files.",
      ],
      [
        { kind: "no-access" },
        "offer.txt: You cannot write in this chat any more.",
      ],
    ] satisfies readonly [UploadOutcome, string][]) {
      const { library, sent, answer } = createHarness();
      const run = press(library, office, OFFER, "Offer");
      answer(outcome);
      await run;
      expect(wordsOf(library)).toBe(words);
      library.write("w1", { title: "Offer" });
      expect(wordsOf(library)).toBe(words);
      library.write("w1", { conversationId: "sales" });
      expect(wordsOf(library)).toBeNull();
      void library.begin(sales);
      expect(sent()[1]).toBe("#sales, offer.txt, Offer, key 2");
    }
  });

  test("[control:library-file-refused-choice] a refused file and an empty form never go out", async () => {
    const { library, calls } = createHarness();
    await library.begin(office);
    await library.tryAgain("w1");
    await press(library, office, fileOf("empty.txt", 0));
    expect(kindOf(library)).toBe("none");
    expect(calls).toEqual([]);
  });

  test("[control:library-file-signed-out] a lost session opens the sign-in and leaves nothing", async () => {
    const { library, answer, countLeft } = createHarness();
    const run = press(library, office, OFFER, "Salaries");
    answer({ kind: "signed-out" });
    await run;
    expect(countLeft()).toBe(1);
    expect(library.getState("w1")).toEqual(NOTHING_LEFT);
  });

  test("[control:library-file-sign-out] a sign-out stops a large file, ends the call of a small one, waits for both and tells no failure", async () => {
    const { library, calls, told, answer } = createHarness();
    void press(library, office, FILM);
    const film = answer;
    expect(calls).toHaveLength(1);
    let isOver = false;
    const end = library.stopAll().then(() => {
      isOver = true;
    });
    expect(calls[0]?.[4].stop.aborted).toBe(true);
    expect(calls[0]?.[3].aborted).toBe(false);
    await Promise.resolve();
    expect(isOver).toBe(false);
    film(NO_FILE);
    await end;
    void press(library, elsewhere, OFFER);
    const next = library.stopAll();
    expect(calls[1]?.[3].aborted).toBe(true);
    answer(NO_ANSWER);
    await next;
    expect(kindOf(library, "w2")).toBe("unknown");
    expect(told).toEqual([]);
    expect(running(library)).toHaveLength(0);
  });

  test("[control:library-file-person] the next person at this screen finds no file and no text of the person before, also after a late answer", async () => {
    for (const late of [FILM_IS_THERE, { kind: "signed-out" } as const]) {
      const { library, calls, answer, countLeft } = createHarness();
      const run = press(library, office, FILM, "Salaries");
      library.clear();
      expect(calls[0]?.[3].aborted).toBe(true);
      expect(library.getState("w1")).toEqual(NOTHING_LEFT);
      calls[0]?.[4].tell({ kind: "saving" });
      answer(late);
      await run;
      expect(library.getState("w1")).toEqual(NOTHING_LEFT);
      expect(countLeft()).toBe(0);
      expect(library.listUnsent()).toHaveLength(0);
    }
  });

  test("[control:library-file-workspaces] each Workspace has its own file and its own texts", async () => {
    const { library, sent } = createHarness();
    void press(library, office, FILM, "Workshop");
    void press(library, elsewhere, OFFER, "Offer");
    expect(running(library)).toHaveLength(2);
    library.stop("w1");
    expect(library.getState("w1").upload).toMatchObject({ isStopping: true });
    expect(library.getState("w2").upload).toMatchObject({ isStopping: false });
    expect(sent()).toEqual([
      "#office, film.mov, Workshop, key 1",
      "#office, offer.txt, Offer, key 2",
    ]);
  });

  describe("[control:library-file-answers] each answer to a small file", () => {
    const send = async (answer: () => Response) => {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { location: { origin: "https://app.example" } },
      });
      globalThis.fetch = Object.assign(async () => answer(), {
        preconnect: savedFetch.preconnect,
      });
      return browserFileEffects.upload(office, OFFER, "a:0", never, {
        stop: never,
        tell: () => undefined,
      });
    };
    test.each([
      [201, { kind: "no-answer" }],
      [500, { kind: "no-answer" }],
      [502, { kind: "no-answer" }],
      [503, { kind: "busy", why: "can-be-there" }],
      [504, { kind: "busy", why: "can-be-there" }],
      [429, { kind: "busy" }],
      [403, { kind: "no-access" }],
      [404, { kind: "no-access" }],
      [401, { kind: "signed-out" }],
    ])("the status %i with no body to read", async (status, outcome) => {
      expect(
        await send(() => new Response("<html>", { status })),
      ).toEqual<unknown>(outcome);
    });

    test("[control:small-file-nothing-saved] only a 503 with a time for the next try says that nothing was saved", async () => {
      const said = {
        error: { code: "STORAGE_UNAVAILABLE", message: "Nothing was saved." },
      };
      const headers = { "Retry-After": "5" };
      const inDoubt = { kind: "busy", why: "can-be-there" };
      for (const [init, outcome] of [
        [{ status: 503, headers }, { kind: "busy" }],
        [{ status: 503 }, inDoubt],
        [{ status: 504, headers }, inDoubt],
      ] as const)
        expect(await send(() => Response.json(said, init))).toEqual<unknown>(
          outcome,
        );
    });

    const PRIVATE_DATA =
      "Nech cannot remove the private data from this file, because it cannot read the structure. Save the file again and upload it";
    const NECH_IS_FULL =
      "Nech has no space for new files at this moment. Nothing was saved. Your administrator can write to help@example.com";
    test.each([
      ["INVALID_INPUT", `${PRIVATE_DATA}.`, PRIVATE_DATA],
      ["QUOTA_EXCEEDED", `${NECH_IS_FULL}.`, NECH_IS_FULL],
      [
        "QUOTA_EXCEEDED",
        "workspace storage quota exceeded (5 of 5)",
        "This workspace has no space left for files",
      ],
      [
        "QUOTA_EXCEEDED",
        "workspace is read-only until billing is restored",
        "This workspace is read-only now, so nobody can add a file",
      ],
      [
        "QUOTA_EXCEEDED",
        "workspace is read-only (deletion_scheduled)",
        "This workspace is read-only now, so nobody can add a file",
      ],
      [
        "QUOTA_EXCEEDED",
        "workspace members quota exceeded",
        "Nech did not take this file",
      ],
      [
        "QUOTA_EXCEEDED",
        "10 of your files are on their way. Wait until one is there.",
        "10 of your files are on their way. Wait until one is there",
      ],
      [
        "CONFLICT",
        "cannot upload to an archived conversation",
        "This channel is archived, so nobody can send a file there",
      ],
      [
        "IDEMPOTENCY_CONFLICT",
        "the key belongs to a different file",
        "Nech did not take this file",
      ],
      [
        "INVALID_INPUT",
        "sha256 must be 64 hex characters",
        "Nech did not take this file",
      ],
    ])("%s, %s", async (code, message, reason) => {
      const answer = { error: { code, message } };
      expect(await send(() => Response.json(answer, { status: 400 }))).toEqual({
        kind: "refused",
        reason,
      });
      expect(answerOfStart(400, answer)).toEqual({ kind: "refused", reason });
    });
  });

  test("[control:library-original] the Library lets original photos and scans up to 25 MiB reach the check", () => {
    const choose = (name: string, type: string, size: number) =>
      chooseForLibrary(new File([new Uint8Array(size)], name, { type }), name);
    for (const [name, type, size] of [
      ["IMG_1.jpg", "image/jpeg", 25_000_000],
      ["IMG_2.heic", "image/heic", 6_000_000],
      ["film.mov", "video/quicktime", 18_000_000],
      ["contract.pdf", "application/pdf", 26_214_400],
      ["run.gif", "image/gif", 4_000_001],
      ["scan.tiff", "image/tiff", 6_000_000],
      ["run.gif", "image/gif", 4_000_000],
      ["a.jxl", "image/jxl", 26_214_400],
      ["a.cr3", "", 26_214_400],
    ] as const) {
      const chosen = choose(name, type, size);
      expect(chosen.refusal).toBeNull();
      expect(chosen.file.size).toBe(size);
      expect(chosen.library).toEqual({ title: "", description: "" });
    }
    expect(choose("empty.txt", "text/plain", 0).refusal).toBe(
      "This file is empty",
    );
    for (const [name, type, size] of [
      ["film.mov", "video/quicktime", 26_214_401],
      ["scan.tiff", "image/tiff", 26_214_401],
      ["paint.bmp", "image/bmp", 6_000_000],
    ] as const)
      expect(choose(name, type, size).refusal).not.toBeNull();
  });

  test("[control:library-file-texts] a file for the Library goes out as the original, with its title and its description, and with no title it has its name", async () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { origin: "https://app.example" } },
    });
    let draws = 0;
    Object.defineProperty(globalThis, "Image", {
      configurable: true,
      value: class {
        constructor() {
          draws += 1;
        }
        readonly decode = () => Promise.reject(new Error("not a picture"));
      },
    });
    const sent: Record<string, unknown>[] = [];
    globalThis.fetch = Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        sent.push(
          init?.body instanceof FormData
            ? Object.fromEntries(init.body)
            : JSON.parse(String(init?.body)),
        );
        return new Response(null, { status: 400 });
      },
      { preconnect: savedFetch.preconnect },
    );
    const send = (file: File, title: string, description: string) =>
      browserFileEffects.upload(
        office,
        { ...chooseForLibrary(file, "a"), library: { title, description } },
        "a:0",
        never,
        { stop: never, tell: () => undefined },
      );
    const photo = new File(["original"], "IMG_7.heic", { type: "image/heic" });
    await send(photo, "  Offer for Lisbon ", " Signed ");
    await send(photo, "  ", "");
    await browserLargeUploadEffects.start(
      {
        scope: office,
        file: new File(["original"], "IMG_8.jpg", { type: "image/jpeg" }),
        name: "IMG_8.jpg",
        key: "b:0",
        title: "x".repeat(201),
        description: "Signed",
      },
      never,
    );
    const [first, second, large] = sent;
    expect(first).toMatchObject({
      title: "Offer for Lisbon",
      description: "Signed",
    });
    const file = first?.file;
    expect(file instanceof File ? await file.text() : null).toBe("original");
    expect(file instanceof File ? file.name : null).toBe("IMG_7.heic");
    expect(second?.title).toBe("IMG_7.heic");
    expect(second).not.toHaveProperty("description");
    expect(large).toMatchObject({
      title: "x".repeat(200),
      description: "Signed",
      filename: "IMG_8.jpg",
    });
    expect(draws).toBe(0);
    await browserFileEffects.upload(
      office,
      { id: "c", file: photo, name: "IMG_7.heic", refusal: null },
      "c:0",
      never,
      { stop: never, tell: () => undefined },
    );
    expect(draws).toBe(1);
    Reflect.deleteProperty(globalThis, "Image");
  });
});
