import { NECH_MCP_PROMPT_METADATA } from "@nech/contracts";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { NECH_MCP_PROMPTS, resolveMcpPrompt } from "@nech/domain";
import { parseSync } from "oxc-parser";
import { NECH_MCP_PROMPT_GUIDES } from "../apps/web/src/lib/agent-guides";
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

  test("[control:spec-trace-valid] app-redesign-b04 spec-links matrix, ChangeProof, and formal/ChatPlace reference existing files, all 7 criteria, 5 invariants, 4 negatives, and real exported symbols", () => {
    const planPath = "docs/plans/app-redesign/B04.md";
    const linksPath = ".astack/app-redesign-b04-links.json";
    const proofPath = ".astack/archive/app-redesign-b04.json";
    for (const path of [
      planPath,
      linksPath,
      proofPath,
      ".astack/archive/shareable-webmcp-links-s1.json",
      ".astack/archive/shareable-webmcp-links-s2.json",
      ".astack/archive/agent-identity.json",
      ".astack/archive/thread-drawer-refresh-race.json",
      ".astack/archive/mutation-cache-secrets.json",
      ".astack/archive/mcp-connection-metadata.json",
      ".astack/archive/oauth-cimd.json",
      ".astack/archive/workspace-urls-and-switching.json",
      ".astack/archive/nech-project-channel-agents-md.json",
      ".astack/archive/rich-message-presentation.json",
      ".astack/archive/message-sender-harness.json",
      ".astack/archive/marketing-landing.json",
      ".astack/archive/waiting-list-open.json",
      ".astack/archive/chat-experience-and-avatars.json",
      ".astack/archive/app-redesign-b01.json",
      ".astack/archive/app-redesign-b17.json",
      ".astack/archive/app-redesign-b13.json",
      ".astack/archive/deploy-smoke-docs-address.json",
      ".astack/archive/app-redesign-b17-guest-privacy.json",
      ".astack/archive/app-redesign-b18.json",
      ".astack/archive/standing-merge-authority.json",
      ".astack/archive/app-redesign-b02.json",
      ".astack/archive/default-handoff-scopes.json",
      ".astack/archive/home-back-history.json",
      ".astack/archive/app-redesign-b03.json",
      ".astack/archive/migration-resume-batches.json",
      ".astack/archive/agent-owner-access.json",
      ".astack/archive/expected-person.json",
      ".astack/archive/owner-exports.json",
      ".astack/archive/invite-and-sign-out.json",
      ".astack/archive/agent-owner-change.json",
      ".astack/archive/public-pages-for-agents.json",
      ".astack/archive/access-rules.json",
      ".astack/archive/access-rules-follow-up.json",
      ".astack/archive/message-read-rule.json",
      ".astack/archive/page-frame-route.json",
      ".astack/archive/page-beside-layout.json",
      ".astack/archive/message-read-one-call.json",
      ".astack/archive/known-parameter-types.json",
      ".astack/archive/lists-beside-frame.json",
      ".astack/archive/repository-skills.json",
      ".astack/archive/mcp-tool-hints.json",
      ".astack/archive/guest-texts-and-words.json",
      ".astack/archive/app-redesign-b05.json",
      ".astack/archive/normal-apps-topics.json",
      ".astack/archive/browser-test-report.json",
      ".astack/archive/files-keep-and-clean.json",
      ".astack/archive/named-test-database.json",
      ".astack/archive/server-timing.json",
      ".astack/archive/encoded-address.json",
      ".astack/archive/file-places.json",
      ".astack/archive/lost-answer.json",
      ".astack/archive/mcp-ninth-ai.json",
      ".astack/archive/normal-apps-steps.json",
      ".astack/archive/normal-apps-names.json",
      ".astack/archive/draw-once.json",
      ".astack/archive/home-one-job.json",
      ".astack/archive/list-parts.json",
      ".astack/archive/temporary-objects.json",
      ".astack/archive/home-steps.json",
      ".astack/archive/app-redesign-b06.json",
      ".astack/archive/files-picture-in-chat.json",
      ".astack/archive/new-home.json",
      ".astack/archive/conversation-read-rules.json",
      ".astack/archive/pending-answers.json",
      ".astack/archive/scanner-stays-up.json",
      ".astack/archive/pending-messages.json",
      ".astack/archive/chat-field.json",
      ".astack/archive/chat-head.json",
      ".astack/archive/work-page.json",
      ".astack/archive/a-lost-page-says-so.json",
      ".astack/archive/nothing-goes-away-unasked.json",
      ".astack/archive/app-upload.json",
      ".astack/archive/ai-also-wrote.json",
      ".astack/archive/no-copy-of-a-text.json",
      ".astack/archive/file-receiver.json",
      ".astack/archive/one-page-refresh.json",
      ".astack/archive/picture-process-limits.json",
      ".astack/archive/true-public-pages.json",
      ".astack/archive/phone-tabs-and-chats.json",
      ".astack/archive/what-goes-out.json",
      ".astack/archive/one-file-address.json",
      ".astack/archive/held-files.json",
      ".astack/archive/back-shows-its-chat.json",
      ".astack/archive/guest-keeps-messages.json",
      ".astack/archive/guest-files.json",
      ".astack/archive/main-button.json",
      ".astack/archive/guest-way-back.json",
      ".astack/archive/deploy-needs-no-token.json",
      ".astack/archive/people-page.json",
      ".astack/archive/answer-becomes-fact.json",
      ".astack/archive/message-files.json",
      ".astack/archive/held-texts-on-home.json",
      ".astack/archive/early-text.json",
      ".astack/archive/guest-own-limit.json",
      ".astack/archive/one-bar.json",
      ".astack/archive/reply-is-answer.json",
      ".astack/archive/setup-asks-again.json",
    ]) {
      expect(existsSync(join(REPO_ROOT, path))).toBe(true);
    }
    expect(
      existsSync(
        join(REPO_ROOT, ".astack/proof/workspace-urls-and-switching.json"),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(REPO_ROOT, ".astack/proof/nech-project-channel-agents-md.json"),
      ),
    ).toBe(false);
    expect(
      existsSync(
        join(REPO_ROOT, ".astack/proof/rich-message-presentation.json"),
      ),
    ).toBe(false);
    expect(
      existsSync(join(REPO_ROOT, ".astack/proof/message-sender-harness.json")),
    ).toBe(false);
    expect(
      existsSync(join(REPO_ROOT, ".astack/proof/marketing-landing.json")),
    ).toBe(false);
    expect(
      existsSync(join(REPO_ROOT, ".astack/proof/waiting-list-open.json")),
    ).toBe(false);
    expect(existsSync(join(REPO_ROOT, "CLAUDE.md"))).toBe(false);
    const agentsMd = read("AGENTS.md");
    expect(agentsMd).toContain("## Nech project channel");
    expect(agentsMd).toContain("e94530b5-97c4-45e5-a347-5f0ef97ee280");
    expect(agentsMd).toContain("6b56fe1f-e4ea-4f24-9730-41afd8e958fe");

    const flyToml = read("infrastructure/fly/fly.toml");
    expect(flyToml).toMatch(/\[\[vm\]\]/);
    expect(flyToml).toMatch(/cpu_kind\s*=\s*"shared"/);
    expect(flyToml).toMatch(/cpus\s*=\s*2\b/);
    expect(flyToml).toMatch(/memory\s*=\s*"1gb"/);

    const plan = read(planPath);
    const criteria = [...plan.matchAll(/\[criterion:([A-Z0-9-]+)\]/g)]
      .map((match) => textValue(match[1]))
      .sort();
    expect(criteria).toHaveLength(7);
    expect(new Set(criteria).size).toBe(criteria.length);

    const matrix = record(JSON.parse(read(linksPath)));
    expect(matrix.version).toBe(1);
    expect(matrix.specs).toEqual([planPath]);
    const links = rows(matrix.links);
    expect(links.map((link) => textValue(link.criterion)).sort()).toEqual(
      criteria,
    );
    const linked = links.flatMap((link) => strings(link.controls));
    expect(new Set(linked).size).toBe(linked.length);

    const files = strings(matrix.tests);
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
      "b04-never-pass-unseen",
      "b04-monotone-position",
      "b04-outbox-order",
    ]);
    for (const prop of props) expect(linked).toContain(prop);

    const exemptions = rows(matrix.exemptions);
    expect(exemptions).toHaveLength(0);
    const exempt = exemptions.map((entry) => {
      const id = textValue(entry.control);
      expect(entry.kind).toBe("regression");
      const host = hosts.get(id);
      expect(host).toBeDefined();
      expect(entry.reason).toBe(
        `Preserves existing regression control in shared test file ${host}.`,
      );
      return id;
    });
    expect(new Set(exempt).size).toBe(exempt.length);
    expect([...hosts.keys()].sort()).toEqual([...linked, ...exempt].sort());

    const proof = record(JSON.parse(read(proofPath)));
    expect(proof.version).toBe(1);
    expect(proof.change).toBe("app-redesign-b04");
    expect(proof.base).toBe("e8c07600aa0d26c9788a7ac31ce053c7c41061d2");
    const domain = record(proof.domain);
    expect(domain.context).toBe("Communication");
    expect(domain.glossary).toBe("CONTEXT.md");
    expect(domain.plan).toBe(planPath);
    expect(domain.aggregate).toEqual({
      path: "apps/app/src/lib/read-position.ts",
      symbol: "ReadPositionFacts",
    });
    const controls = record(domain.controls);
    expect(controls.matrix).toBe(linksPath);
    expect(strings(controls.criteria).sort()).toEqual(criteria);

    const model = record(proof.model);
    expect(model.module).toBe("formal/ChatPlace.tla");
    expect(model.config).toBe("formal/ChatPlace.cfg");
    const module = read(textValue(model.module));
    const config = read(textValue(model.config));
    const invariants = strings(model.invariants);
    expect(invariants).toHaveLength(5);
    expect(invariants[0]).toBe("TypeOK");
    expect(new Set(invariants).size).toBe(invariants.length);
    const cfgInvariants = [...config.matchAll(/^INVARIANT\s+(\w+)$/gm)].map(
      (match) => textValue(match[1]),
    );
    expect(invariants).toEqual(cfgInvariants);
    const safety = invariants.filter((id) => id !== "TypeOK");
    expect(safety).toHaveLength(4);
    expect(
      rows(domain.invariants)
        .map((inv) => textValue(inv.modelRef))
        .sort(),
    ).toEqual([...safety].sort());

    const actions = new Set(
      [...module.matchAll(/^(\w+)(?:\([^)]*\))?\s*==/gm)].map((match) =>
        textValue(match[1]),
      ),
    );
    const negatives = rows(proof.negative);
    expect(negatives).toHaveLength(4);
    for (const requiredAction of [
      "MessageArrives",
      "RefreshPage",
      "LookAt",
      "ReloadPage",
      "SavePosition",
      "WriteText",
      "SendText",
      "FailText",
      "RetryText",
    ]) {
      expect(actions.has(requiredAction)).toBe(true);
    }
    const defects = new Set<string>();
    for (const [index, item] of negatives.entries()) {
      expect(item.file).toBe(model.module);
      expect(actions.has(textValue(item.action))).toBe(true);
      const original = textValue(item.original);
      expect(original.length).toBeGreaterThan(0);
      expect(module.split(original).length - 1).toBe(1);
      const expected = record(item.expect);
      expect(expected.kind).toBe("invariant");
      const name = textValue(expected.name);
      defects.add(name);
      const id = "N" + String(index + 1).padStart(2, "0");
      expect(textValue(item.defect).startsWith(id + ": ")).toBe(true);
    }
    expect([...defects].sort()).toEqual([...safety].sort());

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
    checkExport(record(domain.aggregate));

    const relation = rows(record(proof.abstraction).relation);
    expect(
      relation.map((row) => {
        const concrete = record(row.concrete);
        checkExport(concrete);
        const action = textValue(row.modelAction);
        expect(actions.has(action)).toBe(true);
        return {
          modelAction: action,
          path: textValue(concrete.path),
          symbol: textValue(concrete.symbol),
        };
      }),
    ).toEqual([
      {
        modelAction: "LookAt",
        path: "apps/app/src/lib/read-position.ts",
        symbol: "resolveSeenSample",
      },
      {
        modelAction: "SavePosition",
        path: "apps/app/src/lib/read-position.ts",
        symbol: "resolveReadPosition",
      },
      {
        modelAction: "FailText",
        path: "apps/app/src/lib/outbox.ts",
        symbol: "reduceOutbox",
      },
      {
        modelAction: "SendText",
        path: "apps/app/src/lib/chat-memory.ts",
        symbol: "createChatMemory",
      },
    ]);

    for (const path of [
      "apps/app/src/components/dialogs/workspace-invites-dialog.tsx",
      "apps/app/src/components/memory/memory-editor.tsx",
    ]) {
      const source = read(path);
      expect(source).toContain("EPHEMERAL_MUTATION_OPTIONS");
      expect(source).toContain("beginEphemeralMutation(");
      expect(source).toContain("consumeEphemeralMutation(");
      expect(source).toContain("settleEphemeralMutation(");
    }
    const invitesDialogSource = read(
      "apps/app/src/components/dialogs/workspace-invites-dialog.tsx",
    );
    expect(invitesDialogSource).toContain("receiveIssuedInviteLink(");
    expect(invitesDialogSource).toContain("closeInviteSecretSession");

    const threadDrawerSource = read(
      "apps/app/src/components/thread-drawer.tsx",
    );
    expect(threadDrawerSource).toContain("planThreadRefreshFetch(");
    expect(threadDrawerSource).toContain("requestThreadDrain(");
    expect(threadDrawerSource).toContain("commitThreadRefreshProgress(");

    const useGuestSessionSource = read(
      "apps/app/src/components/guest/use-guest-session.ts",
    );
    expect(useGuestSessionSource).toContain("evaluateGuestSessionTransition(");
    expect(useGuestSessionSource).toContain("resolveGuestThreadTarget(");
    const messagesPanelSource = read(
      "apps/app/src/components/guest/guest-messages-panel.tsx",
    );
    expect(messagesPanelSource).toContain("resolveGuestThreadTarget(");
    const webMcpGuestSource = read("apps/app/src/lib/webmcp-guest.ts");
    expect(webMcpGuestSource).toContain("resolveGuestThreadTarget(");
    expect(webMcpGuestSource).toContain("evaluateWebMcpWriteDecision(");
  });

  test("F4 regression: apps/web NECH_MCP_PROMPT_GUIDES matches live NECH_MCP_PROMPTS names, arguments, and cited tools", () => {
    expect(NECH_MCP_PROMPT_METADATA).toHaveLength(5);
    expect(NECH_MCP_PROMPTS).toEqual(NECH_MCP_PROMPT_METADATA);
    expect(NECH_MCP_PROMPT_GUIDES.map((p) => p.name)).toEqual(
      NECH_MCP_PROMPTS.map((p) => p.name),
    );
    for (const domainPrompt of NECH_MCP_PROMPTS) {
      const docsPrompt = NECH_MCP_PROMPT_GUIDES.find(
        (item) => item.name === domainPrompt.name,
      );
      expect(docsPrompt).toBeDefined();
      expect(docsPrompt?.arguments.map((arg) => arg.name)).toEqual(
        domainPrompt.arguments.map((arg) => arg.name),
      );
      const resolved = resolveMcpPrompt({
        principalKind: "agent",
        name: domainPrompt.name,
        arguments: { channel: "launch", task: "Review" },
      });
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) continue;
      const renderedText = resolved.value.messages
        .map((m) => m.content.text)
        .join("\n");
      for (const citedTool of docsPrompt?.citedTools ?? []) {
        expect(renderedText).toContain(citedTool);
      }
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
