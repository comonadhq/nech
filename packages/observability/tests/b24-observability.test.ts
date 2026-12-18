import { test, expect } from "bun:test";
import {
  requestContextFromHeaders,
  formatTraceparent,
  parseTraceparent,
} from "../src/context";
import { createLogger } from "../src/logger";
import { createMetrics } from "../src/metrics";
import { createOtlpExporter } from "../src/otlp";
import { redactUnknown } from "../../runtime/src/redaction";

test("[control:b24-observability] propagates trace context and scrubs structured logs", () => {
  const upstreamSpanId = "0123456789abcdef";
  const parent = `00-0123456789abcdef0123456789abcdef-${upstreamSpanId}-01`;
  const ctx = requestContextFromHeaders(
    new Headers({ traceparent: parent, "x-request-id": "request-123" }),
  );
  const second = requestContextFromHeaders(
    new Headers({ traceparent: parent, "x-request-id": "request-456" }),
  );
  expect(ctx.traceId).toBe("0123456789abcdef0123456789abcdef");
  expect(ctx.parentSpanId).toBe(upstreamSpanId);
  expect(ctx.spanId).toMatch(/^[0-9a-f]{16}$/u);
  expect(ctx.spanId).not.toBe(upstreamSpanId);
  expect(second.traceId).toBe(ctx.traceId);
  expect(second.parentSpanId).toBe(upstreamSpanId);
  expect(second.spanId).not.toBe(upstreamSpanId);
  expect(second.spanId).not.toBe(ctx.spanId);
  expect(formatTraceparent(ctx)).toBe(`00-${ctx.traceId}-${ctx.spanId}-01`);
  expect(parseTraceparent(formatTraceparent(ctx))).toEqual({
    traceId: ctx.traceId,
    spanId: ctx.spanId,
    flags: "01",
  });
  expect(
    parseTraceparent(parent.slice(0, 36) + "0000000000000000-01"),
  ).toBeUndefined();
  const lines: string[] = [];
  createLogger({
    service: "api",
    now: () => new Date(0),
    sink: (line) => lines.push(line),
    scrub: redactUnknown,
  })
    .child(ctx)
    .info("vck_example", {
      sentry_key: "sample",
      "x-upstash-test": "sample",
      OTEL_EXPORTER_OTLP_HEADERS: "sample",
    });
  expect(JSON.parse(lines[0] ?? "")).toEqual({
    ...ctx,
    ts: new Date(0).toISOString(),
    level: "info",
    service: "api",
    msg: "[REDACTED]",
    fields: {
      sentry_key: "[REDACTED]",
      "x-upstash-test": "[REDACTED]",
      OTEL_EXPORTER_OTLP_HEADERS: "[REDACTED]",
    },
  });
});

test("exports immutable counter and histogram snapshots and OTLP envelopes", async () => {
  const metrics = createMetrics();
  metrics.increment("requests");
  metrics.observe("latency", 3);
  const first = metrics.snapshot();
  metrics.increment("requests", 2);
  metrics.observe("latency", 1);
  expect(first).toEqual({
    counters: { requests: 1 },
    histograms: { latency: { count: 1, sum: 3, min: 3, max: 3 } },
  });
  expect(metrics.snapshot()).toEqual({
    counters: { requests: 3 },
    histograms: { latency: { count: 2, sum: 4, min: 1, max: 3 } },
  });
  const calls: unknown[] = [];
  const exporter = createOtlpExporter({
    endpoint: "https://collector.test/",
    headers: { authorization: "example" },
    transport: async (req) => {
      calls.push(req);
      return { status: 200 };
    },
  });
  await exporter.exportSpans([]);
  await exporter.exportMetrics([]);
  expect(calls).toEqual(
    ["traces", "metrics"].map((path) => ({
      url: "https://collector.test/v1/" + path,
      method: "POST",
      headers: { authorization: "example", "content-type": "application/json" },
      body:
        path === "traces" ? '{"resourceSpans":[]}' : '{"resourceMetrics":[]}',
    })),
  );
});

test("appends OTLP signal paths to pathname while preserving query parameters", async () => {
  const urls: string[] = [];
  for (const endpoint of [
    "https://otlp.example.test/collector?tenant=demo",
    "https://otlp.example.test/collector/?tenant=demo#ignored",
  ]) {
    const exporter = createOtlpExporter({
      endpoint,
      headers: {},
      transport: async (req) => {
        urls.push(req.url);
        return { status: 200 };
      },
    });
    await exporter.exportSpans([]);
    await exporter.exportMetrics([]);
  }
  expect(urls).toEqual([
    "https://otlp.example.test/collector/v1/traces?tenant=demo",
    "https://otlp.example.test/collector/v1/metrics?tenant=demo",
    "https://otlp.example.test/collector/v1/traces?tenant=demo",
    "https://otlp.example.test/collector/v1/metrics?tenant=demo",
  ]);
});
