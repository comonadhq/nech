import { expect, test } from "bun:test";
import { createE2eSweepTick, type E2eSweepStep } from "../tooling/run-web-e2e";

test("[control:b21-e2e-sweeps] ticks serialize steps and isolate failures", async () => {
  const names: E2eSweepStep["name"][] = [
    "export",
    "artefact-scan",
    "approval-expiry",
    "outbox-expansion",
    "held-wake-release",
    "billing-expiry",
    "retention",
    "export-expiry",
    "workspace-deletion",
  ];
  const seen: string[] = [];
  const gate = Promise.withResolvers<void>();
  const tick = createE2eSweepTick(
    names.map((name) => ({
      name,
      run: () => {
        seen.push(name);
        if (name === "artefact-scan") throw Error("scan");
        if (name === "approval-expiry") return Promise.reject(Error("expiry"));
        return gate.promise;
      },
    })),
  );
  const first = tick();
  await Promise.resolve();
  expect(seen).toEqual(["export"]);
  expect(await tick()).toEqual({ results: [] });
  gate.resolve();
  expect(await first).toEqual({
    results: names.map((name) => ({
      name,
      ok: name !== "artefact-scan" && name !== "approval-expiry",
    })),
  });
  await tick();
  expect(seen).toEqual([...names, ...names]);
  const runner = await Bun.file(
    new URL("../tooling/run-web-e2e.ts", import.meta.url),
  ).text();
  expect(
    Array.from(runner.matchAll(/name: "([a-z-]+)",\s*run:/g), (m) => m[1]),
  ).toEqual(names);
  for (const call of [
    "runExportSweep",
    "runArtefactSweep",
    "runApprovalSweep",
    "listDueOutboxForWorker",
    "runHeldWakeRelease",
    "runBillingSweep",
    "runRetentionSweep",
    "runWorkspaceExportSweep",
    "runExportExpirySweep",
    "runWorkspaceDeletionSweep",
  ])
    expect(runner).toContain(call + "(");
  expect(runner).toContain("listDueOutboxForWorker(workerDb, 500)");
  expect(runner).not.toContain("runDeliveryJob(");
});
