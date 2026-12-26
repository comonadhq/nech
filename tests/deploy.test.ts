import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  checkNpmVersionPublished,
  isAuthorizedDeployTrigger,
  planProductionDeploy,
  readChangedFilesSinceBase,
  resolveScannerDiffBase,
  SCANNER_LOOKS,
  shouldDeployDatabase,
  shouldDeployScanner,
  shouldPublishCli,
  verifyApiReadiness,
  verifyLiveHealthAndReadiness,
  verifyScanner,
} from "../tooling/deploy";
import { isRecord } from "@nech/runtime";
import { gitEnvironment } from "../tooling/git-environment";
import { ANNOUNCE_JOB } from "../tooling/index-now";

const REPO_ROOT = resolve(import.meta.dir, "..");
const VALID_SHA = "6d42260be57bc191862da1be71a6884dce0f1ace";

describe("production deploy planner and trigger authorization", () => {
  test("[control:cd-plan-logic] authorizes only main check-success pushes or main workflow_dispatch, gates scanner on diff or force, and gates CLI on unpublished semver", () => {
    expect(
      isAuthorizedDeployTrigger({
        eventName: "workflow_run",
        workflowName: "check",
        conclusion: "success",
        triggeringEvent: "push",
        headBranch: "main",
        headSha: VALID_SHA,
      }),
    ).toEqual({ authorized: true, sha: VALID_SHA });

    expect(
      isAuthorizedDeployTrigger({
        eventName: "workflow_dispatch",
        refName: "main",
        sha: VALID_SHA,
      }),
    ).toEqual({ authorized: true, sha: VALID_SHA });

    for (const denied of [
      {
        eventName: "workflow_run" as const,
        workflowName: "check",
        conclusion: "failure",
        triggeringEvent: "push",
        headBranch: "main",
        headSha: VALID_SHA,
      },
      {
        eventName: "workflow_run" as const,
        workflowName: "check",
        conclusion: "success",
        triggeringEvent: "pull_request",
        headBranch: "main",
        headSha: VALID_SHA,
      },
      {
        eventName: "workflow_run" as const,
        workflowName: "check",
        conclusion: "success",
        triggeringEvent: "push",
        headBranch: "feature/x",
        headSha: VALID_SHA,
      },
      {
        eventName: "workflow_run" as const,
        workflowName: "other",
        conclusion: "success",
        triggeringEvent: "push",
        headBranch: "main",
        headSha: VALID_SHA,
      },
      {
        eventName: "workflow_run" as const,
        workflowName: "check",
        conclusion: "success",
        triggeringEvent: "push",
        headBranch: "main",
        headSha: "not-a-sha",
      },
      {
        eventName: "workflow_dispatch" as const,
        refName: "cocode/branch",
        sha: VALID_SHA,
      },
      { eventName: "other" as const },
    ]) {
      const plan = planProductionDeploy({
        trigger: denied,
        changedFiles: ["infrastructure/scanner/server.ts"],
        forceScanner: true,
        skipMigrations: false,
        enableCliPublish: true,
        cliVersion: "0.2.0",
        cliVersionPublished: false,
      });
      expect(plan.authorized).toBe(false);
      expect(plan.sha).toBeNull();
      expect(plan.deployDb).toBe(false);
      expect(plan.deployScanner).toBe(false);
      expect(plan.deployApi).toBe(false);
      expect(plan.deployWorker).toBe(false);
      expect(plan.deployApp).toBe(false);
      expect(plan.deployWeb).toBe(false);
      expect(plan.publishCli).toBe(false);
    }

    expect(
      shouldDeployDatabase({
        trigger: {
          eventName: "workflow_run",
          workflowName: "check",
          conclusion: "success",
          triggeringEvent: "push",
          headBranch: "main",
          headSha: VALID_SHA,
        },
        skipMigrations: true,
      }),
    ).toBe(true);
    expect(
      shouldDeployDatabase({
        trigger: {
          eventName: "workflow_dispatch",
          refName: "main",
          sha: VALID_SHA,
        },
        skipMigrations: true,
      }),
    ).toBe(false);
    expect(
      shouldDeployDatabase({
        trigger: {
          eventName: "workflow_dispatch",
          refName: "main",
          sha: VALID_SHA,
        },
        skipMigrations: false,
      }),
    ).toBe(true);

    expect(
      shouldDeployScanner({
        changedFiles: ["apps/app/src/page.tsx"],
        forceScanner: false,
      }),
    ).toBe(false);
    expect(
      shouldDeployScanner({
        changedFiles: ["infrastructure/scanner/Dockerfile"],
        forceScanner: false,
      }),
    ).toBe(true);
    expect(
      shouldDeployScanner({
        changedFiles: ["apps/app/src/page.tsx"],
        forceScanner: true,
      }),
    ).toBe(true);
    expect(
      shouldDeployScanner({
        changedFiles: null,
        forceScanner: false,
      }),
    ).toBe(true);

    expect(resolveScannerDiffBase(VALID_SHA)).toBe(VALID_SHA);
    expect(resolveScannerDiffBase(`deploy ${VALID_SHA}`)).toBe(VALID_SHA);
    expect(resolveScannerDiffBase("deploy skipped")).toBeNull();
    expect(resolveScannerDiffBase("")).toBeNull();
    expect(resolveScannerDiffBase(undefined)).toBeNull();

    const tempRepo = mkdtempSync(join(tmpdir(), "nech-deploy-diff-"));
    try {
      const git = (...args: string[]): string =>
        execFileSync("git", args, {
          cwd: tempRepo,
          encoding: "utf8",
          env: {
            ...gitEnvironment(),
            GIT_AUTHOR_NAME: "Test",
            GIT_AUTHOR_EMAIL: "test@example.com",
            GIT_COMMITTER_NAME: "Test",
            GIT_COMMITTER_EMAIL: "test@example.com",
          },
        }).trim();
      git("init", "-b", "main");
      writeFileSync(join(tempRepo, "README.md"), "base\n", "utf8");
      git("add", ".");
      git("commit", "-m", "base");
      const baseSha = git("rev-parse", "HEAD");

      mkdirSync(join(tempRepo, "infrastructure", "scanner"), {
        recursive: true,
      });
      writeFileSync(
        join(tempRepo, "infrastructure", "scanner", "server.ts"),
        "export const v = 1;\n",
        "utf8",
      );
      git("add", ".");
      git("commit", "-m", "scanner change");
      const scannerSha = git("rev-parse", "HEAD");

      writeFileSync(join(tempRepo, "README.md"), "web change\n", "utf8");
      git("add", ".");
      git("commit", "-m", "docs follow-up");

      const multiCommitFiles = readChangedFilesSinceBase(tempRepo, baseSha);
      expect(multiCommitFiles).toContain("infrastructure/scanner/server.ts");
      expect(
        shouldDeployScanner({
          changedFiles: multiCommitFiles,
          forceScanner: false,
        }),
      ).toBe(true);

      const postScannerFiles = readChangedFilesSinceBase(tempRepo, scannerSha);
      expect(postScannerFiles).toEqual(["README.md"]);
      expect(
        shouldDeployScanner({
          changedFiles: postScannerFiles,
          forceScanner: false,
        }),
      ).toBe(false);

      const preRenameSha = git("rev-parse", "HEAD");
      mkdirSync(join(tempRepo, "docs"), { recursive: true });
      git("mv", "infrastructure/scanner/server.ts", "docs/server.ts");
      git("commit", "-m", "move scanner file out");
      const movedFiles = readChangedFilesSinceBase(tempRepo, preRenameSha);
      expect(movedFiles).toContain("infrastructure/scanner/server.ts");
      expect(
        shouldDeployScanner({
          changedFiles: movedFiles,
          forceScanner: false,
        }),
      ).toBe(true);

      expect(readChangedFilesSinceBase(tempRepo, "")).toBeNull();
      expect(
        readChangedFilesSinceBase(
          tempRepo,
          "0000000000000000000000000000000000000000",
        ),
      ).toBeNull();
    } finally {
      rmSync(tempRepo, { recursive: true, force: true });
    }

    const nonGitDir = mkdtempSync(join(tmpdir(), "nech-deploy-nogit-"));
    try {
      expect(readChangedFilesSinceBase(nonGitDir, VALID_SHA)).toBeNull();
    } finally {
      rmSync(nonGitDir, { recursive: true, force: true });
    }

    expect(
      shouldPublishCli({
        enabled: true,
        version: "0.2.0",
        alreadyPublished: false,
      }),
    ).toBe(true);
    expect(
      shouldPublishCli({
        enabled: true,
        version: "0.1.0",
        alreadyPublished: true,
      }),
    ).toBe(false);
    expect(
      shouldPublishCli({
        enabled: false,
        version: "0.2.0",
        alreadyPublished: false,
      }),
    ).toBe(false);
    expect(
      shouldPublishCli({
        enabled: true,
        version: "not-semver",
        alreadyPublished: false,
      }),
    ).toBe(false);

    const normalMainPlan = planProductionDeploy({
      trigger: {
        eventName: "workflow_run",
        workflowName: "check",
        conclusion: "success",
        triggeringEvent: "push",
        headBranch: "main",
        headSha: VALID_SHA,
      },
      changedFiles: ["apps/api/src/main.ts"],
      forceScanner: false,
      skipMigrations: false,
      enableCliPublish: true,
      cliVersion: "0.1.0",
      cliVersionPublished: true,
    });
    expect(normalMainPlan).toEqual({
      authorized: true,
      sha: VALID_SHA,
      reason: null,
      deployDb: true,
      deployScanner: false,
      deployApi: true,
      deployWorker: true,
      deployApp: true,
      deployWeb: true,
      publishCli: false,
      cliVersion: "0.1.0",
    });

    const mainSkipAttemptPlan = planProductionDeploy({
      trigger: {
        eventName: "workflow_run",
        workflowName: "check",
        conclusion: "success",
        triggeringEvent: "push",
        headBranch: "main",
        headSha: VALID_SHA,
      },
      changedFiles: ["apps/api/src/main.ts"],
      forceScanner: false,
      skipMigrations: true,
      enableCliPublish: true,
      cliVersion: "0.1.0",
      cliVersionPublished: true,
    });
    expect(mainSkipAttemptPlan.deployDb).toBe(true);

    const fullForcePlan = planProductionDeploy({
      trigger: {
        eventName: "workflow_dispatch",
        refName: "main",
        sha: VALID_SHA,
      },
      changedFiles: [],
      forceScanner: true,
      skipMigrations: true,
      enableCliPublish: true,
      cliVersion: "0.2.0",
      cliVersionPublished: false,
    });
    expect(fullForcePlan.deployDb).toBe(false);
    expect(fullForcePlan.deployScanner).toBe(true);
    expect(fullForcePlan.publishCli).toBe(true);
  });
});

