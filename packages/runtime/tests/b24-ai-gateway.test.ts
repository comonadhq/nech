import { expect, spyOn, test } from "bun:test";
import {
  AiModel,
  AiPolicy,
  InternalAiLive,
  InternalAiPort,
} from "@nech/application";
import { parseMessageId } from "@nech/auth";
import { Effect, Layer } from "effect";
import * as egress from "../src/egress";
import { createVercelGatewayAiModel } from "../src/ai-gateway";
test("[control:b24-ai-gateway] opens after five failures and releases an interrupted probe", async () => {
  let now = 0;
  let calls = 0;
  const started = Promise.withResolvers<void>();
  const gateway = createVercelGatewayAiModel({
    apiKey: "test",
    model: "vendor/model",
    now: () => now,
    fetch: Object.assign(
      async (_url: RequestInfo | URL, init?: RequestInit) => {
        calls++;
        if (calls === 6) {
          started.resolve();
          await new Promise<void>((resolve) =>
            init?.signal?.addEventListener("abort", () => resolve(), {
              once: true,
            }),
          );
        }
        return Response.json({}, { status: 503 });
      },
      { preconnect: () => {} },
    ),
  });
  const run = () =>
    gateway.generate({
      promptId: "memory.extract_candidates",
      promptVersion: 1,
      system: "test",
      prompt: "test",
      outputJsonSchema: { type: "object" },
      input: {},
    });
  const reason = () =>
    Effect.runPromise(run().pipe(Effect.flip)).then((error) => error.reason);
  for (let i = 0; i < 5; i++) expect(await reason()).toBe("gateway_failure");
  expect(await reason()).toBe("circuit_open");
  now = 30000;
  const controller = new AbortController();
  const probe = Effect.runPromiseExit(run(), { signal: controller.signal });
  await started.promise;
  expect(await reason()).toBe("circuit_open");
  controller.abort();
  await probe;
  expect(await reason()).toBe("circuit_open");
  now = 60000;
  expect(await reason()).toBe("gateway_failure");
  expect(calls).toBe(7);
});

test("posts structured output to the configured gateway and records token usage", async () => {
  const requests: Request[] = [];
  const model = createVercelGatewayAiModel({
    apiKey: "test",
    baseURL: "https://gateway.test/custom",
    model: "openai/test",
    fetch: Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        requests.push(new Request(input, init));
        return Response.json({
          content: [{ type: "text", text: '{"ok":true}' }],
          finishReason: { unified: "stop" },
          usage: { inputTokens: { total: 2 }, outputTokens: { total: 3 } },
          warnings: [],
        });
      },
      { preconnect: () => {} },
    ),
  });
  const result = await Effect.runPromise(
    model.generate({
      promptId: "memory.extract_candidates",
      promptVersion: 1,
      prompt: "request",
      system: "system",
      input: {},
      outputJsonSchema: {
        type: "object",
        properties: { ok: { type: "boolean" } },
        required: ["ok"],
      },
    }),
  );
  expect(result).toEqual({
    output: { ok: true },
    inputTokens: 2,
    outputTokens: 3,
  });
  expect(requests.map((r) => [r.method, r.url])).toEqual([
    ["POST", "https://gateway.test/custom/language-model"],
  ]);
});

test("AI Gateway egress rule aligns socketTimeoutMs and totalTimeoutMs with timeoutMs", () => {
  const spy = spyOn(egress, "createEgressFetch");
  try {
    createVercelGatewayAiModel({
      apiKey: "test",
      model: "openai/test",
      timeoutMs: 45_000,
    });
    const rule = spy.mock.calls[0]?.[0]?.[0];
    expect(rule?.socketTimeoutMs).toBe(45_000);
    expect(rule?.totalTimeoutMs).toBe(45_000);
  } finally {
    spy.mockRestore();
  }
});

