import { test, expect } from "bun:test";
import { createMemoryArtefactObjectStore } from "@nech/runtime";
import { createConfiguredArtefactScanRuntime } from "../src/artefacts";
import { assertWorkerResidency } from "../src/delivery";
import { createConfiguredHandoffExportRuntime } from "../src/handoffs";
import { reportWorkerFailure } from "../src/ops";

test("[control:b24-av-startup] both worker factories require a scanner before opening a pool", () => {
  const overrides = { objectStore: createMemoryArtefactObjectStore() };
  for (const factory of [
    createConfiguredArtefactScanRuntime,
    createConfiguredHandoffExportRuntime,
  ]) {
    for (const env of [
      { NODE_ENV: "production", NECH_AV_LOCAL_ONLY: "1" },
      { NODE_ENV: "test" },
    ]) {
      expect(() =>
        factory(
          { WORKER_DATABASE_URL: "postgres://localhost/test", ...env },
          overrides,
        ),
      ).toThrow("NECH_AV_SCANNER_URL");
    }
  }
});
test("[control:b24-worker-logs] scrubs task failures before writing JSON", async () => {
  const lines: string[] = [];
  await reportWorkerFailure(
    "scan-artefact-version",
    new Error("failed sensitive-token"),
    { NECH_AV_SCANNER_TOKEN: "sensitive-token" },
    (line) => lines.push(line),
  );
  expect(lines.length).toBe(1);
  const entry = JSON.parse(lines[0] ?? "");
  expect([
    entry.service,
    entry.level,
    entry.fields.task,
    entry.fields.error,
  ]).toEqual(["worker", "error", "scan-artefact-version", "failed [REDACTED]"]);
});

test("worker residency accepts Trigger.dev managed OTEL_EXPORTER_OTLP_ENDPOINT and TRIGGER_API_URL while enforcing EU worker endpoints", () => {
  const delivery = new URL("../src/delivery.ts", import.meta.url);
  for (const [otel, triggerApi] of [
    ["https://api.eu.trigger.dev/otel", "https://cloud.trigger.dev"],
    ["http://otel-collector.trigger.svc:4318", "http://127.0.0.1:3030"],
  ] as const) {
    const env = {
      NODE_ENV: "production",
      NECH_RESIDENCY_ENFORCE: "true",
      WORKER_DATABASE_URL:
        "postgresql://worker:secret@aws-0-eu-west-2.pooler.supabase.com:5432/postgres",
      NECH_STORAGE_URL: "https://eu-west-2.supabase.co",
      NECH_AV_SCANNER_URL: "https://scan.lhr.fly.dev",
      SENTRY_DSN: "https://key@o7.ingest.de.sentry.io/42",
      OTEL_EXPORTER_OTLP_ENDPOINT: otel,
      TRIGGER_API_URL: triggerApi,
    };
    expect(() => assertWorkerResidency(env)).not.toThrow();
    const proc = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        "await import(" + JSON.stringify(delivery.href) + ")",
      ],
      { env },
    );
    expect(proc.exitCode).toBe(0);
  }
  expect(() =>
    assertWorkerResidency({
      NODE_ENV: "production",
      NECH_RESIDENCY_ENFORCE: "true",
      WORKER_DATABASE_URL:
        "postgresql://worker:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
      OTEL_EXPORTER_OTLP_ENDPOINT: "https://api.eu.trigger.dev/otel",
    }),
  ).toThrow("WORKER_DATABASE_URL: region_outside_allow_list");
});

test("trigger.config.ts avoids top-level @nech/runtime imports so Trigger CLI jiti loads it", async () => {
  const source = await Bun.file(
    new URL("../trigger.config.ts", import.meta.url),
  ).text();
  expect(source).not.toMatch(/^import\s[\s\S]*?from\s+["']@nech\//mu);
  expect(source).toContain("export default defineConfig({");
});
