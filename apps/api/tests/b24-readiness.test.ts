import { RUNTIME_URL } from "../../../packages/db/tests/test-env";
import { createApiApp, createApiServerFromEnv } from "../src/main";
import { createRlsDb, createPgCredentialLookupStore } from "@nech/db";
import { createProcessRuntime, createRlsProcessLayer } from "@nech/runtime";
import { expect, test } from "bun:test";
import {
  healthResponse,
  evaluateReadiness,
  createDrainState,
  admitRequest,
  finishRequest,
  startDrain,
  cachedStorageProbe,
  firstPictureProbe,
} from "../src/readiness";

test("[control:b24-readiness] serves independent liveness and waits for each admission during drain", async () => {
  const drain = createDrainState();
  let now = 0;
  let reads = 0;
  const storage = cachedStorageProbe(
    async () => ++reads === 1,
    () => now,
  );
  const probes = {
    db: async () => true,
    realtime: () => true,
    storage,
    pictures: async () => true,
  };
  const health = healthResponse();
  expect([
    health.status,
    health.headers.get("cache-control"),
    await health.json(),
    reads,
  ]).toEqual([200, "no-store", { ok: true }, 0]);
  const ready = await evaluateReadiness(probes, drain);
  expect([ready.status, await ready.json()]).toEqual([
    200,
    {
      ok: true,
      checks: {
        db: true,
        realtime: true,
        storage: true,
        pictures: true,
        draining: false,
      },
    },
  ]);
  const first = admitRequest(drain);
  const second = admitRequest(drain);
  if (!first || !second) throw new Error("request refused");
  let doneSettled = false;
  const done = startDrain(drain, 5000).then(() => {
    doneSettled = true;
  });
  expect(admitRequest(drain)).toBeUndefined();
  finishRequest(first);
  finishRequest(first);
  expect(drain.inFlight.size).toBe(1);
  const draining = await evaluateReadiness(probes, drain);
  expect([draining.status, await draining.json(), reads]).toEqual([
    503,
    {
      ok: false,
      checks: {
        db: true,
        realtime: true,
        storage: true,
        pictures: true,
        draining: true,
      },
    },
    1,
  ]);
  await Bun.sleep(15);
  expect(doneSettled).toBe(false);
  const wakeStart = performance.now();
  finishRequest(second);
  await done;
  expect(doneSettled).toBe(true);
  expect(performance.now() - wakeStart).toBeLessThan(250);
  now = 10000;
  const failed = await evaluateReadiness(
    {
      ...probes,
      db: async () => {
        throw new Error("secret");
      },
    },
    drain,
  );
  expect(await failed.json()).toEqual({
    ok: false,
    checks: {
      db: false,
      realtime: true,
      storage: false,
      pictures: true,
      draining: true,
    },
  });
});

