import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseSync } from "oxc-parser";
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

  test("[control:spec-trace-valid] [control:b20-proof-execution] B20 spec-links matrix and ChangeProof reference existing files, all 19 plan criteria, 57 invariants, 63 negatives, and real exported symbols while B19 brief is retired", () => {
    const programme = "docs/plans/nech-release-one";
    const planPath = `${programme}/B20.md`;
    const linksPath = ".astack/b20-s1-links.json";
    const proofPath = ".astack/proof/b20-s1.json";
    for (const path of [planPath, linksPath, proofPath]) {
      expect(existsSync(join(REPO_ROOT, path))).toBe(true);
    }
    for (const block of [14, 15, 16, 17, 18, 19]) {
      for (const path of [
        `${programme}/B${block}.md`,
        `.astack/proof/b${block}-s1.json`,
        `.astack/b${block}-s1-links.json`,
      ]) {
        expect(existsSync(join(REPO_ROOT, path))).toBe(false);
      }
    }

    const milestones = read(`${programme}/index.md`).split(/^### /m);
    const m5 = milestones.find((text) => text.startsWith("M5 ")) ?? "";
    const m6 = milestones.find((text) => text.startsWith("M6 ")) ?? "";
    const m7 = milestones.find((text) => text.startsWith("M7 ")) ?? "";
    expect(m5).toMatch(/^State\. exited$/m);
    expect(m5).not.toMatch(/^Blocks\.|B16\.md/m);
    expect(m6).toMatch(/^State\. exited$/m);
    expect(m6).not.toMatch(/^Blocks\.|B18\.md/m);
    expect(m7).toMatch(/^- B19 .*Brief\. done\.$/m);
    expect(m7).toMatch(/^- B20 .*Brief\. done\.$/m);
    expect(m7).toMatch(/^- B21 .*Brief\. B21\.md\.$/m);

    const plan = read(planPath);
    const criteria = [...plan.matchAll(/\[criterion:(B20-[A-Z0-9-]+)\]/g)]
      .map((match) => textValue(match[1]))
      .sort();
    expect(criteria).toHaveLength(19);
    expect(new Set(criteria).size).toBe(criteria.length);

    const matrix = record(JSON.parse(read(linksPath)));
    expect(matrix.version).toBe(1);
    expect(matrix.specs).toEqual([planPath]);
    const links = rows(matrix.links);
    expect(links.map((link) => textValue(link.criterion)).sort()).toEqual(
      criteria,
    );
    const linked = links.flatMap((link) => strings(link.controls));
    expect(linked).toHaveLength(33);
    expect(new Set(linked).size).toBe(linked.length);

    const files = strings(matrix.tests);
    expect(files).toHaveLength(22);
    expect(new Set(files).size).toBe(files.length);
    const hosts = new Map<string, string>();
    for (const file of files) {
      const ids = [...read(file).matchAll(/\[(?:control):([^\]\n]*)\]/g)].map(
        (match) => textValue(match[1]),
      );
      expect(ids.some((id) => linked.includes(id))).toBe(true);
      for (const id of ids) {
        if (hosts.has(id))
          throw new Error(`Duplicate control ${id} in ${file}`);
        hosts.set(id, file);
      }
    }

    const props = [...plan.matchAll(/check:\s*prop\s+([\w.-]+)/g)].map(
      (match) => textValue(match[1]),
    );
    expect(props).toEqual([
      "b20-adapter-auth",
      "b20-link-code",
      "b20-reply-token",
      "b20-adapter-lease",
      "b20-a2a-task-map",
    ]);
    for (const prop of props) expect(linked).toContain(prop);

    const exemptions = rows(matrix.exemptions);
    expect(exemptions).toHaveLength(5);
    const exempt = exemptions.map((entry) => {
      const id = textValue(entry.control);
      expect(entry.kind).toBe("regression");
      expect(hosts.get(id)).toBe("tests/gates.test.ts");
      expect(entry.reason).toBe(
        "Preserves existing regression control in shared test file tests/gates.test.ts.",
      );
      return id;
    });
    expect(exempt.sort()).toEqual([
      "ci-workflow-least-privilege",
      "gates-run-all-legs",
      "spec-trace-valid",
      "web-ci-gate",
      "web-e2e-lifecycle",
    ]);
    expect([...hosts.keys()].sort()).toEqual([...linked, ...exempt].sort());

    const proof = record(JSON.parse(read(proofPath)));
    expect(proof.version).toBe(1);
    expect(proof.change).toBe("b20-s1");
    expect(proof.base).toBe("68666d223a1de8e8b5337ce0570026aecca3c844");
    const domain = record(proof.domain);
    expect(domain.context).toBe("Nech");
    expect(domain.glossary).toBe("CONTEXT.md");
    expect(domain.aggregate).toEqual({
      path: "packages/domain/src/adapters.ts",
      symbol: "AdapterDeliveryState",
    });
    const controls = record(domain.controls);
    expect(controls.matrix).toBe(linksPath);
    expect(strings(controls.criteria).sort()).toEqual(criteria);

    const model = record(proof.model);
    expect(model.module).toBe("formal/B20Adapters.tla");
    expect(model.config).toBe("formal/B20Adapters.cfg");
    const module = read(textValue(model.module));
    const config = read(textValue(model.config));
    expect(createHash("sha256").update(module).digest("hex")).toBe(
      "cdaffde7e251ad01dc3a6d52179627df7df00ef63dbe0481670b489641bd901b",
    );
    expect(createHash("sha256").update(config).digest("hex")).toBe(
      "f6a316bbc962a3c3068aef988021a7e00ac01e0534828b352964d1ec73d2b114",
    );
    const invariants = strings(model.invariants);
    expect(invariants).toHaveLength(57);
    expect(invariants[0]).toBe("TypeOK");
    expect(new Set(invariants).size).toBe(invariants.length);
    expect(invariants).toEqual(
      textValue(config.split("INVARIANTS")[1]).trim().split(/\s+/),
    );
    const safety = invariants.filter(
      (id) => id !== "TypeOK" && !id.startsWith("Witness"),
    );
    expect(safety).toHaveLength(34);
    safety.sort();
    expect(
      rows(domain.invariants)
        .map((inv) => textValue(inv.modelRef))
        .sort(),
    ).toEqual(safety);

    const negatives = rows(proof.negative);
    expect(negatives).toHaveLength(63);
    const defects = new Set<string>();
    const probes: string[] = [];
    for (const [index, item] of negatives.entries()) {
      expect(item.file).toBe(model.module);
      const expected = record(item.expect);
      expect(expected.kind).toBe("invariant");
      const name = textValue(expected.name);
      const probe = item.action === "Arm";
      expect(probe).toBe(index >= 41);
      if (probe) probes.push(name);
      else defects.add(name);
      const number = probe ? probes.length : index + 1;
      const id = (probe ? "W" : "N") + String(number).padStart(2, "0");
      expect(textValue(item.defect).startsWith(id + ": ")).toBe(true);
    }
    expect([...defects].sort()).toEqual(safety);
    expect(probes).toHaveLength(22);
    expect([...probes].sort()).toEqual(
      invariants.filter((name) => name.startsWith("Witness")).sort(),
    );

    const category = record(proof.category);
    expect(category.carrier).toEqual({ kind: "pure" });
    expect(category.composites).toEqual([
      { arrows: ["parseEmailCommand", "stripQuotedReply"], op: "o" },
      { arrows: ["toA2aTaskStatus", "toA2aTaskState"], op: "o" },
    ]);
    const laws = ["id-left", "id-right", "assoc"].map((law) => {
      const id = `b20-category-${law}`;
      expect(hosts.get(id)).toBe("tests/b20-category.test.ts");
      return { law, status: "witnessed", witness: `control:${id}` };
    });
    expect(category.laws).toEqual(laws);
    expect(category.typedWitness).toBe("tests/b20-category.test-d.ts");
    const typed = read(textValue(category.typedWitness));
    const objects = rows(category.objects);
    const arrows = rows(category.arrows);
    expect(objects).toHaveLength(6);
    expect(arrows).toHaveLength(4);
    const names = new Set(objects.map((item) => textValue(item.name)));
    expect(names.size).toBe(objects.length);
    expect(new Set(arrows.map((item) => textValue(item.name))).size).toBe(
      arrows.length,
    );
    for (const item of objects) {
      const link = record(item.link);
      expect(typed).toContain(textValue(link.symbol));
    }
    for (const arrow of arrows) {
      expect(names.has(textValue(arrow.from))).toBe(true);
      expect(names.has(textValue(arrow.to))).toBe(true);
      expect(arrow.effects).toEqual([]);
      expect(typed).toContain(textValue(arrow.name));
    }
    const declarations = new Map<string, Set<string>>();
    function checkExport(link: Readonly<Record<string, unknown>>) {
      const path = textValue(link.path);
      const symbol = textValue(link.symbol);
      if (!declarations.has(path)) {
        const parsed = parseSync(path, read(path));
        expect(parsed.errors).toEqual([]);
        const exported = new Set<string>();
        for (const node of parsed.program.body) {
          if (node.type !== "ExportNamedDeclaration") continue;
          const declaration = node.declaration;
          if (
            declaration?.type === "TSInterfaceDeclaration" ||
            declaration?.type === "TSTypeAliasDeclaration" ||
            declaration?.type === "FunctionDeclaration"
          ) {
            exported.add(textValue(declaration.id?.name));
          }
          if (declaration?.type === "TSInterfaceDeclaration") {
            for (const member of declaration.body.body) {
              if (
                member.type === "TSPropertySignature" &&
                member.key.type === "Identifier" &&
                member.typeAnnotation?.typeAnnotation.type === "TSFunctionType"
              )
                exported.add(member.key.name);
            }
          }
          if (declaration?.type === "VariableDeclaration") {
            for (const variable of declaration.declarations)
              if (variable.id.type === "Identifier")
                exported.add(variable.id.name);
          }
        }
        declarations.set(path, exported);
      }
      expect(declarations.get(path)?.has(symbol)).toBe(true);
    }
    for (const item of [
      ...objects,
      ...arrows,
      { name: "AdapterDeliveryState", link: domain.aggregate },
    ]) {
      const link = record(item.link);
      checkExport(link);
    }

    const relation = rows(record(proof.abstraction).relation);
    expect(relation).toHaveLength(28);
    const actions = new Set(
      [...module.matchAll(/^(\w+)(?:\([^)]*\))?\s*==/gm)].map((match) =>
        textValue(match[1]),
      ),
    );
    for (const row of relation) {
      const concrete = record(row.concrete);
      checkExport(concrete);
      const action = textValue(row.modelAction);
      expect(actions.has(action)).toBe(true);
    }
  });
});

function read(path: string): string {
  return readFileSync(join(REPO_ROOT, path), "utf8");
}

function record(value: unknown): Readonly<Record<string, unknown>> {
  const isRecord = (
    input: unknown,
  ): input is Readonly<Record<string, unknown>> =>
    typeof input === "object" && input !== null && !Array.isArray(input);
  if (!isRecord(value)) throw new Error("Expected a JSON object");
  return value;
}

function textValue(value: unknown): string {
  if (typeof value !== "string" || value.trim() === "")
    throw new Error("Expected nonempty text");
  return value;
}

function rows(value: unknown) {
  if (!Array.isArray(value)) throw new Error("Expected a list of records");
  return value.map(record);
}

function strings(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0)
    throw new Error("Expected a nonempty list of strings");
  return value.map(textValue);
}
