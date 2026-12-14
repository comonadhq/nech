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

  test("[control:spec-trace-valid] [control:b15-proof-execution] B15 spec-links matrix and ChangeProof reference existing files, all 21 plan criteria, 39 invariants, 47 negatives, and real exported symbols while B14 brief is retired", () => {
    const linksPath = join(REPO_ROOT, ".astack", "b15-s1-links.json");
    const proofPath = join(REPO_ROOT, ".astack", "proof", "b15-s1.json");
    const planPath = join(
      REPO_ROOT,
      "docs",
      "plans",
      "nech-release-one",
      "B15.md",
    );
    expect(existsSync(linksPath)).toBe(true);
    expect(existsSync(proofPath)).toBe(true);
    expect(existsSync(planPath)).toBe(true);
    expect(
      existsSync(
        join(REPO_ROOT, "docs", "plans", "nech-release-one", "B14.md"),
      ),
    ).toBe(false);
    expect(existsSync(join(REPO_ROOT, ".astack", "proof", "b14-s1.json"))).toBe(
      false,
    );
    expect(existsSync(join(REPO_ROOT, ".astack", "b14-s1-links.json"))).toBe(
      false,
    );

    const planText = readFileSync(planPath, "utf8");
    const planCriteria = new Set<string>(
      [...planText.matchAll(/\[criterion:([A-Z0-9-]+)\]/g)].map(
        (m) => m[1] ?? "",
      ),
    );
    expect(planCriteria.size).toBe(21);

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
        linksRaw.links.length >= 21,
    ).toBe(true);
    if (
      typeof linksRaw === "object" &&
      linksRaw !== null &&
      "specs" in linksRaw &&
      Array.isArray(linksRaw.specs) &&
      "tests" in linksRaw &&
      Array.isArray(linksRaw.tests) &&
      "links" in linksRaw &&
      Array.isArray(linksRaw.links)
    ) {
      for (const file of [...linksRaw.specs, ...linksRaw.tests]) {
        expect(typeof file).toBe("string");
        if (typeof file === "string") {
          expect(existsSync(join(REPO_ROOT, file))).toBe(true);
        }
      }
      const testCorpus = linksRaw.tests
        .filter((f): f is string => typeof f === "string")
        .map((f) => readFileSync(join(REPO_ROOT, f), "utf8"))
        .join("\n");
      const linkedCriteria = new Set<string>();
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
              expect(testCorpus).toContain(`[${"control"}:${controlId}]`);
            }
          }
        }
      }
      for (const criterion of planCriteria) {
        expect(linkedCriteria.has(criterion)).toBe(true);
      }

      const linkedControlIds = new Set<string>();
      for (const link of linksRaw.links) {
        if (
          typeof link === "object" &&
          link !== null &&
          "controls" in link &&
          Array.isArray(link.controls)
        ) {
          for (const controlId of link.controls) {
            if (typeof controlId === "string") {
              linkedControlIds.add(controlId);
            }
          }
        }
      }
      const planPropIds = [
        ...planText.matchAll(/check:\s*prop\s+([a-z0-9-]+)/g),
      ].map((m) => m[1] ?? "");
      expect(planPropIds.length).toBeGreaterThanOrEqual(5);
      for (const propId of planPropIds) {
        expect(linkedControlIds.has(propId)).toBe(true);
        expect(testCorpus).toContain(`[${"control"}:${propId}]`);
      }
    }
    expect(
      typeof proofRaw === "object" &&
        proofRaw !== null &&
        "change" in proofRaw &&
        proofRaw.change === "b15-s1" &&
        "domain" in proofRaw &&
        typeof proofRaw.domain === "object" &&
        proofRaw.domain !== null &&
        "context" in proofRaw.domain &&
        proofRaw.domain.context === "Nech" &&
        "controls" in proofRaw.domain &&
        typeof proofRaw.domain.controls === "object" &&
        proofRaw.domain.controls !== null &&
        "criteria" in proofRaw.domain.controls &&
        Array.isArray(proofRaw.domain.controls.criteria) &&
        proofRaw.domain.controls.criteria.length === planCriteria.size &&
        "model" in proofRaw &&
        typeof proofRaw.model === "object" &&
        proofRaw.model !== null &&
        "module" in proofRaw.model &&
        typeof proofRaw.model.module === "string" &&
        existsSync(join(REPO_ROOT, proofRaw.model.module)) &&
        "config" in proofRaw.model &&
        typeof proofRaw.model.config === "string" &&
        existsSync(join(REPO_ROOT, proofRaw.model.config)) &&
        "invariants" in proofRaw.model &&
        Array.isArray(proofRaw.model.invariants) &&
        proofRaw.model.invariants.length === 39 &&
        "negative" in proofRaw &&
        Array.isArray(proofRaw.negative) &&
        proofRaw.negative.length === 47,
    ).toBe(true);

    if (
      typeof proofRaw === "object" &&
      proofRaw !== null &&
      "category" in proofRaw &&
      typeof proofRaw.category === "object" &&
      proofRaw.category !== null
    ) {
      const objects =
        "objects" in proofRaw.category &&
        Array.isArray(proofRaw.category.objects)
          ? proofRaw.category.objects
          : [];
      const arrows =
        "arrows" in proofRaw.category && Array.isArray(proofRaw.category.arrows)
          ? proofRaw.category.arrows
          : [];
      for (const item of [...objects, ...arrows]) {
        if (
          typeof item === "object" &&
          item !== null &&
          "link" in item &&
          typeof item.link === "object" &&
          item.link !== null &&
          "path" in item.link &&
          typeof item.link.path === "string" &&
          "symbol" in item.link &&
          typeof item.link.symbol === "string"
        ) {
          const source = readFileSync(join(REPO_ROOT, item.link.path), "utf8");
          expect(source).toContain(item.link.symbol);
        }
      }
    }
  });
});