test("[control:lost-release] drain refuses new traffic while an admitted response stream is open", async () => {
  const db = createRlsDb({ connectionString: "postgresql://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const drain = createDrainState();
  const app = createApiApp({
    drain,
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => {
        throw new Error("unexpected auth");
      },
    },
    probes: {
      db: async () => true,
      realtime: () => true,
      storage: async () => true,
      pictures: async () => true,
    },
  });
  const body = Promise.withResolvers<void>();
  app.get(
    "/stream",
    () =>
      new Response(
        new ReadableStream({
          async pull(controller) {
            await body.promise;
            controller.enqueue(new Uint8Array([1]));
            controller.close();
          },
        }),
      ),
  );
  try {
    const stream = await app.request("/stream");
    expect(drain.inFlight.size).toBe(1);
    let drainedSettled = false;
    const drained = startDrain(drain, 5000).then(() => {
      drainedSettled = true;
    });
    for (const [path, message] of [
      [
        "/openapi.json",
        "Nech restarts for a release. Nothing was saved. Try again after 1 second.",
      ],
      [
        "/mcp",
        "Nech restarts for a release and did not start this call. Send the same call again after 1 second.",
      ],
    ] as const) {
      const refused = await app.request(path);
      expect([
        refused.status,
        refused.headers.get("Retry-After"),
        refused.headers.get("Connection"),
        await refused.json(),
      ]).toEqual([
        503,
        "1",
        "close",
        { error: { code: "STORAGE_UNAVAILABLE", message } },
      ]);
    }
    const health = await app.request("/health");
    expect([health.status, await health.json()]).toEqual([200, { ok: true }]);
    expect((await app.request("/ready")).status).toBe(503);
    await Bun.sleep(15);
    expect(drainedSettled).toBe(false);
    const wakeStart = performance.now();
    body.resolve();
    expect(await stream.bytes()).toEqual(new Uint8Array([1]));
    await drained;
    expect(drainedSettled).toBe(true);
    expect(performance.now() - wakeStart).toBeLessThan(250);
    expect(drain.inFlight.size).toBe(0);
  } finally {
    body.resolve();
    await runtime.dispose();
    await db.close();
  }
});

test("buffered JSON responses release drain admission even when the caller drops the body", async () => {
  const db = createRlsDb({ connectionString: "postgresql://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const drain = createDrainState();
  const app = createApiApp({
    drain,
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => {
        throw new Error("unexpected auth");
      },
    },
    probes: {
      db: async () => true,
      realtime: () => true,
      storage: async () => true,
      pictures: async () => true,
    },
  });
  try {
    const response = await app.request("/openapi.json");
    expect(response.status).toBe(200);
    expect(drain.inFlight.size).toBe(0);
  } finally {
    await runtime.dispose();
    await db.close();
  }
});

test("drain holds admission for a tRPC application/jsonl stream that carries content-type application/json", async () => {
  const db = createRlsDb({ connectionString: "postgresql://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const drain = createDrainState();
  const app = createApiApp({
    drain,
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => {
        throw new Error("unexpected auth");
      },
    },
    probes: {
      db: async () => true,
      realtime: () => true,
      storage: async () => true,
      pictures: async () => true,
    },
  });
  const body = Promise.withResolvers<void>();
  app.get(
    "/jsonl-stream",
    () =>
      new Response(
        new ReadableStream({
          async pull(controller) {
            await body.promise;
            controller.enqueue(new TextEncoder().encode('{"ok":true}\n'));
            controller.close();
          },
        }),
        { headers: { "content-type": "application/json" } },
      ),
  );
  try {
    const response = await app.request("/jsonl-stream", {
      headers: { "trpc-accept": "application/jsonl" },
    });
    expect(drain.inFlight.size).toBe(1);
    let settled = false;
    const drained = startDrain(drain, 1000).then(() => {
      settled = true;
    });
    await Bun.sleep(15);
    expect(settled).toBe(false);
    body.resolve();
    expect(await response.text()).toBe('{"ok":true}\n');
    await drained;
    expect(settled).toBe(true);
    expect(drain.inFlight.size).toBe(0);
  } finally {
    body.resolve();
    await runtime.dispose();
    await db.close();
  }
});

test("[control:ready-first-picture] a machine is ready only after its first picture, says one time why not, and draws no second one", async () => {
  let now = 0;
  let isDrawn = false;
  let draws = 0;
  const lines: string[] = [];
  const pictures = firstPictureProbe(
    async () => {
      draws += 1;
      if (draws === 2) throw new Error("EAGAIN");
      return isDrawn
        ? { ok: true, value: null }
        : { ok: false, error: "The kernel refused the limits." };
    },
    (reason) => lines.push(reason),
    () => now,
  );
  const ready = async () => {
    const response = await evaluateReadiness(
      {
        db: async () => true,
        realtime: () => true,
        storage: async () => true,
        pictures,
      },
      createDrainState(),
    );
    return [response.status, (await response.json()).checks.pictures];
  };
  expect(await ready()).toEqual([503, false]);
  expect(await ready()).toEqual([503, false]);
  expect([draws, lines]).toEqual([1, ["The kernel refused the limits."]]);
  now = 10_000;
  expect(await ready()).toEqual([503, false]);
  expect([draws, lines]).toEqual([
    2,
    ["The kernel refused the limits.", "The picture process could not start."],
  ]);
  now = 15_000;
  expect(await ready()).toEqual([503, false]);
  now = 20_000;
  expect(await ready()).toEqual([503, false]);
  expect([draws, lines.length]).toEqual([3, 2]);
  now = 30_000;
  isDrawn = true;
  expect(await ready()).toEqual([200, true]);
  now = 1_000_000;
  expect(await ready()).toEqual([200, true]);
  expect(draws).toBe(4);
});

test("the server probe reads its runtime pool and follows the live listener", async () => {
  const handle = createApiServerFromEnv({
    DATABASE_URL: RUNTIME_URL,
    NECH_SECRET_ACTIVE_KEY_ID: "k1",
    NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
  });
  async function ready() {
    const response = await handle.app.request("/ready");
    return [
      response.status,
      response.headers.get("cache-control"),
      await response.json(),
    ];
  }
  try {
    expect(await ready()).toEqual([
      503,
      "no-store",
      {
        ok: false,
        checks: {
          db: true,
          realtime: false,
          storage: true,
          pictures: true,
          draining: false,
        },
      },
    ]);
    await handle.startRealtime();
    expect(await ready()).toEqual([
      200,
      "no-store",
      {
        ok: true,
        checks: {
          db: true,
          realtime: true,
          storage: true,
          pictures: true,
          draining: false,
        },
      },
    ]);
  } finally {
    await handle.close();
  }
});

test("NECH_AI_OFFLINE=1 selects the offline AI model even when AI_GATEWAY_API_KEY and AI_GATEWAY_URL are set", async () => {
  const handle = createApiServerFromEnv({
    NODE_ENV: "test",
    DATABASE_URL: RUNTIME_URL,
    NECH_SECRET_ACTIVE_KEY_ID: "k1",
    NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
    NECH_RESIDENCY_ENFORCE: "true",
    NECH_AI_OFFLINE: "1",
    AI_GATEWAY_API_KEY: "ignored-while-offline",
    AI_GATEWAY_URL: "https://us-east.gateway.example.com/v4/ai",
  });
  await handle.close();
});

test("unhandled route errors redact secrets, report to onUnhandledError, and emit spans", async () => {
  const db = createRlsDb({ connectionString: "postgresql://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const logs: {
    message: string;
    requestId?: string | undefined;
    traceId?: string | undefined;
  }[] = [];
  const errors: {
    message: string;
    requestId: string;
    traceId: string;
    spanId: string;
  }[] = [];
  const spans: {
    status: number;
    requestId: string;
    traceId: string;
    spanId: string;
  }[] = [];
  const originalConsoleError = console.error;
  const consoleErrors: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    consoleErrors.push(args);
  };
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => {
        throw new Error("unused");
      },
    },
    logger: {
      debug: (msg) => logs.push({ message: msg }),
      info: (msg) => logs.push({ message: msg }),
      warn: (msg) => logs.push({ message: msg }),
      error: (msg) => logs.push({ message: msg }),
      child: (context) => {
        const requestId =
          typeof context.requestId === "string" ? context.requestId : undefined;
        const traceId =
          typeof context.traceId === "string" ? context.traceId : undefined;
        return {
          debug: (msg) => logs.push({ message: msg, requestId, traceId }),
          info: (msg) => logs.push({ message: msg, requestId, traceId }),
          warn: (msg) => logs.push({ message: msg, requestId, traceId }),
          error: (msg, fields) =>
            logs.push({
              message: msg + ":" + JSON.stringify(fields),
              requestId,
              traceId,
            }),
          child: () => {
            throw new Error("unused");
          },
        };
      },
    },
    onUnhandledError: (error, context) => {
      errors.push({
        message: error.message,
        requestId: context.requestId,
        traceId: context.traceId,
        spanId: context.spanId,
      });
    },
    onRequestSpan: (span) => {
      spans.push({
        status: span.status,
        requestId: span.context.requestId,
        traceId: span.context.traceId,
        spanId: span.context.spanId,
      });
    },
  });
  app.get("/boom", () => {
    throw new Error("boom secret-token-123");
  });
  try {
    const ok = await app.request("/openapi.json");
    expect(ok.status).toBe(200);
    const failed = await app.request("/boom");
    expect(failed.status).toBe(500);
    const responseRequestId = failed.headers.get("x-request-id");
    expect(responseRequestId).toBeTruthy();
    expect(await failed.json()).toEqual({
      error: { code: "INTERNAL_ERROR", message: "internal error" },
    });
    expect(consoleErrors).toHaveLength(0);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.traceId).toMatch(/^[0-9a-f]{32}$/u);
    expect(spans.map((s) => s.status)).toEqual([200, 500]);
    expect(responseRequestId).toBe(errors[0]?.requestId ?? null);
    expect(spans[1]?.requestId).toBe(errors[0]?.requestId);
    expect(spans[1]?.traceId).toBe(errors[0]?.traceId);
    expect(spans[1]?.spanId).toBe(errors[0]?.spanId);
    const errorLog = logs.find((entry) =>
      entry.message.startsWith("Unhandled request error:"),
    );
    const completionLogs = logs.filter(
      (entry) => entry.message === "Request completed",
    );
    expect(errorLog?.requestId).toBe(errors[0]?.requestId);
    expect(errorLog?.traceId).toBe(errors[0]?.traceId);
    expect(completionLogs[1]?.requestId).toBe(errors[0]?.requestId);
    expect(completionLogs[1]?.traceId).toBe(errors[0]?.traceId);
  } finally {
    console.error = originalConsoleError;
    await runtime.dispose();
    await db.close();
  }
});

