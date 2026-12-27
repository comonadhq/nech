import { afterEach, expect, test } from "bun:test";
import {
  closeUpload,
  startUpload,
  uploadArtefactMultipart,
} from "../src/lib/api-client";
import type { ChatScope } from "../src/lib/chat-memory";
import { fetchInTime } from "../src/lib/file-calls";
import { browserFileEffects } from "../src/lib/file-upload";
import { browserLargeUploadEffects } from "../src/lib/large-upload-client";
import { relayApiResult } from "../src/lib/route-helpers";
import { normalizeMimeType } from "../../../packages/domain/src";

const savedFetch = globalThis.fetch;
const savedWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const bodies: unknown[] = [];

function answerEachCall(respond: () => Response): void {
  bodies.length = 0;
  globalThis.fetch = Object.assign(
    async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (typeof init?.body === "string") bodies.push(JSON.parse(init.body));
      return respond();
    },
    { preconnect: savedFetch.preconnect },
  );
}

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
  href: "/w/northwind/channels/office",
};
const never = new AbortController().signal;

test("[control:large-page-old-api] an API with no such door is no lost access to the chat", async () => {
  const start = () =>
    startUpload("token", "w1", {
      conversationId: "office",
      idempotencyKey: "a:0",
      title: "Film",
      filename: "film.mp4",
      sizeBytes: 5_000_000,
    });
  answerEachCall(() => new Response("404 Not Found", { status: 404 }));
  expect(await start()).toMatchObject({ ok: false, status: 503 });
  answerEachCall(() =>
    Response.json(
      {
        error: {
          code: "CONVERSATION_UNAVAILABLE",
          message: "conversation is unavailable",
        },
      },
      { status: 404 },
    ),
  );
  expect(await start()).toMatchObject({ ok: false, status: 404 });
});

const lost = (): Response => {
  throw new TypeError("fetch failed");
};

test("[control:small-file-end] the app server names a time for the next try only when the API did, because only then nothing was saved", async () => {
  const headers = { "Retry-After": "5" };
  const error = { code: "STORAGE_UNAVAILABLE", message: "Not now." };
  for (const [respond, status, retryAfter] of [
    [() => Response.json({ error }, { status: 503, headers }), 503, "5"],
    [() => Response.json({ error }, { status: 503 }), 503, null],
    [() => Response.json({ error }, { status: 504 }), 504, null],
    [() => new Response("<html>", { status: 504 }), 504, null],
    [() => new Response("<html>", { status: 502 }), 502, null],
    [() => new Response("half an ans", { status: 201 }), 503, null],
    [lost, 503, null],
  ] as const) {
    answerEachCall(respond);
    const relayed = relayApiResult(
      await uploadArtefactMultipart(
        "token",
        "w1",
        "multipart/form-data; boundary=x",
        new ArrayBuffer(1),
      ),
    );
    expect([relayed.status, relayed.headers.get("Retry-After")]).toEqual([
      status,
      retryAfter,
    ]);
  }
});

test("[control:large-page-close-answer] the page takes a file as not there only from an API that still sees the chat for this person", async () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://app.example" } },
  });
  const film = {
    scope: office,
    name: "film",
    key: "a:0",
    file: new File(["x"], "film"),
  };
  const named = { conversationId: "office", idempotencyKey: "a:0" };
  const unknown = [{ kind: "unknown" }, "no-answer"] as const;
  for (const [ofTheApi, [found, closed]] of [
    [
      () => Response.json({ storedArtefactId: null, isMember: true }),
      [{ kind: "none" }, "no-file"],
    ],
    [
      () => Response.json({ storedArtefactId: "film" }),
      [{ kind: "there", artefactId: "film" }, "file-is-there"],
    ],
    [() => Response.json({ storedArtefactId: null, isMember: false }), unknown],
    [() => Response.json({ storedArtefactId: null }), unknown],
    [lost, unknown],
  ] as const) {
    answerEachCall(ofTheApi);
    const relay = async () =>
      relayApiResult(await closeUpload("token", "w1", named));
    const [forDelete, forStop] = [await relay(), await relay()];
    answerEachCall(() => forDelete);
    expect(
      await browserFileEffects.lookForFile(office, "a:0"),
    ).toEqual<unknown>(found);
    expect(bodies).toEqual([named]);
    answerEachCall(() => forStop);
    expect(await browserLargeUploadEffects.close(film)).toBe(closed);
  }
  const ofTheLastRelease = () => Response.json({ storedArtefactId: null });
  for (const respond of [lost, ofTheLastRelease]) {
    answerEachCall(respond);
    expect(await browserFileEffects.lookForFile(office, "a:0")).toEqual({
      kind: "unknown",
    });
  }
});

