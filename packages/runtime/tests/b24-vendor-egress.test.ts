import { expect, test, spyOn } from "bun:test";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { generateText, createGateway } from "ai";
import { Redis } from "@upstash/redis";
import { Effect } from "effect";
import { initSentry } from "../../observability/src/sentry";
import {
  createEgressFetch,
  type PinnedHttpRequest,
  type sendPinned,
} from "../src/egress";

const origin = "https://ai-gateway.vercel.sh";
function fixture(cap = 65536, status = 200, send?: typeof sendPinned) {
  const sends: { path: string; request: PinnedHttpRequest; ip: string }[] = [];
  const lookups: string[] = [];
  const bridge = createEgressFetch(
    [
      {
        origin,
        methods: ["POST", "PUT"],
        maxRequestBytes: cap,
        maxResponseBytes: 1024,
        socketTimeoutMs: 100,
        totalTimeoutMs: 500,
      },
    ],
    {
      lookup: async (host) => {
        lookups.push(host);
        return [{ address: "8.8.8.8", family: 4 }];
      },
      send:
        send ??
        ((pinned, request) => {
          sends.push({
            path: pinned.destination.pathname,
            request,
            ip: pinned.pinnedIp,
          });
          return Effect.succeed({
            status,
            headers: { "content-type": "application/json" },
            body: Buffer.from(
              JSON.stringify(
                pinned.destination.pathname.endsWith("/language-model")
                  ? {
                      content: [{ type: "text", text: "hello" }],
                      finishReason: { unified: "stop" },
                      usage: {
                        inputTokens: { total: 1 },
                        outputTokens: { total: 1 },
                      },
                      warnings: [],
                    }
                  : { result: "PONG" },
              ),
            ),
          });
        }),
    },
  );
  return { bridge, sends, lookups };
}

test("[control:b24-vendor-egress] pins one address and applies request overrides", async () => {
  const { bridge, sends, lookups } = fixture();
  const input = () =>
    new Request(origin + "/model", {
      method: "POST",
      headers: { foo: "one" },
      body: "original",
    });
  await bridge(input());
  await bridge(input(), {
    method: "PUT",
    headers: { foo: "two" },
    body: "replacement",
  });
  expect(lookups).toEqual(["ai-gateway.vercel.sh", "ai-gateway.vercel.sh"]);
  expect(
    sends.map(({ ip, path, request }) => [
      ip,
      path,
      request.method,
      request.headers?.foo,
      request.body?.toString(),
    ]),
  ).toEqual([
    ["8.8.8.8", "/model", "POST", "one", "original"],
    ["8.8.8.8", "/model", "PUT", "two", "replacement"],
  ]);
});

test("rejects both body sources, unknown origins and both abort signals before DNS", async () => {
  const { bridge, sends, lookups } = fixture(2);
  const request = (signal?: AbortSignal) =>
    new Request(origin, {
      method: "POST",
      body: "123",
      signal: signal ?? null,
    });
  bridge.preconnect(origin);
  await expect(bridge(request())).rejects.toThrow("BodyRefused");
  await expect(
    bridge(origin, { method: "POST", body: new Blob(["123"]).stream() }),
  ).rejects.toThrow("BodyRefused");
  await expect(bridge("https://elsewhere.test")).rejects.toThrow(
    "OriginRefused",
  );
  const signal = AbortSignal.abort(new Error("stop"));
  await expect(
    bridge(request(signal), { signal: new AbortController().signal }),
  ).rejects.toThrow("stop");
  await expect(bridge(request(), { signal })).rejects.toThrow("stop");
  expect([lookups, sends]).toEqual([[], []]);
  const redirect = fixture(2, 302);
  await expect(redirect.bridge(origin, { method: "POST" })).rejects.toThrow(
    "RedirectRefused",
  );
  expect(redirect.sends.length).toBe(1);
});

test("AI Gateway, Sentry and Redis use the injected sender", async () => {
  const { bridge, sends } = fixture();
  const globalFetch = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      () => {
        throw new Error("unexpected global fetch");
      },
      { preconnect: () => undefined },
    ),
  );
  const unexpectedSocket = (): never => {
    throw new Error("unexpected socket");
  };
  const plain = spyOn(http, "request").mockImplementation(unexpectedSocket);
  const secure = spyOn(https, "request").mockImplementation(unexpectedSocket);
  const socket = spyOn(net.Socket.prototype, "connect").mockImplementation(
    unexpectedSocket,
  );
  const previousSpotlight = process.env.SENTRY_SPOTLIGHT;
  process.env.SENTRY_SPOTLIGHT = "1";
  try {
    for (const baseURL of [undefined, origin + "/v4/ai"]) {
      const gateway = createGateway({
        apiKey: "test",
        fetch: bridge,
        ...(baseURL ? { baseURL } : {}),
      });
      const answer = await generateText({
        model: gateway("openai/test"),
        prompt: "hello",
        maxRetries: 0,
      });
      expect(answer.text).toBe("hello");
    }
    const sentry = initSentry({
      dsn: "https://sample@ai-gateway.vercel.sh/1",
      release: "test",
      environment: "test",
      scrub: (value) => value,
      transport: async (req) =>
        bridge(req.url, {
          method: req.method,
          headers: req.headers,
          body:
            typeof req.body === "string" ? req.body : new Uint8Array(req.body),
        }),
    });
    sentry?.captureMessage("hello");
    expect(await sentry?.close(2000)).toBe(true);
    const redis = new Redis({
      request: async (req) => {
        const response = await bridge(origin + "/redis", {
          method: "POST",
          body: JSON.stringify(req.body),
        });
        return response.json();
      },
    });
    expect(await redis.ping()).toBe("PONG");
    expect(sends.map(({ path, request }) => [path, request.method])).toEqual([
      ["/v4/ai/language-model", "POST"],
      ["/v4/ai/language-model", "POST"],
      ["/api/1/envelope/", "POST"],
      ["/redis", "POST"],
    ]);
    expect(plain).toHaveBeenCalledTimes(0);
    expect(secure).toHaveBeenCalledTimes(0);
    expect(socket).toHaveBeenCalledTimes(0);
    expect(globalFetch).toHaveBeenCalledTimes(0);
  } finally {
    if (previousSpotlight === undefined) delete process.env.SENTRY_SPOTLIGHT;
    else process.env.SENTRY_SPOTLIGHT = previousSpotlight;
    socket.mockRestore();
    secure.mockRestore();
    plain.mockRestore();
    globalFetch.mockRestore();
  }
});

test("refuses declared oversize before pulling and interrupts an active send", async () => {
  const started = Promise.withResolvers<void>();
  const interrupted = Promise.withResolvers<void>();
  const { bridge, lookups } = fixture(2, 200, () =>
    Effect.callback(() => {
      started.resolve();
      return Effect.sync(() => interrupted.resolve());
    }),
  );
  let reads = 0;
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        reads++;
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  await expect(
    bridge(origin, {
      method: "POST",
      body,
      headers: { "content-length": "3" },
    }),
  ).rejects.toThrow("BodyRefused");
  expect([reads, lookups.length]).toEqual([0, 0]);
  const controller = new AbortController();
  const pending = bridge(origin, { method: "POST", signal: controller.signal });
  await started.promise;
  controller.abort(new Error("cancel active send"));
  await expect(pending).rejects.toThrow("cancel active send");
  await interrupted.promise;
  expect(lookups).toEqual(["ai-gateway.vercel.sh"]);
});