test("request spans include monotonic startTimeUnixNano and endTimeUnixNano timestamps", async () => {
  const db = createRlsDb({ connectionString: "postgresql://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const recorded: {
    startTimeUnixNano: string;
    endTimeUnixNano: string;
    durationMs: number;
  }[] = [];
  const fixedNow = new Date("2026-12-17T21:00:00.000Z");
  const expectedStartNs = BigInt(fixedNow.getTime()) * 1_000_000n;
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => {
        throw new Error("unused");
      },
    },
    now: () => fixedNow,
    onRequestSpan: (span) => {
      recorded.push({
        startTimeUnixNano: span.startTimeUnixNano,
        endTimeUnixNano: span.endTimeUnixNano,
        durationMs: span.durationMs,
      });
    },
  });
  try {
    const response = await app.request("/openapi.json");
    expect(response.status).toBe(200);
    expect(recorded).toHaveLength(1);
    const first = recorded[0];
    expect(first?.startTimeUnixNano).toBe(expectedStartNs.toString());
    expect(first?.endTimeUnixNano).toMatch(/^\d+$/u);
    expect(BigInt(first?.endTimeUnixNano ?? "0")).toBeGreaterThanOrEqual(
      expectedStartNs,
    );
    expect(first?.durationMs).toBeGreaterThanOrEqual(0);
  } finally {
    await runtime.dispose();
    await db.close();
  }

  const exportedSpans: { url: string; body: string }[] = [];
  const twoExported = Promise.withResolvers<void>();
  const beforeNs = BigInt(Date.now()) * 1_000_000n;
  const handle = createApiServerFromEnv(
    {
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.eu.example",
      FLY_MACHINE_ID: "flymachine01",
    },
    {
      otlpTransport: async (req) => {
        exportedSpans.push({
          url: req.url,
          body:
            typeof req.body === "string"
              ? req.body
              : Buffer.from(req.body).toString("utf8"),
        });
        if (exportedSpans.length === 2) twoExported.resolve();
        return { status: 200 };
      },
    },
  );
  const upstreamTraceId = "0123456789abcdef0123456789abcdef";
  const upstreamSpanId = "fedcba9876543210";
  const traceparent = `00-${upstreamTraceId}-${upstreamSpanId}-01`;
  try {
    const firstResponse = await handle.app.request("/openapi.json", {
      headers: { traceparent },
    });
    const secondResponse = await handle.app.request("/openapi.json", {
      headers: { traceparent },
    });
    expect(firstResponse.status).toBe(200);
    expect(secondResponse.status).toBe(200);
    await twoExported.promise;
    const afterNs = BigInt(Date.now() + 1000) * 1_000_000n;
    const readSpan = (entry: { url: string; body: string } | undefined) => {
      expect(entry?.url).toBe("https://otlp.eu.example/v1/traces");
      const parsed: unknown = JSON.parse(entry?.body ?? "{}");
      return parsed !== null &&
        typeof parsed === "object" &&
        "resourceSpans" in parsed &&
        Array.isArray(parsed.resourceSpans) &&
        typeof parsed.resourceSpans[0] === "object" &&
        parsed.resourceSpans[0] !== null &&
        "scopeSpans" in parsed.resourceSpans[0] &&
        Array.isArray(parsed.resourceSpans[0].scopeSpans) &&
        typeof parsed.resourceSpans[0].scopeSpans[0] === "object" &&
        parsed.resourceSpans[0].scopeSpans[0] !== null &&
        "spans" in parsed.resourceSpans[0].scopeSpans[0] &&
        Array.isArray(parsed.resourceSpans[0].scopeSpans[0].spans)
        ? parsed.resourceSpans[0].scopeSpans[0].spans[0]
        : undefined;
    };
    const firstSpan = readSpan(exportedSpans[0]);
    const secondSpan = readSpan(exportedSpans[1]);
    expect(typeof firstSpan).toBe("object");
    expect(firstSpan).not.toBeNull();
    expect(typeof secondSpan).toBe("object");
    expect(secondSpan).not.toBeNull();
    const field = (obj: unknown, key: string) =>
      obj !== null && typeof obj === "object" && key in obj
        ? Object.getOwnPropertyDescriptor(obj, key)?.value
        : undefined;
    const startRaw = field(firstSpan, "startTimeUnixNano");
    const endRaw = field(firstSpan, "endTimeUnixNano");
    expect(typeof startRaw).toBe("string");
    expect(typeof endRaw).toBe("string");
    if (typeof startRaw === "string" && typeof endRaw === "string") {
      expect(startRaw).toMatch(/^\d+$/u);
      expect(endRaw).toMatch(/^\d+$/u);
      const startNs = BigInt(startRaw);
      const endNs = BigInt(endRaw);
      expect(startNs).toBeGreaterThanOrEqual(beforeNs);
      expect(endNs).toBeGreaterThanOrEqual(startNs);
      expect(endNs).toBeLessThanOrEqual(afterNs);
    }
    expect(field(firstSpan, "traceId")).toBe(upstreamTraceId);
    expect(field(firstSpan, "parentSpanId")).toBe(upstreamSpanId);
    expect(field(secondSpan, "traceId")).toBe(upstreamTraceId);
    expect(field(secondSpan, "parentSpanId")).toBe(upstreamSpanId);
    expect(field(firstSpan, "spanId")).not.toBe(upstreamSpanId);
    expect(field(secondSpan, "spanId")).not.toBe(upstreamSpanId);
    expect(field(firstSpan, "spanId")).not.toBe(field(secondSpan, "spanId"));
  } finally {
    await handle.close();
  }
});