test("[control:large-page-type-rule] the page names a type only when the API takes it", async () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://app.example" } },
  });
  answerEachCall(() => new Response(null, { status: 503 }));
  const types = [
    "video/mp4",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.emusic-emusic_package",
    "application/.x",
    `application/${"x".repeat(65)}`,
    "text/plain;charset=utf-8",
    "",
  ];
  for (const type of types)
    await browserLargeUploadEffects.start(
      {
        scope: office,
        name: "film",
        key: "a:0",
        file: new File(["x"], "film", { type }),
      },
      never,
    );
  const sent = bodies.map((body) =>
    typeof body === "object" && body !== null && "mimeType" in body
      ? String(body.mimeType)
      : null,
  );
  expect(sent.slice(0, 2)).toEqual(types.slice(0, 2));
  expect(sent.slice(2)).toEqual([null, null, null, null, null]);
  for (const type of sent)
    if (type !== null) expect(normalizeMimeType(type).ok).toBe(true);
});

test("[control:large-page-first-bytes] a file with the first bytes of a TIFF, a raw photo, a JPEG XL or a GIF stays above 4 MB, whatever its name says", async () => {
  const outcomeOf = (name: string, type: string, start: string, at = 0) => {
    const bytes = Buffer.alloc(5_200_000, "a line of a table\n");
    bytes.write(start, at, "latin1");
    return browserFileEffects.upload(
      office,
      {
        id: "a",
        name,
        refusal: null,
        file: new File([bytes], name, { type }),
      },
      "a:0",
      never,
      { stop: AbortSignal.abort(), tell: () => undefined },
    );
  };
  const refused = {
    kind: "refused",
    reason:
      "5.2 MB. This type of picture can have up to 4 MB, because Nech cannot remove the place where it was made",
    isFromDevice: true,
  } as const;
  for (const [start, at] of [
    ["II*\0", 0],
    ["MM\0*", 0],
    ["II+\0", 0],
    ["MM\0+", 0],
    ["IIRO\x08\0\0\0", 0],
    ["IIRS\x08\0\0\0", 0],
    ["MMOR\0\0\0\x08", 0],
    ["IIU\0", 0],
    ["II\x1a\0\0\0HEAPCCDR", 0],
    ["\0\0\0\x18ftypcrx ", 0],
    ["FUJIFILMCCD-RAW", 0],
    ["\0MRM", 0],
    ["FOVb\0\0\x02\0", 0],
    ["\xff\x0a", 0],
    ["\0\0\0\x0cJXL \r\n\x87\n", 0],
    ["GIF89a\xe0\x01\x0e\x01\xf7\0\0", 0],
    ["GIF87a\x40\x0b\x40\x0b\xf7\0\0", 0],
  ] as const)
    for (const [name, type] of [
      ["offer.pdf", "application/pdf"],
      ["IMG_1", ""],
      ["IMG_1.CR3_original", ""],
    ] as const)
      expect([start, await outcomeOf(name, type, start, at)]).toEqual([
        start,
        refused,
      ]);
  for (const start of [
    "%PDF",
    "\xff\xd8\xff\xe0",
    "\0\0\0\x18ftypheic",
    "\0\0\0\x18ftypqt  ",
    "8BPS",
    "PK\x03\x04",
    "IIRS,year,value",
    "IIRO VIRTANEN",
    "MMORPG design notes",
    "GIF89a explained",
    "GIF89a,\tyear\r\n",
    "FOVb,year,value",
  ])
    expect([start, await outcomeOf("offer.pdf", "", start)]).toEqual([
      start,
      { kind: "stopped" },
    ]);
});

test("[control:large-page-second-look] a file that nobody can read any more is refused, and the message does not wait for ever", async () => {
  let reads = 0;
  const film = new File([new Uint8Array(5_200_000)], "film.mp4");
  const slice = film.slice.bind(film);
  film.slice = (...range) => {
    reads += 1;
    const part = slice(...range);
    if (reads > 1)
      part.arrayBuffer = () => Promise.reject(new Error("the disk went away"));
    return part;
  };
  expect(
    await browserFileEffects.upload(
      office,
      { id: "a", name: "film.mp4", refusal: null, file: film },
      "a:0",
      never,
      { stop: AbortSignal.abort(), tell: () => undefined },
    ),
  ).toEqual({
    kind: "refused",
    reason: "This file changed after you chose it. Add it again",
    isFromDevice: true,
  });
  expect(reads).toBe(2);
});

test("[control:large-page-own-limit] a call about a file ends at its own limit and at the end of its person, also when the answer never comes", async () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://app.example" } },
  });
  globalThis.fetch = Object.assign(
    () => new Promise<Response>(() => undefined),
    { preconnect: savedFetch.preconnect },
  );
  const callFor = (signal: AbortSignal, timeoutMs: number) =>
    Promise.race([
      fetchInTime("/api/x", { method: "POST" }, signal, timeoutMs).then(
        () => "an answer",
        () => "ended",
      ),
      Bun.sleep(1_000).then(() => "still waits"),
    ]);
  expect(await callFor(never, 10)).toBe("ended");
  const person = new AbortController();
  const call = callFor(person.signal, 60_000);
  person.abort();
  expect(await call).toBe("ended");
});
