import { randomUUID } from "node:crypto";
import { connect } from "node:net";
import { describe, expect, test } from "bun:test";
import { createPgCredentialLookupStore } from "@nech/db";
import {
  createMemoryArtefactObjectStore,
  createProcessRuntime,
  createRlsProcessLayer,
} from "@nech/runtime";
import {
  fixture,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import {
  createFilePlaces,
  FILE_PLACE_LIMITS,
  filePlaces,
  readBodyInPlace,
  sendFile,
  type FileCaller,
  type FilePlace,
  type FilePlaces,
} from "../src/file-places";
import { createApiApp } from "../src/main";

const caller = (workspaceId: string, callerId: string): FileCaller => ({
  workspaceId,
  callerId,
});
const LARGE_FILE = new Uint8Array(3_000_000).map((_, at) => at % 251);

async function take(places: FilePlaces, who: FileCaller): Promise<FilePlace> {
  const place = await places.take(who);
  if (place === null) throw new Error("expected a place");
  return place;
}

async function isFree(places: FilePlaces, who: FileCaller): Promise<boolean> {
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), 40);
  const place = await places.take(who, giveUp.signal);
  clearTimeout(timer);
  place?.release();
  return place !== null;
}

describe("[control:file-places] The places for files in memory", () => {
  test("sixty calls hold five places, two for one workspace and one for one caller", async () => {
    const places = createFilePlaces({
      ...FILE_PLACE_LIMITS,
      waitingOfOneCaller: 60,
    });
    const held: FileCaller[] = [];
    let most = 0;
    await Promise.all(
      Array.from({ length: 60 }, async (_, index) => {
        const who = caller(`w${index % 4}`, `c${index % 12}`);
        const place = await take(places, who);
        held.push(who);
        most = Math.max(most, held.length);
        const count = (key: keyof FileCaller) =>
          held.filter((other) => other[key] === who[key]).length;
        expect(count("workspaceId")).toBeLessThanOrEqual(2);
        expect(count("callerId")).toBe(1);
        await Bun.sleep(1);
        held.splice(held.indexOf(who), 1);
        place.release();
      }),
    );
    expect(most).toBe(5);
  });

  test("a call that waits too long, breaks off, or stands behind twenty others gets no place", async () => {
    const places = createFilePlaces({
      ...FILE_PLACE_LIMITS,
      waitingOfOneCaller: 1,
      longestWaitMs: 30,
    });
    const alice = caller("w", "alice");
    const place = await take(places, alice);
    const late = places.take(alice);
    expect(await places.take(alice)).toBeNull();
    expect(await late).toBeNull();

    const breakOff = new AbortController();
    const waiting = places.take(alice, breakOff.signal);
    breakOff.abort();
    expect(await waiting).toBeNull();
    expect(await places.take(alice, breakOff.signal)).toBeNull();

    place.release();
    place.release();
    expect(await isFree(places, alice)).toBe(true);
  });

  test("a place ends after its longest time, and the next caller gets it", async () => {
    const places = createFilePlaces({
      ...FILE_PLACE_LIMITS,
      longestHoldMs: 30,
    });
    const first = await take(places, caller("w", "alice"));
    const next = take(places, caller("w", "alice"));
    expect(first.ended.aborted).toBe(false);
    (await next).release();
    expect(first.ended.aborted).toBe(true);
  });
});

