import { afterEach, expect, test } from "bun:test";
import { startUpload } from "../src/lib/api-client";
import type { ChatScope } from "../src/lib/chat-memory";
import { fetchInTime } from "../src/lib/file-calls";
import { browserFileEffects } from "../src/lib/file-upload";
import { browserLargeUploadEffects } from "../src/lib/large-upload-client";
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

test("[control:large-page-first-bytes] a file with the first bytes of a TIFF stays above 4 MB, whatever its name and its type say", async () => {
  const outcomeOf = (name: string, type: string, start: string) => {
    const bytes = Buffer.alloc(5_200_000);
    bytes.write(start, "latin1");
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
  for (const start of ["II*\0", "MM\0*", "II+\0", "MM\0+"])
    expect(await outcomeOf("offer.pdf", "application/pdf", start)).toEqual({
      kind: "refused",
      reason:
        "5.2 MB. This type of picture can have up to 4 MB, because Nech cannot remove the place where it was made",
    });
  expect(await outcomeOf("offer.pdf", "application/pdf", "%PDF")).toEqual({
    kind: "stopped",
  });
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