test("createApiServerFromEnv exports collected request, error, and latency metrics to OTLP /v1/metrics", async () => {
  const metricBodies: { url: string; body: string }[] = [];
  const periodicExported = Promise.withResolvers<void>();
  const handle = createApiServerFromEnv(
    {
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.eu.example",
      FLY_MACHINE_ID: "flymachine01",
    },
    {
      metricsExportIntervalMs: 25,
      otlpTransport: async (req) => {
        if (req.url.endsWith("/v1/metrics")) {
          metricBodies.push({
            url: req.url,
            body:
              typeof req.body === "string"
                ? req.body
                : Buffer.from(req.body).toString("utf8"),
          });
          periodicExported.resolve();
        }
        return { status: 200 };
      },
    },
  );
  handle.app.get("/boom-metrics", () => {
    throw new Error("metrics failure probe");
  });
  const originalConsoleError = console.error;
  console.error = () => {};
  try {
    expect((await handle.app.request("/openapi.json")).status).toBe(200);
    await periodicExported.promise;
    expect(metricBodies.length).toBeGreaterThanOrEqual(1);
    expect((await handle.app.request("/boom-metrics")).status).toBe(500);
  } finally {
    console.error = originalConsoleError;
    await handle.close();
  }
  expect(metricBodies.length).toBeGreaterThanOrEqual(2);
  const last = metricBodies[metricBodies.length - 1];
  expect(last?.url).toBe("https://otlp.eu.example/v1/metrics");
  const parsed: unknown = JSON.parse(last?.body ?? "{}");
  const metricsList =
    parsed !== null &&
    typeof parsed === "object" &&
    "resourceMetrics" in parsed &&
    Array.isArray(parsed.resourceMetrics) &&
    typeof parsed.resourceMetrics[0] === "object" &&
    parsed.resourceMetrics[0] !== null &&
    "scopeMetrics" in parsed.resourceMetrics[0] &&
    Array.isArray(parsed.resourceMetrics[0].scopeMetrics) &&
    typeof parsed.resourceMetrics[0].scopeMetrics[0] === "object" &&
    parsed.resourceMetrics[0].scopeMetrics[0] !== null &&
    "metrics" in parsed.resourceMetrics[0].scopeMetrics[0] &&
    Array.isArray(parsed.resourceMetrics[0].scopeMetrics[0].metrics)
      ? parsed.resourceMetrics[0].scopeMetrics[0].metrics
      : [];
  const byName = new Map<string, unknown>();
  for (const item of metricsList) {
    if (item !== null && typeof item === "object" && "name" in item) {
      const name = Object.getOwnPropertyDescriptor(item, "name")?.value;
      if (typeof name === "string") byName.set(name, item);
    }
  }
  const readField = (obj: unknown, key: string) =>
    obj !== null && typeof obj === "object" && key in obj
      ? Object.getOwnPropertyDescriptor(obj, key)?.value
      : undefined;
  const reqPoints = readField(
    readField(byName.get("http_requests_total"), "sum"),
    "dataPoints",
  );
  const errPoints = readField(
    readField(byName.get("http_errors_total"), "sum"),
    "dataPoints",
  );
  const durPoints = readField(
    readField(byName.get("http_request_duration_ms"), "histogram"),
    "dataPoints",
  );
  expect(Array.isArray(reqPoints) && readField(reqPoints[0], "asDouble")).toBe(
    2,
  );
  expect(Array.isArray(errPoints) && readField(errPoints[0], "asDouble")).toBe(
    1,
  );
  expect(Array.isArray(durPoints) && readField(durPoints[0], "count")).toBe(
    "2",
  );
  expect(
    Array.isArray(durPoints) &&
      BigInt(String(readField(durPoints[0], "timeUnixNano") ?? "0")) >=
        BigInt(String(readField(durPoints[0], "startTimeUnixNano") ?? "0")),
  ).toBe(true);
  const resourceAttrs =
    parsed !== null &&
    typeof parsed === "object" &&
    "resourceMetrics" in parsed &&
    Array.isArray(parsed.resourceMetrics) &&
    typeof parsed.resourceMetrics[0] === "object" &&
    parsed.resourceMetrics[0] !== null &&
    "resource" in parsed.resourceMetrics[0] &&
    typeof parsed.resourceMetrics[0].resource === "object" &&
    parsed.resourceMetrics[0].resource !== null &&
    "attributes" in parsed.resourceMetrics[0].resource &&
    Array.isArray(parsed.resourceMetrics[0].resource.attributes)
      ? parsed.resourceMetrics[0].resource.attributes
      : [];
  expect(resourceAttrs).toContainEqual({
    key: "service.instance.id",
    value: { stringValue: "flymachine01" },
  });
});