describe("[control:file-places-answer] The answer with a file", () => {
  const alice = caller("w", "alice");

  test("a reader gets each byte, and the place is free after the last one", async () => {
    for (const bytes of [LARGE_FILE, LARGE_FILE.slice(0, 1_000)]) {
      const places = createFilePlaces();
      const body = sendFile(bytes, await take(places, alice));
      expect(await new Response(body).bytes()).toEqual(bytes);
      expect(await isFree(places, alice)).toBe(true);
    }
  });

  test("a reader who breaks off gives the place back", async () => {
    const places = createFilePlaces();
    const body = sendFile(LARGE_FILE, await take(places, alice));
    const reader = new Response(body).body?.getReader();
    await reader?.read();
    expect(await isFree(places, alice)).toBe(false);
    await reader?.cancel();
    expect(await isFree(places, alice)).toBe(true);
  });

  test("a reader who reads nothing loses the connection and the place", async () => {
    const places = createFilePlaces({
      ...FILE_PLACE_LIMITS,
      longestHoldMs: 400,
    });
    const file = new Uint8Array(25_000_000);
    using server = Bun.serve({
      port: 0,
      fetch: async () =>
        new Response(sendFile(file, await take(places, alice))),
    });
    const socket = connect(server.port ?? 0, "127.0.0.1");
    socket.pause();
    socket.write("GET / HTTP/1.1\r\nHost: nech\r\n\r\n");
    await Bun.sleep(150);
    expect(await isFree(places, alice)).toBe(false);
    await Bun.sleep(400);
    expect(await isFree(places, alice)).toBe(true);
    socket.destroy();
  });
});

describe("[control:file-places-body] The body of a request", () => {
  const alice = caller("w", "alice");
  const read = (places: FilePlaces, request: Request, bytesWithoutPlace = 0) =>
    readBodyInPlace(request, {
      maxBytes: 1_000,
      bytesWithoutPlace,
      takePlace: () => places.take(alice),
    });
  const post = (
    body: BodyInit | null,
    headers: Record<string, string> = {},
  ): Request => new Request("http://api/", { method: "POST", body, headers });

  test("the head of a request that is too large refuses it before a place and before a byte", async () => {
    let calls = 0;
    const refused = await readBodyInPlace(
      post("x".repeat(20), { "content-length": "1001" }),
      {
        maxBytes: 1_000,
        bytesWithoutPlace: 0,
        takePlace: () => {
          calls += 1;
          return Promise.resolve(null);
        },
      },
    );
    expect(refused).toEqual({ kind: "too_large" });
    expect(calls).toBe(0);
  });

  test("a body with no length, a broken body and a slow body give the place back", async () => {
    const places = createFilePlaces({
      ...FILE_PLACE_LIMITS,
      longestHoldMs: 60,
    });
    const parts = (send: (c: ReadableStreamDefaultController) => void) =>
      post(new ReadableStream({ start: send }));
    const endless = parts((c) => c.enqueue(new Uint8Array(1_001)));
    expect(await read(places, endless)).toEqual({ kind: "too_large" });
    const broken = parts((c) => c.error(new Error("the line broke")));
    expect(await read(places, broken)).toEqual({ kind: "broken" });
    expect(await isFree(places, alice)).toBe(true);
    const slow = parts((c) => c.enqueue(new Uint8Array(10)));
    expect(await read(places, slow)).toEqual({ kind: "broken" });
    expect(await isFree(places, alice)).toBe(true);
  });

  test("a small text needs no place, and a larger one takes it in the middle", async () => {
    const places = createFilePlaces();
    const busy = await take(places, alice);
    const small = await read(places, post("chair"), 100);
    expect(small).toMatchObject({ kind: "read", place: null });
    busy.release();
    const large = await read(places, post("x".repeat(500)), 100);
    if (large.kind !== "read") throw new Error("expected a body");
    expect(large.bytes).toHaveLength(500);
    expect(await isFree(places, alice)).toBe(false);
    large.place?.release();
    expect(await isFree(places, alice)).toBe(true);
  });
});

