import { afterEach, expect, spyOn, test } from "bun:test";
import {
  compressed,
  tiff,
} from "../../../packages/contracts/tests/fixtures/photo-location";
import {
  closeUpload,
  startUpload,
  uploadArtefactMultipart,
} from "../src/lib/api-client";
import type { ChatScope } from "../src/lib/chat-memory";
import { fetchInTime } from "../src/lib/file-calls";
import { browserFileEffects } from "../src/lib/file-upload";
import { browserLargeUploadEffects } from "../src/lib/large-upload-client";
import { checkPhoto } from "../src/lib/photo-check";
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
      if (init?.body instanceof FormData) bodies.push(init.body);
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
  const unknown = { kind: "unknown" } as const;
  for (const [ofTheApi, found] of [
    [
      () => Response.json({ storedArtefactId: null, isMember: true }),
      { kind: "none" },
    ],
    [
      () => Response.json({ storedArtefactId: "film" }),
      { kind: "there", artefactId: "film" },
    ],
    [() => Response.json({ storedArtefactId: null, isMember: false }), unknown],
    [() => Response.json({ storedArtefactId: null }), unknown],
    [lost, unknown],
  ] as const) {
    answerEachCall(ofTheApi);
    const relayed = relayApiResult(await closeUpload("token", "w1", named));
    answerEachCall(() => relayed.clone());
    expect(
      await browserFileEffects.lookForFile(office, "a:0"),
    ).toEqual<unknown>(found);
    expect(await browserLargeUploadEffects.close(film)).toEqual<unknown>(found);
    expect(bodies).toEqual([named, named]);
  }
  const ofTheLastRelease = () => Response.json({ storedArtefactId: null });
  for (const respond of [lost, ofTheLastRelease]) {
    answerEachCall(respond);
    expect(await browserFileEffects.lookForFile(office, "a:0")).toEqual(
      unknown,
    );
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

test("[control:large-page-first-bytes] check the original bytes of a photo before the first upload call regardless of name, size or preview", async () => {
  let calls = 0;
  answerEachCall(() => {
    calls++;
    return new Response(null, { status: 400 });
  });
  const send = (file: File, library: boolean) =>
    browserFileEffects.upload(
      office,
      {
        id: "a",
        file,
        name: file.name,
        refusal: null,
        ...(library ? { library: { title: "Order", description: "" } } : {}),
      },
      "a:0",
      never,
      { stop: never, tell: () => undefined },
    );
  for (const [name, type] of [
    ["offer.pdf", "application/pdf"],
    ["delivery.jpg", "image/jpeg"],
    ["scan.tif", "image/tiff"],
    ["IMG_1", ""],
  ] as const)
    for (const library of [false, true])
      for (const [bytes, reason] of [
        [
          tiff(true),
          "Nech found a location in this photo and can’t remove it. Save it as a JPEG and send that copy.",
        ],
        [
          compressed,
          "Nech couldn’t check this photo for location data. Save it as a JPEG and send that copy.",
        ],
      ] as const)
        for (const size of [bytes.length, 4_000_001]) {
          const data = new Uint8Array(size);
          data.set(bytes);
          const file = new File([data], name, { type });
          expect(await send(file, library)).toEqual({
            kind: "refused",
            reason,
            isFromDevice: true,
          });
          expect(calls).toBe(0);
        }
});

test("[control:photo-before-keep] original camera formats use the large upload path with no drawing, including under another name", async () => {
  for (const start of [
    tiff(false),
    Buffer.from("II\x1a\0\0\0HEAPCCDR", "latin1"),
    Buffer.from("\0\0\0\x18ftypcrx ", "latin1"),
    Buffer.from("FUJIFILMCCD-RAW\0"),
    Buffer.from("\0MRM"),
    Buffer.from("FOVb\0\0\x02\0", "latin1"),
    Buffer.from("\xff\x0a", "latin1"),
    Buffer.from("GIF89a\xe0\x01\x0e\x01\xf7\0\0", "latin1"),
    Buffer.from("GIF87a\x40\x0b\x40\x0b\xf7\0\0", "latin1"),
    Buffer.from("%PDF"),
    Buffer.from("GIF89a explained"),
    Buffer.from("IIRS,year,value"),
  ]) {
    const bytes = Buffer.alloc(4_000_001, " ");
    bytes.set(start);
    const file = new File([bytes], "offer.pdf", { type: "application/pdf" });
    expect(
      await browserFileEffects.upload(
        office,
        { id: "a", file, name: file.name, refusal: null },
        "a:0",
        never,
        { stop: AbortSignal.abort(), tell: () => undefined },
      ),
    ).toEqual({ kind: "stopped" });
  }
});

test("[control:photo-before-bytes] a renamed scan skips drawing and keeps the bytes and name in the chat request", async () => {
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { location: { origin: "https://app.example" } },
  });
  const draw = spyOn(URL, "createObjectURL");
  try {
    answerEachCall(() => new Response(null, { status: 429 }));
    const bytes = tiff(false);
    const file = new File([bytes], "order.heic", { type: "image/heic" });
    const first = checkPhoto(file);
    expect(checkPhoto(file)).toBe(first);
    expect(await first).toEqual({ kind: "chosen", original: true });
    await browserFileEffects.upload(
      office,
      { id: "a", name: file.name, refusal: null, file },
      "a:0",
      never,
      { stop: never, tell: () => undefined },
    );
    expect(draw).not.toHaveBeenCalled();
    const form = bodies[0];
    if (!(form instanceof FormData))
      throw new Error("Expected the upload form");
    const sent = form.get("file");
    if (!(sent instanceof File)) throw new Error("Expected the selected file");
    expect(sent.name).toBe(file.name);
    expect(new Uint8Array(await sent.arrayBuffer())).toEqual(bytes);
  } finally {
    draw.mockRestore();
  }
});

test("[control:photo-before-limit] the 25 MiB limit for an original also applies with a JPEG name and type", async () => {
  for (const size of [26_214_400, 26_214_401]) {
    const bytes = new Uint8Array(size);
    bytes.set(tiff(false));
    const file = new File([bytes], "order.jpg", { type: "image/jpeg" });
    expect(await checkPhoto(file)).toEqual(
      size === 26_214_400
        ? { kind: "chosen", original: true }
        : { kind: "refused", reason: "26.3 MB. The limit is 25 MB" },
    );
  }
});

test("[control:photo-before-disk] a lost local document needs a new selection, not a JPEG", async () => {
  const file = new File(["invoice"], "order.pdf", { type: "application/pdf" });
  file.slice = () => {
    throw new Error("the disk went away");
  };
  expect(await checkPhoto(file)).toEqual({
    kind: "refused",
    reason: "This file changed after you chose it. Add it again",
  });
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