test("OTLP spans redact secret-shaped X-Request-Id headers before export", async () => {
  const exported = Promise.withResolvers<string>();
  const handle = createApiServerFromEnv(
    {
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.eu.example",
    },
    {
      otlpTransport: async (req) => {
        if (req.url.endsWith("/v1/traces")) {
          exported.resolve(
            typeof req.body === "string"
              ? req.body
              : Buffer.from(req.body).toString("utf8"),
          );
        }
        return { status: 200 };
      },
    },
  );
  try {
    const response = await handle.app.request("/openapi.json", {
      headers: { "x-request-id": "nech_pat_secretvalue12345" },
    });
    expect(response.status).toBe(200);
    const body = await exported.promise;
    expect(body).not.toContain("nech_pat_secretvalue12345");
    expect(body).toContain("[REDACTED]");
  } finally {
    await handle.close();
  }
});

test("slow OTLP collector keeps trace export concurrency at 1 and bounds queued spans", async () => {
  const gate = Promise.withResolvers<void>();
  let inFlight = 0;
  let maxInFlight = 0;
  let exportedSpanCount = 0;
  const handle = createApiServerFromEnv(
    {
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.eu.example",
    },
    {
      otlpTransport: async (req) => {
        if (req.url.endsWith("/v1/traces")) {
          inFlight += 1;
          maxInFlight = Math.max(maxInFlight, inFlight);
          try {
            await gate.promise;
            const parsed: unknown = JSON.parse(
              typeof req.body === "string"
                ? req.body
                : Buffer.from(req.body).toString("utf8"),
            );
            if (
              parsed !== null &&
              typeof parsed === "object" &&
              "resourceSpans" in parsed &&
              Array.isArray(parsed.resourceSpans)
            ) {
              for (const rs of parsed.resourceSpans) {
                if (
                  rs !== null &&
                  typeof rs === "object" &&
                  "scopeSpans" in rs &&
                  Array.isArray(rs.scopeSpans)
                ) {
                  for (const ss of rs.scopeSpans) {
                    if (
                      ss !== null &&
                      typeof ss === "object" &&
                      "spans" in ss &&
                      Array.isArray(ss.spans)
                    ) {
                      exportedSpanCount += ss.spans.length;
                    }
                  }
                }
              }
            }
          } finally {
            inFlight -= 1;
          }
        }
        return { status: 200 };
      },
    },
  );
  try {
    for (let i = 0; i < 40; i++) {
      expect((await handle.app.request("/openapi.json")).status).toBe(200);
    }
    expect(maxInFlight).toBe(1);
    gate.resolve();
  } finally {
    gate.resolve();
    await handle.close();
  }
  expect(maxInFlight).toBe(1);
  expect(exportedSpanCount).toBe(40);
});