describe("deploy workflow security and rollout ordering", () => {
  test("[control:cd-workflow-security] pins every action SHA and CLI version, locks secrets to production env, serializes runs, and preserves rollout order", () => {
    const deployYml = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "deploy.yml"),
      "utf8",
    );
    const checkYml = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "check.yml"),
      "utf8",
    );

    expect(checkYml).not.toMatch(/\$\{\{\s*secrets\./);

    expect(deployYml).toContain("workflow_run:");
    expect(deployYml).toContain('workflows: ["check"]');
    expect(deployYml).toContain("workflow_dispatch:");
    expect(deployYml).not.toContain("pull_request");
    expect(deployYml).toContain("'deploy-production'");
    expect(deployYml).toContain("format('deploy-skipped-{0}', github.run_id)");
    expect(deployYml).toContain("cancel-in-progress: false");
    expect(deployYml).toMatch(/^permissions:\s*\n\s*contents:\s*read/m);

    const usesMatches = [...deployYml.matchAll(/uses:\s*([^\s#]+)/g)].map(
      (match) => match[1] ?? "",
    );
    expect(usesMatches.length).toBeGreaterThanOrEqual(15);
    for (const actionRef of usesMatches) {
      expect(actionRef).toMatch(/^[^@]+@[0-9a-f]{40}$/);
    }
    expect(deployYml).not.toContain("@latest");

    expect(deployYml).toContain('version: "3.7.0"');
    expect(deployYml).toContain('version: "0.5.38"');
    expect(deployYml).toContain("trigger.dev@4.9.1");
    expect(deployYml).toContain("vercel@54.14.2");
    expect(deployYml).toContain("FLY_API_TOKEN_API");
    expect(deployYml).toContain("FLY_API_TOKEN_SCANNER");
    expect(deployYml).toContain("npm publish --provenance --access public");
    expect(deployYml).toContain("bun tooling/release-smoke.ts");
    expect(deployYml).toContain('--docs "${NECH_WEB_ORIGIN}"');
    expect(deployYml).not.toContain("NECH_DOCS_ORIGIN");
    expect(deployYml).toContain("bun tooling/deploy.ts verify-api");
    expect(deployYml).toContain("bun tooling/deploy.ts verify");

    const parsed: unknown = Bun.YAML.parse(deployYml);
    expect(typeof parsed).toBe("object");
    expect(parsed).not.toBeNull();
    const jobsObj =
      typeof parsed === "object" &&
      parsed !== null &&
      "jobs" in parsed &&
      typeof parsed.jobs === "object" &&
      parsed.jobs !== null
        ? parsed.jobs
        : undefined;
    expect(jobsObj).toBeDefined();
    const jobs = new Map<
      string,
      { readonly needs: readonly string[]; readonly ifExpr: string }
    >();
    if (jobsObj !== undefined) {
      for (const [name, def] of Object.entries(jobsObj)) {
        const rawNeeds =
          typeof def === "object" && def !== null && "needs" in def
            ? def.needs
            : [];
        const needs = Array.isArray(rawNeeds)
          ? rawNeeds.filter((item): item is string => typeof item === "string")
          : typeof rawNeeds === "string"
            ? [rawNeeds]
            : [];
        const ifExpr =
          typeof def === "object" &&
          def !== null &&
          "if" in def &&
          typeof def.if === "string"
            ? def.if
            : "";
        jobs.set(name, { needs, ifExpr });
      }
    }
    const skippableJobs = new Set([
      "db-migrate",
      "deploy-scanner",
      "publish-cli",
    ]);
    const hasSkippableAncestor = (jobName: string): boolean => {
      const visited = new Set<string>();
      const stack = [...(jobs.get(jobName)?.needs ?? [])];
      while (stack.length > 0) {
        const cur = stack.pop();
        if (cur === undefined || visited.has(cur)) continue;
        visited.add(cur);
        if (skippableJobs.has(cur)) return true;
        for (const parent of jobs.get(cur)?.needs ?? []) {
          stack.push(parent);
        }
      }
      return false;
    };
    for (const [jobName, meta] of jobs.entries()) {
      if (hasSkippableAncestor(jobName)) {
        expect(meta.ifExpr).toContain("always()");
        expect(meta.ifExpr).toContain("!cancelled()");
        expect(meta.ifExpr).toContain("needs.prepare.result == 'success'");
      }
    }
    expect(jobs.get("deploy-api")?.ifExpr).toContain(
      "(needs.db-migrate.result == 'success' || needs.db-migrate.result == 'skipped')",
    );
    expect(jobs.get("deploy-api")?.ifExpr).toContain(
      "(needs.deploy-scanner.result == 'success' || needs.deploy-scanner.result == 'skipped')",
    );
    expect(jobs.get("deploy-worker")?.ifExpr).toContain(
      "needs.deploy-api.result == 'success'",
    );
    expect(jobs.get("deploy-worker")?.ifExpr).not.toContain(
      "needs.deploy-api.result == 'skipped'",
    );
    expect(jobs.get("smoke")?.ifExpr).toContain(
      "(needs.publish-cli.result == 'success' || needs.publish-cli.result == 'skipped')",
    );
    const jobSections = deployYml.split(/\n  (?=[a-z0-9-]+:\n)/).slice(1);
    expect(jobSections).toHaveLength(10);
    const byName = new Map<string, string>();
    for (const section of jobSections) {
      const name = section.split(":", 1)[0] ?? "";
      byName.set(name, section.replace(/\s+/g, " "));
      if (section.includes("secrets.")) {
        expect(section).toContain("environment: production");
      }
    }

    expect(byName.get("prepare")).not.toContain("secrets.");
    expect(byName.get("prepare")).toContain("fetch-depth: 0");
    expect(byName.get("prepare")).toContain("actions: read");
    expect(byName.get("prepare")).toContain("LAST_DEPLOYED_SHA");
    expect(byName.get("prepare")).toContain(
      "github.event.workflow_run.head_repository.full_name == github.repository",
    );
    expect(deployYml).toContain("run-name:");
    expect(deployYml).not.toContain("fetch-depth: 2");
    expect(byName.get("db-migrate")).toContain("needs: [prepare]");
    expect(byName.get("deploy-scanner")).toContain("needs: [prepare]");
    expect(byName.get("deploy-api")).toContain(
      "needs: [prepare, db-migrate, deploy-scanner]",
    );
    expect(byName.get("deploy-worker")).toContain(
      "needs: [prepare, db-migrate, deploy-api]",
    );
    expect(byName.get("deploy-app")).toContain("needs: [prepare, deploy-api]");
    expect(byName.get("deploy-web")).toContain("needs: [prepare, deploy-api]");
    expect(byName.get("publish-cli")).toContain("needs: [prepare, deploy-api]");
    expect(byName.get("publish-cli")).toContain("id-token: write");
    expect(byName.get("smoke")).toContain(
      "needs: [prepare, deploy-api, deploy-worker, deploy-app, deploy-web, publish-cli]",
    );

    const cliPkg: unknown = JSON.parse(
      readFileSync(
        join(REPO_ROOT, "packages", "sdk", "cli", "package.json"),
        "utf8",
      ),
    );
    expect(cliPkg).toMatchObject({
      repository: {
        type: "git",
        url: "git+https://github.com/comonadhq/nech.git",
        directory: "packages/sdk/cli",
      },
    });
  });
});

describe("[control:cd-database-address] the job that brings the migrations to the database", () => {
  const workflow: unknown = Bun.YAML.parse(
    readFileSync(join(REPO_ROOT, ".github", "workflows", "deploy.yml"), "utf8"),
  );
  const jobs =
    isRecord(workflow) && isRecord(workflow.jobs) ? workflow.jobs : {};
  const job = jobs["db-migrate"];
  if (!isRecord(job) || !Array.isArray(job.steps))
    throw new Error("The workflow has no job db-migrate with steps");
  const push = job.steps
    .filter(isRecord)
    .find(({ name }) => name === "Push Supabase database migrations");
  if (push === undefined || typeof push.run !== "string")
    throw new Error("The job db-migrate has no command");
  const command = push.run;

  function run(settings: Readonly<Record<string, string>>) {
    const folder = mkdtempSync(join(tmpdir(), "nech-db-migrate-"));
    try {
      const seen = join(folder, "arguments");
      writeFileSync(
        join(folder, "supabase"),
        `#!/bin/bash\nprintf '%s\\n' "$@" > "${seen}"\n`,
        { mode: 0o755 },
      );
      const result = Bun.spawnSync(["bash", "-e", "-c", command], {
        env: { PATH: `${folder}:${process.env.PATH ?? ""}`, ...settings },
      });
      return {
        exitCode: result.exitCode,
        log: result.stdout.toString(),
        arguments: existsSync(seen)
          ? readFileSync(seen, "utf8").trimEnd().split("\n")
          : [],
      };
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  }

  test("it asks the pooler with the password of the database, and needs no token of a person", () => {
    expect(push.env).toEqual({
      SUPABASE_DB_PASSWORD: "${{ secrets.SUPABASE_DB_PASSWORD }}",
      SUPABASE_POOLER_HOST: "${{ vars.SUPABASE_POOLER_HOST }}",
      SUPABASE_PROJECT_REF: "${{ vars.SUPABASE_PROJECT_REF }}",
    });
    const result = run({
      SUPABASE_DB_PASSWORD: "a/b@c:d?e#f%g h&i$j",
      SUPABASE_POOLER_HOST: "pooler.example",
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
    });
    expect(result.exitCode).toBe(0);
    expect(result.arguments).toEqual([
      "db",
      "push",
      "--workdir",
      "packages/supabase",
      "--remote",
      "postgresql://postgres.abcdefghijklmnopqrst:a%2Fb%40c%3Ad%3Fe%23f%25g%20h%26i%24j@pooler.example:5432/postgres?sslmode=require",
      "--yes",
    ]);
  });

  test("the public log hides the encoded password before the CLI starts, and has no other text", () => {
    const result = run({
      SUPABASE_DB_PASSWORD: "a/b",
      SUPABASE_POOLER_HOST: "pooler.example",
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
    });
    expect(result.log).toBe("::add-mask::a%2Fb\n");
  });

  test.each([
    "SUPABASE_DB_PASSWORD",
    "SUPABASE_POOLER_HOST",
    "SUPABASE_PROJECT_REF",
  ])("it stops before the CLI starts when %s is empty", (missing) => {
    const result = run({
      SUPABASE_DB_PASSWORD: "a",
      SUPABASE_POOLER_HOST: "pooler.example",
      SUPABASE_PROJECT_REF: "abcdefghijklmnopqrst",
      [missing]: "",
    });
    expect(result.exitCode).not.toBe(0);
    expect(result.arguments).toEqual([]);
  });
});

describe("[control:public-index-job] the job that tells IndexNow about a deploy", () => {
  const deployYml = readFileSync(
    join(REPO_ROOT, ".github", "workflows", "deploy.yml"),
    "utf8",
  );
  const workflow: unknown = Bun.YAML.parse(deployYml);
  const jobs =
    isRecord(workflow) && isRecord(workflow.jobs) ? workflow.jobs : {};
  const job = jobs[ANNOUNCE_JOB];
  if (!isRecord(job) || !Array.isArray(job.steps))
    throw new Error(`The workflow has no job ${ANNOUNCE_JOB} with steps`);
  const steps = job.steps.filter(isRecord);
  const commands = steps.flatMap(({ run }) =>
    typeof run === "string" ? [run] : [],
  );

  test("it runs only after a green smoke test, on the commit that is live, and no job waits for it", () => {
    expect(job.needs).toEqual(["prepare", "smoke"]);
    expect(job.if).toContain("needs.smoke.result == 'success'");
    expect(job.if).not.toContain("needs.smoke.result == 'skipped'");
    expect(steps[0]?.with).toEqual({
      ref: "${{ needs.prepare.outputs.sha }}",
      "fetch-depth": 0,
      "persist-credentials": false,
    });
    for (const other of Object.values(jobs))
      if (isRecord(other))
        expect(other.needs ?? []).not.toContain(ANNOUNCE_JOB);
  });

  test("a red or slow announcement leaves the deploy green, so it stays the last successful deploy", () => {
    expect(job["continue-on-error"]).toBe(true);
    const minutes = steps.map((step) => Number(step["timeout-minutes"]));
    const total = minutes.reduce((sum, minute) => sum + minute, 0);
    expect(total).toBeLessThan(Number(job["timeout-minutes"]));
    expect(Number(job["timeout-minutes"])).toBeLessThanOrEqual(10);
  });

  test("it reads the repository and the runs, has no secret and puts no expression in a shell command", () => {
    expect(job.permissions).toEqual({ contents: "read", actions: "read" });
    expect(job.name).toBeUndefined();
    expect(job.environment).toBeUndefined();
    expect(JSON.stringify(job)).not.toMatch(/secrets\.|vars\.|inputs\./);
    expect(commands).toEqual([
      "bun install --frozen-lockfile",
      "bun tooling/index-now.ts --endpoint https://api.indexnow.org/indexnow",
    ]);
  });
});

describe("live health, readiness, npm registry, and runbook checks", () => {
  test("[control:cd-live-verify] verifies healthy probes, rejects degraded services, and fails closed on npm errors", async () => {
    const mockFetch = async (input: string | URL): Promise<Response> => {
      const url = input.toString();
      if (url === "https://api.nech.ai/health") {
        return Response.json({ ok: true }, { status: 200 });
      }
      if (url === "https://api.nech.ai/ready") {
        return Response.json(
          {
            ok: true,
            checks: {
              db: true,
              realtime: true,
              storage: true,
              draining: false,
            },
          },
          { status: 200 },
        );
      }
      if (url === "https://app.nech.ai/api/health") {
        return Response.json({ ok: true }, { status: 200 });
      }
      if (url === "https://app.nech.ai/api/ready") {
        return Response.json(
          { ok: true, checks: { api: true } },
          { status: 200 },
        );
      }
      if (url === "https://nech.ai/api/health") {
        return Response.json({ ok: true }, { status: 200 });
      }
      if (url === "https://nech.ai/api/ready") {
        return Response.json(
          { ok: true, checks: { reference: true } },
          { status: 200 },
        );
      }
      if (url === "https://nech-scanner.fly.dev/health") {
        return Response.json({ ok: true }, { status: 200 });
      }
      if (url === "https://registry.npmjs.org/%40nech%2Fcli/0.1.0") {
        return new Response("{}", { status: 200 });
      }
      if (url === "https://registry.npmjs.org/%40nech%2Fcli/0.2.0") {
        return new Response("{}", { status: 404 });
      }
      return new Response("{}", { status: 503 });
    };

    await verifyLiveHealthAndReadiness(
      {
        api: "https://api.nech.ai",
        app: "https://app.nech.ai",
        web: "https://nech.ai",
        scanner: "https://nech-scanner.fly.dev",
      },
      mockFetch,
    );

    await expect(
      verifyApiReadiness("https://api.nech.ai", async (input) => {
        if (input.toString().endsWith("/health")) {
          return Response.json({ ok: true }, { status: 200 });
        }
        return Response.json(
          {
            ok: true,
            checks: { db: true, realtime: true, storage: true, draining: true },
          },
          { status: 200 },
        );
      }),
    ).rejects.toThrow("service checks are not healthy");

    await expect(
      verifyApiReadiness("http://api.nech.ai", mockFetch),
    ).rejects.toThrow("Expected clean HTTPS origin");

    expect(await checkNpmVersionPublished("0.1.0", mockFetch)).toBe(true);
    expect(await checkNpmVersionPublished("0.2.0", mockFetch)).toBe(false);
    await expect(checkNpmVersionPublished("0.3.0", mockFetch)).rejects.toThrow(
      "HTTP 503",
    );
  });

  test("[control:cd-scanner-alarm] a release is red when the virus scanner stays down, and it waits while the scanner loads a new list", async () => {
    const answerWith = (statuses: readonly number[]) => {
      let looks = 0;
      return {
        fetch: async () => {
          const status = statuses[Math.min(looks, statuses.length - 1)] ?? 503;
          looks += 1;
          return Response.json({ ok: status === 200 }, { status });
        },
        countLooks: () => looks,
      };
    };
    const noWait = async () => {};
    const origin = "https://nech-scanner.fly.dev";

    const busy = answerWith([503, 503, 200]);
    await verifyScanner(origin, busy.fetch, noWait);
    expect(busy.countLooks()).toBe(3);

    const down = answerWith([503]);
    await expect(verifyScanner(origin, down.fetch, noWait)).rejects.toThrow(
      "the virus scanner does not work",
    );
    expect(down.countLooks()).toBe(SCANNER_LOOKS);

    const smoke = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "deploy.yml"),
      "utf8",
    ).split("\n  smoke:")[1];
    expect(smoke).toContain('--scanner "https://${FLY_APP_SCANNER}.fly.dev"');
  });

  test("[control:cd-runbook] rollout-rollback runbook documents automated main deploy order and rollback commands", () => {
    const runbook = readFileSync(
      join(REPO_ROOT, "docs", "runbooks", "rollout-rollback.md"),
      "utf8",
    );
    expect(runbook).toContain(".github/workflows/deploy.yml");
    expect(runbook).toContain("Protect main");
    expect(runbook).toContain("supabase db push");
    expect(runbook).toContain("nech-scanner");
    expect(runbook).toContain("nech-api");
    expect(runbook).toContain("Trigger.dev");
    expect(runbook).toContain("comonad/nech-app");
    expect(runbook).toContain("comonad/nech-web");
    expect(runbook).toContain("npm publish --provenance --access public");
    expect(runbook).toContain("vercel rollback");
    expect(runbook).toContain("vercel promote <new-deployment-url>");
  });
});
