import { afterEach, describe, expect, test } from "bun:test";
import type { ChatScope } from "../src/lib/chat-memory";
import { chooseForLibrary, type ChosenFile } from "../src/lib/chosen-files";
import type {
  FileSendingEffects,
  UploadOutcome,
} from "../src/lib/file-sending";
import { browserFileEffects } from "../src/lib/file-upload";
import { browserLargeUploadEffects } from "../src/lib/large-upload-client";
import {
  createLibraryUploads,
  endWords,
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
  let left = 0;
  const library = createLibraryUploads({
    upload: (...call) => {
      const answer = Promise.withResolvers<UploadOutcome>();
      calls.push(call);
      answers.push(answer);
      return answer.promise;
    },
    newKey: () => `key ${calls.length + 1}`,
    leave: () => {
      left += 1;
    },
  });
  return {
    library,
    calls,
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

describe("the upload of one file into the Library", () => {
  test("[control:library-file-arrives] a file that arrived is named with its chat, and the form is empty and has no chat", async () => {
    const { library, calls, sent, answer } = createHarness();
    library.write("w1", { description: "Day 2" });
    const run = press(library, office, FILM, "Workshop");
    expect(library.countRunning()).toBe(1);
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
    expect(library.countRunning()).toBe(0);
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
      library.write("w1", { conversationId: "sales" });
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

  test("[control:library-file-sign-out] a sign-out stops a large file, ends the call of a small one and waits for both", async () => {
    const { library, calls, answer } = createHarness();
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
    expect(library.countRunning()).toBe(0);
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
      expect(library.countRunning()).toBe(0);
    }
  });

  test("[control:library-file-workspaces] each Workspace has its own file and its own texts", async () => {
    const { library, sent } = createHarness();
    void press(library, office, FILM, "Workshop");
    void press(library, elsewhere, OFFER, "Offer");
    expect(library.countRunning()).toBe(2);
    library.stop("w1");
    expect(library.getState("w1").upload).toMatchObject({ isStopping: true });
    expect(library.getState("w2").upload).toMatchObject({ isStopping: false });
    expect(sent()).toEqual([
      "#office, film.mov, Workshop, key 1",
      "#office, offer.txt, Offer, key 2",
    ]);
  });

  test("[control:library-file-reasons] a small file shows the reason of the API when it speaks to people, and no words of the machine", async () => {
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: { origin: "https://app.example" } },
    });
    const reasonOf = async (code: string, message: string) => {
      globalThis.fetch = Object.assign(
        async () =>
          Response.json({ error: { code, message } }, { status: 409 }),
        { preconnect: savedFetch.preconnect },
      );
      const outcome = await browserFileEffects.upload(
        office,
        OFFER,
        "a:0",
        never,
        { stop: never, tell: () => undefined },
      );
      return outcome.kind === "refused" ? outcome.reason : outcome.kind;
    };
    expect(
      await reasonOf(
        "INVALID_INPUT",
        "Nech cannot remove the private data from this file, because it cannot read the structure. Save the file again and upload it.",
      ),
    ).toBe(
      "Nech cannot remove the private data from this file, because it cannot read the structure. Save the file again and upload it",
    );
    expect(
      await reasonOf("CONFLICT", "cannot upload to an archived conversation"),
    ).toBe("This channel is archived, so nobody can send a file there");
    expect(await reasonOf("QUOTA_EXCEEDED", "workspace storage is full")).toBe(
      "This workspace has no space left for files",
    );
    expect(
      await reasonOf("INVALID_INPUT", "sha256 must be 64 hex characters"),
    ).toBe("Nech did not take this file");
  });

  test("[control:library-original] the Library keeps the original of a photo, and refuses only what keeps its place", () => {
    const choose = (name: string, type: string, size: number) =>
      chooseForLibrary(new File([new Uint8Array(size)], name, { type }), name);
    for (const [name, type, size] of [
      ["IMG_1.jpg", "image/jpeg", 25_000_000],
      ["IMG_2.heic", "image/heic", 6_000_000],
      ["film.mov", "video/quicktime", 18_000_000],
      ["contract.pdf", "application/pdf", 26_214_400],
      ["run.gif", "image/gif", 4_000_000],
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
      ["run.gif", "image/gif", 4_000_001],
      ["scan.tiff", "image/tiff", 6_000_000],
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