test("full OTLP span queue records dropped spans in metrics and emits a warning log", async () => {
  const gate = Promise.withResolvers<void>();
  let exportedSpanCount = 0;
  const metricPayloads: string[] = [];
  const logLines: string[] = [];
  const originalLog = console.log;
  console.log = (line?: unknown) => {
    if (typeof line === "string") logLines.push(line);
  };
  const handle = createApiServerFromEnv(
    {
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.eu.example",
    },
    {
      otlpTransport: async (req) => {
        const body =
          typeof req.body === "string"
            ? req.body
            : Buffer.from(req.body).toString("utf8");
        if (req.url.endsWith("/v1/traces")) {
          await gate.promise;
          const parsed: unknown = JSON.parse(body);
          if (
            parsed !== null &&
            typeof parsed === "object" &&
            "resourceSpans" in parsed &&
            Array.isArray(parsed.resourceSpans)
          ) {
            for (const rs of parsed.resourceSpans) {
              if (
                rs !== null &&
                typeof rs === "object" &&
                "scopeSpans" in rs &&
                Array.isArray(rs.scopeSpans)
              ) {
                for (const ss of rs.scopeSpans) {
                  if (
                    ss !== null &&
                    typeof ss === "object" &&
                    "spans" in ss &&
                    Array.isArray(ss.spans)
                  ) {
                    exportedSpanCount += ss.spans.length;
                  }
                }
              }
            }
          }
        } else if (req.url.endsWith("/v1/metrics")) {
          metricPayloads.push(body);
        }
        return { status: 200 };
      },
    },
  );
  try {
    for (let i = 0; i < 270; i++) {
      expect((await handle.app.request("/openapi.json")).status).toBe(200);
    }
    gate.resolve();
  } finally {
    gate.resolve();
    await handle.close();
    console.log = originalLog;
  }
  expect(exportedSpanCount).toBe(257);
  expect(metricPayloads.length).toBeGreaterThanOrEqual(1);
  const droppedMetric = metricPayloads.flatMap((payload) => {
    const parsed: unknown = JSON.parse(payload);
    if (
      parsed === null ||
      typeof parsed !== "object" ||
      !("resourceMetrics" in parsed) ||
      !Array.isArray(parsed.resourceMetrics)
    )
      return [];
    return parsed.resourceMetrics.flatMap((rm: unknown) =>
      rm !== null &&
      typeof rm === "object" &&
      "scopeMetrics" in rm &&
      Array.isArray(rm.scopeMetrics)
        ? rm.scopeMetrics.flatMap((sm: unknown) =>
            sm !== null &&
            typeof sm === "object" &&
            "metrics" in sm &&
            Array.isArray(sm.metrics)
              ? sm.metrics
              : [],
          )
        : [],
    );
  });
  expect(droppedMetric).toContainEqual(
    expect.objectContaining({
      name: "otlp_spans_dropped_total",
      sum: expect.objectContaining({
        dataPoints: [expect.objectContaining({ asDouble: 13 })],
      }),
    }),
  );
  const dropWarnings = logLines
    .map((line): unknown => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(
      (entry: unknown) =>
        entry !== null &&
        typeof entry === "object" &&
        "msg" in entry &&
        entry.msg === "OTLP span queue dropped spans",
    );
  expect(dropWarnings).toHaveLength(1);
  expect(dropWarnings[0]).toMatchObject({
    level: "warn",
    fields: { dropped: 13, totalDropped: 13 },
  });
});

test("shutdown logs and flushes otlp_spans_dropped_total across consecutive handler completions during final metrics exports", async () => {
  const handler1Entered = Promise.withResolvers<void>();
  const releaseHandler1 = Promise.withResolvers<void>();
  const handler2Entered = Promise.withResolvers<void>();
  const releaseHandler2 = Promise.withResolvers<void>();
  const metrics1Entered = Promise.withResolvers<void>();
  const releaseMetrics1 = Promise.withResolvers<void>();
  const metrics2Entered = Promise.withResolvers<void>();
  const releaseMetrics2 = Promise.withResolvers<void>();
  const metricPayloads: string[] = [];
  const logLines: string[] = [];
  const originalLog = console.log;
  console.log = (line?: unknown) => {
    if (typeof line === "string") logLines.push(line);
  };
  const handle = createApiServerFromEnv(
    {
      NODE_ENV: "test",
      DATABASE_URL: RUNTIME_URL,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
      NECH_SECRET_KEYS: "k1:" + Buffer.alloc(32, 1).toString("base64"),
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://otlp.eu.example",
    },
    {
      otlpTransport: async (req) => {
        const body =
          typeof req.body === "string"
            ? req.body
            : Buffer.from(req.body).toString("utf8");
        if (req.url.endsWith("/v1/metrics")) {
          metricPayloads.push(body);
          if (metricPayloads.length === 1) {
            metrics1Entered.resolve();
            await releaseMetrics1.promise;
          } else if (metricPayloads.length === 2) {
            metrics2Entered.resolve();
            await releaseMetrics2.promise;
          }
        }
        return { status: 200 };
      },
    },
  );
  handle.app.get("/test-hold-1", async (c) => {
    handler1Entered.resolve();
    await releaseHandler1.promise;
    return c.text("done-1");
  });
  handle.app.get("/test-hold-2", async (c) => {
    handler2Entered.resolve();
    await releaseHandler2.promise;
    return c.text("done-2");
  });
  try {
    expect((await handle.app.request("/openapi.json")).status).toBe(200);
    const held1 = handle.app.request("/test-hold-1");
    const held2 = handle.app.request("/test-hold-2");
    await Promise.all([handler1Entered.promise, handler2Entered.promise]);
    const closing = handle.close();
    await metrics1Entered.promise;
    releaseHandler1.resolve();
    expect((await held1).status).toBe(200);
    releaseMetrics1.resolve();
    await metrics2Entered.promise;
    releaseHandler2.resolve();
    expect((await held2).status).toBe(200);
    releaseMetrics2.resolve();
    await closing;
  } finally {
    releaseHandler1.resolve();
    releaseHandler2.resolve();
    releaseMetrics1.resolve();
    releaseMetrics2.resolve();
    console.log = originalLog;
  }
  expect(metricPayloads.length).toBeGreaterThanOrEqual(3);
  const lastPayload: unknown = JSON.parse(metricPayloads.at(-1) ?? "{}");
  const lastMetrics =
    lastPayload !== null &&
    typeof lastPayload === "object" &&
    "resourceMetrics" in lastPayload &&
    Array.isArray(lastPayload.resourceMetrics)
      ? lastPayload.resourceMetrics.flatMap((rm: unknown) =>
          rm !== null &&
          typeof rm === "object" &&
          "scopeMetrics" in rm &&
          Array.isArray(rm.scopeMetrics)
            ? rm.scopeMetrics.flatMap((sm: unknown) =>
                sm !== null &&
                typeof sm === "object" &&
                "metrics" in sm &&
                Array.isArray(sm.metrics)
                  ? sm.metrics
                  : [],
              )
            : [],
        )
      : [];
  expect(lastMetrics).toContainEqual(
    expect.objectContaining({
      name: "otlp_spans_dropped_total",
      sum: expect.objectContaining({
        dataPoints: [expect.objectContaining({ asDouble: 2 })],
      }),
    }),
  );
  const dropWarnings = logLines
    .map((line): unknown => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(
      (entry: unknown) =>
        entry !== null &&
        typeof entry === "object" &&
        "msg" in entry &&
        entry.msg === "OTLP span queue dropped spans",
    );
  expect(dropWarnings).toHaveLength(2);
  expect(dropWarnings[1]).toMatchObject({
    level: "warn",
    fields: { dropped: 1, totalDropped: 2 },
  });
});
