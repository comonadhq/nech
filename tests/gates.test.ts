import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  formatLine,
  parseLegs,
  runGates,
  type LegOutcome,
} from "../tooling/gates";
import {
  spawnDrainedProcess,
  stopChildProcessGroup,
} from "../tooling/run-web-e2e";

const REPO_ROOT = resolve(import.meta.dir, "..");

function createStepClock(ticks: readonly number[]): () => number {
  let index = 0;
  return () => {
    const value = ticks[index] ?? ticks[ticks.length - 1] ?? 0;
    index += 1;
    return value;
  };
}

describe("composite gate runner", () => {
  test("[control:gates-run-all-legs] runs every leg after a failure and exits 1 with full summary", async () => {
    const parsed = parseLegs([
      "alpha=echo ok",
      "beta=exit 1",
      "gamma=echo still-runs",
    ]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const executed: string[] = [];
    const clock = createStepClock([0, 1250, 1250, 1750, 1750, 1850]);
    const run = await runGates(
      parsed.value,
      async (leg): Promise<LegOutcome> => {
        executed.push(leg.name);
        if (leg.name === "beta") return { kind: "exit", code: 1 };
        return { kind: "pass" };
      },
      undefined,
      clock,
    );

    expect(executed).toEqual(["alpha", "beta", "gamma"]);
    expect(run.ok).toBe(false);
    if (run.ok) return;
    const summary = run.error;
    expect(summary.exitCode).toBe(1);
    expect(summary.passed).toBe(2);
    expect(summary.failed).toBe(1);
    expect(summary.skipped).toBe(0);
    expect(summary.results.map((row) => formatLine(row))).toEqual([
      "PASS alpha (1.25 s)",
      "FAIL beta: exit 1 (0.50 s)",
      "PASS gamma (0.10 s)",
    ]);
  });

  test("skips remaining legs when an earlier leg dies by signal", async () => {
    const parsed = parseLegs(["first=kill", "second=echo never"]);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const executed: string[] = [];
    const clock = createStepClock([100, 500]);
    const run = await runGates(
      parsed.value,
      async (leg): Promise<LegOutcome> => {
        executed.push(leg.name);
        return { kind: "signal", signal: "SIGTERM" };
      },
      undefined,
      clock,
    );

    expect(executed).toEqual(["first"]);
    expect(run.ok).toBe(false);
    if (run.ok) return;
    const summary = run.error;
    expect(summary.exitCode).toBe(1);
    expect(summary.failed).toBe(1);
    expect(summary.skipped).toBe(1);
    expect(summary.results.map((row) => formatLine(row))).toEqual([
      "FAIL first: killed by SIGTERM (0.40 s)",
      "SKIP second: not run, an earlier leg was killed (0.00 s)",
    ]);
  });

  test("rejects duplicate, empty, or flag-shaped leg arguments", () => {
    expect(parseLegs([])).toEqual({ ok: false, error: "no leg given" });
    expect(parseLegs(["missing-equals"])).toEqual({
      ok: false,
      error: 'argument 1 "missing-equals" has no "="',
    });
    expect(parseLegs(["-flag=cmd"])).toEqual({
      ok: false,
      error: 'argument 1 "-flag=cmd" is a flag, not a leg',
    });
    expect(parseLegs(["a=echo 1", "a=echo 2"])).toEqual({
      ok: false,
      error: 'argument 2 "a=echo 2" repeats the name "a"',
    });
  });
});

describe("PR CI workflow security and pin invariants", () => {
  test("[control:ci-workflow-least-privilege] [control:web-ci-gate] enforces read-only permissions, pinned action SHAs, zero release secrets, web-e2e job, and setup order", () => {
    const workflow = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "check.yml"),
      "utf8",
    );

    expect(workflow).toContain("pull_request:");
    expect(workflow).not.toContain("pull_request_target");
    expect(workflow).toMatch(/permissions:\s*\n\s*contents:\s*read/);
    expect(workflow).not.toMatch(/:\s*write\b/);
    expect(workflow).not.toMatch(/\$\{\{\s*secrets\./);
    expect(workflow).toContain("bun install --frozen-lockfile");

    const usesMatches = [...workflow.matchAll(/uses:\s*([^\s#]+)/g)].map(
      (match) => match[1] ?? "",
    );
    expect(usesMatches.length).toBeGreaterThanOrEqual(3);
    for (const actionRef of usesMatches) {
      expect(actionRef).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }

    const supabasePos = workflow.indexOf("supabase/setup-cli@");
    const bunPosAfterSupabase = workflow.indexOf(
      "oven-sh/setup-bun@",
      supabasePos,
    );
    expect(supabasePos).toBeGreaterThan(-1);
    expect(bunPosAfterSupabase).toBeGreaterThan(supabasePos);
    expect(workflow).toContain("bun run check:static");
    expect(workflow).toContain("web-e2e:");
    expect(workflow).toContain("bun run test:e2e:ui");
    expect(workflow).toContain(
      "needs: [static, test, rls, web-e2e, secret-scan]",
    );
    expect(workflow).toContain("needs.web-e2e.result");

    const pkgText = readFileSync(join(REPO_ROOT, "package.json"), "utf8");
    const pkg: unknown = JSON.parse(pkgText);
    const scripts =
      typeof pkg === "object" &&
      pkg !== null &&
      "scripts" in pkg &&
      typeof pkg.scripts === "object" &&
      pkg.scripts !== null
        ? pkg.scripts
        : undefined;
    const checkStatic =
      scripts !== undefined &&
      "check:static" in scripts &&
      typeof scripts["check:static"] === "string"
        ? scripts["check:static"]
        : "";
    expect(checkStatic).toContain("bun tooling/gates.ts");
    expect(checkStatic).toContain("format=bun run format:check");
    expect(checkStatic).toContain("lint=bun run lint");
    expect(checkStatic).toContain("licenses=bun run licenses:check");
    expect(checkStatic).toContain("imports=bun run check:imports");
    expect(checkStatic).toContain("ui-sdk=bun run check:ui-sdk");
    expect(checkStatic).toContain("typecheck=bun run typecheck");
  });

  test("[control:web-e2e-lifecycle] E2E runner drains child output and stops managed processes cleanly against built next start", async () => {
    const e2eRunner = readFileSync(
      join(REPO_ROOT, "tooling", "run-web-e2e.ts"),
      "utf8",
    );
    expect(e2eRunner).toContain("--require-web-build");
    expect(e2eRunner).toMatch(/NEXT_BIN,\s*"start"/);
    expect(e2eRunner).not.toContain("next dev");
    expect(e2eRunner).toContain("await cleanup()");

    const managed = spawnDrainedProcess(
      [
        "bun",
        "-e",
        'console.log("nech-e2e-ready"); setInterval(() => console.log("tick"), 50);',
      ],
      { cwd: REPO_ROOT, env: process.env },
    );
    const deadline = Date.now() + 3000;
    while (
      !managed.getTail().includes("nech-e2e-ready") &&
      Date.now() < deadline
    ) {
      await Bun.sleep(20);
    }
    expect(managed.getTail()).toContain("nech-e2e-ready");
    await stopChildProcessGroup(managed.proc);
    expect(
      managed.proc.exitCode !== null || managed.proc.signalCode !== null,
    ).toBe(true);
  });

  test("[control:spec-trace-valid] [control:b16-proof-execution] B16 spec-links matrix and ChangeProof reference existing files, all 24 plan criteria, 35 invariants, 45 negatives, 15 regression exemptions, and real exported symbols while B15 brief is retired", () => {
    const linksPath = join(REPO_ROOT, ".astack", "b16-s1-links.json");
    const proofPath = join(REPO_ROOT, ".astack", "proof", "b16-s1.json");
    const planPath = join(
      REPO_ROOT,
      "docs",
      "plans",
      "nech-release-one",
      "B16.md",
    );
    expect(existsSync(linksPath)).toBe(true);
    expect(existsSync(proofPath)).toBe(true);
    expect(existsSync(planPath)).toBe(true);
    for (const retired of [
      join(REPO_ROOT, "docs", "plans", "nech-release-one", "B15.md"),
      join(REPO_ROOT, ".astack", "proof", "b15-s1.json"),
      join(REPO_ROOT, ".astack", "b15-s1-links.json"),
      join(REPO_ROOT, "docs", "plans", "nech-release-one", "B14.md"),
      join(REPO_ROOT, ".astack", "proof", "b14-s1.json"),
      join(REPO_ROOT, ".astack", "b14-s1-links.json"),
    ]) {
      expect(existsSync(retired)).toBe(false);
    }

    const planText = readFileSync(planPath, "utf8");
    const planCriteria = new Set<string>(
      [...planText.matchAll(/\[criterion:(B16-[A-Z0-9-]+)\]/g)].map(
        (m) => m[1] ?? "",
      ),
    );
    expect(planCriteria.size).toBe(24);

    const linksRaw: unknown = JSON.parse(readFileSync(linksPath, "utf8"));
    const proofRaw: unknown = JSON.parse(readFileSync(proofPath, "utf8"));
    expect(
      typeof linksRaw === "object" &&
        linksRaw !== null &&
        "specs" in linksRaw &&
        Array.isArray(linksRaw.specs) &&
        "tests" in linksRaw &&
        Array.isArray(linksRaw.tests) &&
        "links" in linksRaw &&
        Array.isArray(linksRaw.links) &&
        "exemptions" in linksRaw &&
        Array.isArray(linksRaw.exemptions) &&
        linksRaw.links.length >= 24,
    ).toBe(true);
    if (
      typeof linksRaw === "object" &&
      linksRaw !== null &&
      "specs" in linksRaw &&
      Array.isArray(linksRaw.specs) &&
      "tests" in linksRaw &&
      Array.isArray(linksRaw.tests) &&
      "links" in linksRaw &&
      Array.isArray(linksRaw.links) &&
      "exemptions" in linksRaw &&
      Array.isArray(linksRaw.exemptions)
    ) {
      const testFiles: string[] = [];
      for (const file of [...linksRaw.specs, ...linksRaw.tests]) {
        expect(typeof file).toBe("string");
        if (typeof file === "string") {
          expect(existsSync(join(REPO_ROOT, file))).toBe(true);
        }
      }
      const perFileText = new Map<string, string>();
      for (const file of linksRaw.tests) {
        if (typeof file === "string") {
          testFiles.push(file);
          perFileText.set(file, readFileSync(join(REPO_ROOT, file), "utf8"));
        }
      }
      const testCorpus = [...perFileText.values()].join("\n");
      const linkedCriteria = new Set<string>();
      const linkedControlIds = new Set<string>();
      for (const link of linksRaw.links) {
        if (
          typeof link === "object" &&
          link !== null &&
          "criterion" in link &&
          typeof link.criterion === "string" &&
          "controls" in link &&
          Array.isArray(link.controls)
        ) {
          linkedCriteria.add(link.criterion);
          for (const controlId of link.controls) {
            expect(typeof controlId).toBe("string");
            if (typeof controlId === "string") {
              linkedControlIds.add(controlId);
              const marker = `[${"control"}:${controlId}]`;
              expect(testCorpus).toContain(marker);
              const hosts = testFiles.filter((file) =>
                (perFileText.get(file) ?? "").includes(marker),
              );
              expect(hosts.length).toBe(1);
            }
          }
        }
      }
      for (const criterion of planCriteria) {
        expect(linkedCriteria.has(criterion)).toBe(true);
      }

      const planPropIds = [
        ...planText.matchAll(/check:\s*prop\s+([a-z0-9-]+)/g),
      ].map((m) => m[1] ?? "");
      expect(planPropIds).toEqual([
        "b16-mention-linkify",
        "b16-latest-request-guard",
        "b16-cli-retry",
        "b16-cli-watch",
        "b16-cli-lease",
        "b16-cli-redaction",
      ]);
      for (const propId of planPropIds) {
        expect(linkedControlIds.has(propId)).toBe(true);
        expect(testCorpus).toContain(`[${"control"}:${propId}]`);
      }

      const sharedHosts = [
        "tests/gates.test.ts",
        "tests/import-boundary.test.ts",
        "tests/licenses.test.ts",
      ];
      const sharedCorpus = sharedHosts
        .map((file) => perFileText.get(file) ?? "")
        .join("\n");
      const expectedExemptions = [
        "b08-egress-guard",
        "b14-sources-single-reader",
        "b15-handoff-memories-single-reader",
        "b15-memory-sources-single-reader",
        "ci-workflow-least-privilege",
        "gates-run-all-legs",
        "import-boundary",
        "import-boundary-negative",
        "license-edge-fail-closed",
        "license-gate-blocks-copyleft",
        "license-notice-freshness",
        "license-spdx-expressions",
        "spec-trace-valid",
        "web-ci-gate",
        "web-e2e-lifecycle",
      ];
      const actualExemptions: string[] = [];
      for (const entry of linksRaw.exemptions) {
        expect(
          typeof entry === "object" &&
            entry !== null &&
            "kind" in entry &&
            entry.kind === "regression" &&
            "control" in entry &&
            typeof entry.control === "string",
        ).toBe(true);
        if (
          typeof entry === "object" &&
          entry !== null &&
          "control" in entry &&
          typeof entry.control === "string"
        ) {
          actualExemptions.push(entry.control);
          expect(sharedCorpus).toContain(`[${"control"}:${entry.control}]`);
        }
      }
      expect([...actualExemptions].sort()).toEqual(expectedExemptions);
    }

    const isRecord = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    expect(isRecord(proofRaw)).toBe(true);
    if (!isRecord(proofRaw)) return;

    expect(proofRaw.change).toBe("b16-s1");
    expect(isRecord(proofRaw.domain)).toBe(true);
    expect(isRecord(proofRaw.model)).toBe(true);
    expect(isRecord(proofRaw.category)).toBe(true);
    expect(isRecord(proofRaw.abstraction)).toBe(true);
    expect(Array.isArray(proofRaw.negative)).toBe(true);
    if (
      !isRecord(proofRaw.domain) ||
      !isRecord(proofRaw.model) ||
      !isRecord(proofRaw.category) ||
      !isRecord(proofRaw.abstraction) ||
      !Array.isArray(proofRaw.negative)
    ) {
      return;
    }

    expect(proofRaw.domain.context).toBe("Nech");
    expect(proofRaw.domain.aggregate).toEqual({
      path: "packages/contracts/src/mentions.ts",
      symbol: "InlineMentionScan",
    });
    expect(
      Array.isArray(proofRaw.domain.invariants) &&
        proofRaw.domain.invariants.length === 16,
    ).toBe(true);
    expect(
      isRecord(proofRaw.domain.controls) &&
        Array.isArray(proofRaw.domain.controls.criteria) &&
        proofRaw.domain.controls.criteria.length === 24,
    ).toBe(true);

    expect(proofRaw.model.module).toBe("formal/B16SurfaceCli.tla");
    expect(proofRaw.model.config).toBe("formal/B16SurfaceCli.cfg");
    expect(existsSync(join(REPO_ROOT, "formal", "B16SurfaceCli.tla"))).toBe(
      true,
    );
    expect(existsSync(join(REPO_ROOT, "formal", "B16SurfaceCli.cfg"))).toBe(
      true,
    );
    const modelInvariants = Array.isArray(proofRaw.model.invariants)
      ? proofRaw.model.invariants.filter(
          (item): item is string => typeof item === "string",
        )
      : [];
    expect(modelInvariants.length).toBe(35);
    const modelInvariantSet = new Set(modelInvariants);

    if (Array.isArray(proofRaw.domain.invariants)) {
      for (const inv of proofRaw.domain.invariants) {
        expect(
          isRecord(inv) &&
            typeof inv.modelRef === "string" &&
            modelInvariantSet.has(inv.modelRef),
        ).toBe(true);
      }
    }

    expect(proofRaw.negative.length).toBe(45);
    let witnessCount = 0;
    let defectCount = 0;
    for (const item of proofRaw.negative) {
      expect(
        isRecord(item) &&
          isRecord(item.expect) &&
          typeof item.expect.name === "string" &&
          modelInvariantSet.has(item.expect.name),
      ).toBe(true);
      if (isRecord(item) && typeof item.action === "string") {
        if (item.action === "Arm") witnessCount += 1;
        else defectCount += 1;
      }
    }
    expect(defectCount).toBe(35);
    expect(witnessCount).toBe(10);

    expect(
      isRecord(proofRaw.category.carrier) &&
        proofRaw.category.carrier.kind === "pure",
    ).toBe(true);
    const composites = Array.isArray(proofRaw.category.composites)
      ? proofRaw.category.composites
      : [];
    expect(composites.length).toBe(2);
    for (const composite of composites) {
      expect(isRecord(composite) && composite.op === "o").toBe(true);
    }

    const categoryTestText = readFileSync(
      join(REPO_ROOT, "tests", "b16-category.test.ts"),
      "utf8",
    );
    const laws = Array.isArray(proofRaw.category.laws)
      ? proofRaw.category.laws
      : [];
    expect(
      laws.map((entry) =>
        isRecord(entry) && typeof entry.law === "string" ? entry.law : "",
      ),
    ).toEqual(["id-left", "id-right", "assoc"]);
    for (const entry of laws) {
      expect(
        isRecord(entry) &&
          typeof entry.witness === "string" &&
          entry.witness.startsWith("control:") &&
          categoryTestText.includes(`[${entry.witness}]`),
      ).toBe(true);
    }

    const typedWitnessPath =
      typeof proofRaw.category.typedWitness === "string"
        ? proofRaw.category.typedWitness
        : "";
    expect(typedWitnessPath).toBe("tests/b16-category.test-d.ts");
    const typedWitnessText = readFileSync(
      join(REPO_ROOT, typedWitnessPath),
      "utf8",
    );

    const objects = Array.isArray(proofRaw.category.objects)
      ? proofRaw.category.objects
      : [];
    const arrows = Array.isArray(proofRaw.category.arrows)
      ? proofRaw.category.arrows
      : [];
    const relation = Array.isArray(proofRaw.abstraction.relation)
      ? proofRaw.abstraction.relation
      : [];

    expect(objects).toHaveLength(7);
    expect(arrows).toHaveLength(5);
    expect(relation).toHaveLength(25);

    for (const arrow of arrows) {
      if (isRecord(arrow) && typeof arrow.name === "string") {
        expect(typedWitnessText).toContain(arrow.name);
      }
    }

    const checkSymbolLink = (link: unknown) => {
      expect(
        isRecord(link) &&
          typeof link.path === "string" &&
          typeof link.symbol === "string",
      ).toBe(true);
      if (
        isRecord(link) &&
        typeof link.path === "string" &&
        typeof link.symbol === "string"
      ) {
        const fullPath = join(REPO_ROOT, link.path);
        expect(existsSync(fullPath)).toBe(true);
        expect(readFileSync(fullPath, "utf8")).toContain(link.symbol);
      }
    };

    for (const item of [...objects, ...arrows]) {
      expect(isRecord(item)).toBe(true);
      if (isRecord(item)) checkSymbolLink(item.link);
    }
    for (const item of relation) {
      expect(isRecord(item)).toBe(true);
      if (isRecord(item)) checkSymbolLink(item.concrete);
    }
  });
});
