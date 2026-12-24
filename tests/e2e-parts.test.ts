import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { E2E_PARTS, planE2eRun } from "../tooling/run-web-e2e";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PLAYWRIGHT_BIN = join(REPO_ROOT, "node_modules", ".bin", "playwright");

async function listTests(
  app: "apps/app" | "apps/web",
  playwrightArgs: readonly string[] = [],
): Promise<readonly string[]> {
  const list = Bun.spawn(
    [
      PLAYWRIGHT_BIN,
      "test",
      "--config",
      `${app}/playwright.config.ts`,
      "--list",
      ...playwrightArgs,
    ],
    { cwd: REPO_ROOT, stdout: "pipe", stderr: "pipe" },
  );
  const [output, code] = await Promise.all([
    new Response(list.stdout).text(),
    list.exited,
  ]);
  expect(code).toBe(0);
  return output.split("\n").filter((line) => line.includes(" › "));
}

function listSpecFiles(app: "apps/app" | "apps/web"): readonly string[] {
  return [
    ...new Bun.Glob("**/*.spec.ts").scanSync(join(REPO_ROOT, app, "e2e")),
  ].sort();
}

function filesOf(tests: readonly string[]): readonly string[] {
  return [
    ...new Set(tests.map((line) => /› ([^:]+):/.exec(line)?.[1] ?? line)),
  ].sort();
}

describe("the parts of the browser suite", () => {
  test("[control:e2e-parts-complete] the parts of CI run each test of the complete suite one time, and each spec file has tests in it", async () => {
    const plans = E2E_PARTS.map((part) => planE2eRun([`--part=${part}`]));
    const [allAppTests, allWebsiteTests, ...appTestsByPart] = await Promise.all(
      [
        listTests("apps/app"),
        listTests("apps/web"),
        ...plans.map(({ appTestArgs }) =>
          appTestArgs === null ? [] : listTests("apps/app", appTestArgs),
        ),
      ],
    );
    expect(appTestsByPart.flat().sort()).toEqual([...allAppTests].sort());
    expect(filesOf(allAppTests)).toEqual(listSpecFiles("apps/app"));
    expect(
      plans.filter(({ runsWebsiteTests }) => runsWebsiteTests),
    ).toHaveLength(1);
    expect(filesOf(allWebsiteTests)).toEqual(listSpecFiles("apps/web"));
  });

  test("[control:e2e-parts-in-ci] CI runs exactly these parts, each to its end, and check needs all of them", () => {
    const workflow = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "check.yml"),
      "utf8",
    );
    const job =
      /\n {2}web-e2e:\n[\s\S]*?(?=\n {2}\S)/.exec(workflow)?.[0] ?? "";
    expect(job).toContain(`part: [${E2E_PARTS.join(", ")}]`);
    expect(job).toContain("fail-fast: false");
    expect(job).toContain(
      "run: bun run test:e2e:ui --part=${{ matrix.part }}\n",
    );
    expect(job).toContain("timeout-minutes: 25");
    expect(job).not.toContain("continue-on-error");
  });

  test("[control:e2e-no-part] a run with no part has all tests and passes its arguments to the app tests", () => {
    expect(planE2eRun(["chat-feed.spec"])).toEqual({
      builds: ["apps/app", "apps/web"],
      appTestArgs: ["chat-feed.spec"],
      runsWebsiteTests: true,
    });
  });

  test("a part builds only what it needs, and an unknown part stops", () => {
    expect(planE2eRun(["--part=app-2", "--headed"])).toEqual({
      builds: ["apps/app"],
      appTestArgs: ["--shard=2/2", "--headed"],
      runsWebsiteTests: false,
    });
    expect(planE2eRun(["--part=website"])).toEqual({
      builds: ["apps/app", "apps/web"],
      appTestArgs: null,
      runsWebsiteTests: true,
    });
    expect(() => planE2eRun(["--part=app-3"])).toThrow(
      "unknown part app-3, use app-1, app-2 or website",
    );
  });

  test("[control:ci-database-ports] each CI job that starts a database first keeps its ports from outgoing connections", () => {
    const workflow = readFileSync(
      join(REPO_ROOT, ".github", "workflows", "check.yml"),
      "utf8",
    );
    const reserve = "sudo sysctl -w net.ipv4.ip_local_reserved_ports=";
    const databaseJobs = workflow
      .split(/\n(?= {2}[a-z][\w-]*:\n)/)
      .filter((job) => job.includes("bun run supabase:start"));
    expect(databaseJobs.length).toBeGreaterThan(1);
    const databasePorts = [
      ...readFileSync(
        join(REPO_ROOT, "packages", "supabase", "supabase", "config.toml"),
        "utf8",
      ).matchAll(/^\w*port = (\d+)$/gm),
    ].map((match) => Number(match[1]));
    expect(databasePorts.length).toBeGreaterThan(5);
    for (const job of databaseJobs) {
      expect(job.indexOf(reserve)).toBeGreaterThan(-1);
      expect(job.indexOf(reserve)).toBeLessThan(job.indexOf("uses:"));
      const [first = NaN, last = NaN] = (
        /ip_local_reserved_ports=(\d+-\d+)\n/.exec(job)?.[1] ?? ""
      )
        .split("-")
        .map(Number);
      expect(
        databasePorts.filter((port) => !(port >= first && port <= last)),
      ).toEqual([]);
    }
  });
});
