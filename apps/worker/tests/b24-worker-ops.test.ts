import { test, expect } from "bun:test";
import { createMemoryArtefactObjectStore } from "@nech/runtime";
import { createConfiguredArtefactScanRuntime } from "../src/artefacts";
import { createConfiguredHandoffExportRuntime } from "../src/handoffs";
import { reportWorkerFailure } from "../trigger.config";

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