test("caller disconnects while closed do not trip the circuit breaker", async () => {
  let calls = 0;
  const model = createVercelGatewayAiModel({
    apiKey: "test",
    model: "openai/test",
    fetch: Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        calls++;
        if (calls <= 5) {
          await new Promise<void>((resolve) =>
            init?.signal?.addEventListener("abort", () => resolve(), {
              once: true,
            }),
          );
          throw init?.signal?.reason ?? new Error("aborted");
        }
        return Response.json({
          content: [{ type: "text", text: '{"ok":true}' }],
          finishReason: { unified: "stop" },
          usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
          warnings: [],
        });
      },
      { preconnect: () => {} },
    ),
  });
  const req = {
    promptId: "memory.extract_candidates" as const,
    promptVersion: 1,
    system: "s",
    prompt: "p",
    input: {},
    outputJsonSchema: {
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
    },
  };
  for (let i = 0; i < 5; i++) {
    const controller = new AbortController();
    const pending = Effect.runPromiseExit(model.generate(req), {
      signal: controller.signal,
    });
    await Bun.sleep(5);
    controller.abort();
    await pending;
  }
  const result = await Effect.runPromise(model.generate(req));
  expect(result).toEqual({
    output: { ok: true },
    inputTokens: 1,
    outputTokens: 1,
  });
  expect(calls).toBe(6);
});

test("HTTP 200 empty or unparseable model output preserves token usage and does not open the breaker", async () => {
  let calls = 0;
  const model = createVercelGatewayAiModel({
    apiKey: "test",
    model: "openai/test",
    fetch: Object.assign(
      async () => {
        calls++;
        const text = calls % 2 === 1 ? "" : "{bad json";
        return Response.json({
          content: text ? [{ type: "text", text }] : [],
          finishReason: { unified: "stop" },
          usage: { inputTokens: { total: 11 }, outputTokens: { total: 7 } },
          warnings: [],
        });
      },
      { preconnect: () => {} },
    ),
  });
  const req = {
    promptId: "memory.extract_candidates" as const,
    promptVersion: 1,
    system: "s",
    prompt: "p",
    input: {},
    outputJsonSchema: {
      type: "object",
      properties: { ok: { type: "boolean" } },
      required: ["ok"],
    },
  };
  for (let i = 0; i < 6; i++) {
    const response = await Effect.runPromise(model.generate(req));
    expect(response).toEqual({
      output: null,
      inputTokens: 11,
      outputTokens: 7,
    });
  }
  expect(calls).toBe(6);
});

test("repeated application timeouts trip the closed gateway circuit breaker", async () => {
  let calls = 0;
  let now = 1000;
  const gateway = createVercelGatewayAiModel({
    apiKey: "test",
    model: "openai/test",
    now: () => now,
    fetch: Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        calls++;
        await new Promise<void>((resolve) =>
          init?.signal?.addEventListener("abort", () => resolve(), {
            once: true,
          }),
        );
        throw init?.signal?.reason ?? new Error("aborted");
      },
      { preconnect: () => {} },
    ),
  });
  const layer = InternalAiLive.pipe(
    Layer.provide(Layer.succeed(AiModel, gateway)),
    Layer.provide(
      Layer.succeed(AiPolicy, { timeoutMs: 20, maxCandidates: 10 }),
    ),
  );
  const msgId = parseMessageId("22222222-2222-4222-8222-222222222222");
  if (!msgId.ok) throw new Error("invalid fixture ids");
  const extract = () =>
    Effect.runPromise(
      Effect.gen(function* () {
        const ai = yield* InternalAiPort;
        return yield* ai.extractMemoryCandidates({
          scope: "conversation",
          messages: [
            {
              id: msgId.value,
              authorKind: "human",
              postedAt: "2026-12-17T00:00:00.000Z",
              text: "We decided to use Frankfurt.",
            },
          ],
        });
      }).pipe(Effect.provide(layer)),
    );
  for (let i = 0; i < 5; i++) {
    const outcome = await extract();
    expect(outcome._tag).toBe("FellBack");
    if (outcome._tag === "FellBack") {
      expect(outcome.errorCode).toBe("timeout");
    }
  }
  const sixth = await extract();
  expect(sixth._tag).toBe("FellBack");
  if (sixth._tag === "FellBack") {
    expect(sixth.errorCode).toBe("provider_error");
  }
  expect(calls).toBe(5);
  now += 1000;
});