function apiWithStore(f: Fixture) {
  const memory = createMemoryArtefactObjectStore();
  let isBroken = false;
  const store = {
    ...memory,
    getObject: ((...args) =>
      isBroken
        ? Promise.resolve({
            ok: false,
            error: { _tag: "StorageUnavailable", reason: "no answer" },
          })
        : memory.getObject(...args)) satisfies typeof memory.getObject,
  };
  const runtime = createProcessRuntime(
    createRlsProcessLayer(f.db, { artefactObjectStore: store }),
  );
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(f.db),
    jwtVerifier: createTestHumanJwtVerifier(),
  });
  const headers = {
    authorization: `Bearer ${signHumanTestJwt(f.user)}`,
    "x-nech-workspace-id": f.ws,
  };
  return {
    app,
    runtime,
    breakStore: () => {
      isBroken = true;
    },
    get: (path: string, signal?: AbortSignal) =>
      app.request(path, { headers, ...(signal ? { signal } : {}) }),
    post: (path: string, body: BodyInit, more: Record<string, string> = {}) =>
      app.request(path, {
        method: "POST",
        headers: { ...headers, ...more },
        body,
      }),
  };
}

test("[control:file-places-doors] each door for a file gives its place back, also when it refuses", () =>
  fixture(async (f) => {
    const api = apiWithStore(f);
    const owner = caller(f.ws, f.owner);
    const answers = async (response: Response, status: number) => {
      const bytes = await response.bytes();
      expect(response.status).toBe(status);
      expect(await isFree(filePlaces, owner)).toBe(true);
      return bytes;
    };
    try {
      const text = "chair;240\n".repeat(200_000);
      const form = new FormData();
      form.append("file", new Blob([text], { type: "text/plain" }), "a.txt");
      form.append("conversationId", f.conv);
      form.append("idempotencyKey", randomUUID());
      form.append("title", "Prices");
      const uploaded = await api.post("/v1/artefacts/upload", form);
      const saved = JSON.parse(
        new TextDecoder().decode(await answers(uploaded, 201)),
      );
      await answers(
        await api.post("/v1/artefacts/upload", new FormData()),
        400,
      );
      await f.admin`update public.artefact_versions set scan_status = 'clean', scanned_at = now() where id = ${saved.version.id}`;

      const download = `/v1/artefacts/${saved.artefact.id}/download`;
      const oversight = `/v1/oversight/artefacts/${saved.artefact.id}/download`;
      const detail = `/v1/artefacts/detail?artefactId=${saved.artefact.id}&includeContent=true`;
      const sent = await answers(await api.get(download), 200);
      expect(new TextDecoder().decode(sent)).toBe(text);
      await answers(await api.get(detail), 200);
      await answers(await api.get(oversight), 200);
      await answers(
        await api.get(`/v1/artefacts/${randomUUID()}/download`),
        404,
      );

      const breakOff = new AbortController();
      breakOff.abort();
      await answers(await api.get(download, breakOff.signal), 503);

      const json = (content: string) =>
        JSON.stringify({
          conversationId: f.conv,
          title: "Prices",
          filename: "prices.txt",
          encoding: "utf8",
          content,
          idempotencyKey: randomUUID(),
        });
      const type = { "content-type": "application/json" };
      await answers(
        await api.post("/v1/artefacts", json("a".repeat(600_000)), type),
        201,
      );
      await answers(
        await api.post("/v1/artefacts", "x".repeat(600_000), type),
        400,
      );
      await answers(
        await api.post("/v1/artefacts", "x".repeat(4_200_000), type),
        413,
      );

      api.breakStore();
      await answers(await api.get(download), 503);
      await answers(await api.get(detail), 200);
    } finally {
      await api.runtime.dispose();
    }
  }));

test(
  "[control:file-places-words] a caller with no free place reads when to try again",
  () =>
    fixture(async (f) => {
      const api = apiWithStore(f);
      const places = await Promise.all(
        ["one", "two"].map((name) => take(filePlaces, caller(f.ws, name))),
      );
      try {
        const refused = await api.get(`/v1/artefacts/${randomUUID()}/download`);
        expect(refused.status).toBe(503);
        expect(refused.headers.get("retry-after")).toBe("5");
        expect(await refused.json()).toEqual({
          error: {
            code: "STORAGE_UNAVAILABLE",
            message:
              "The API works on a fixed number of files at the same time. Try again in some seconds.",
          },
        });
      } finally {
        for (const place of places) place.release();
        await api.runtime.dispose();
      }
    }),
  30_000,
);
