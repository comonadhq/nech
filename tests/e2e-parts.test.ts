import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { PlaywrightTestConfig } from "@playwright/test";
import appConfig from "../apps/app/playwright.config";
import websiteConfig from "../apps/web/playwright.config";
import { E2E_PARTS, planE2eRun } from "../tooling/run-web-e2e";

const REPO_ROOT = resolve(import.meta.dir, "..");
const PLAYWRIGHT_TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

function findFilesOutsideTheSuite(
  app: "apps/app" | "apps/web",
  config: PlaywrightTestConfig,
): readonly string[] {
  const matches = (
    rule: PlaywrightTestConfig["testMatch"],
    file: string,
  ): boolean => {
    if (!(rule instanceof RegExp)) throw new Error("expected one RegExp");
    return rule.test(file);
  };
  const root = join(REPO_ROOT, app);
  const testDir = resolve(root, config.testDir ?? ".");
  return [...new Bun.Glob("{e2e,src,tests}/**/*.spec.*").scanSync(root)]
    .map((file) => join(root, file))
    .filter(
      (file) =>
        !file.startsWith(testDir + sep) ||
        !(config.projects ?? []).some(
          ({ testMatch, testIgnore }) =>
            matches(testMatch ?? PLAYWRIGHT_TEST_FILE, file) &&
            !(testIgnore !== undefined && matches(testIgnore, file)),
        ),
    );
}

describe("the parts of the browser suite", () => {
  test("[control:e2e-parts-complete] the app parts are all shards of one division, and one part has the website", () => {
    const plans = E2E_PARTS.map((part) => planE2eRun([`--part=${part}`]));
    const appParts = plans.flatMap(({ appTestArgs }) =>
      appTestArgs === null ? [] : [appTestArgs],
    );
    expect(appParts).toEqual(
      appParts.map((_, index) => [`--shard=${index + 1}/${appParts.length}`]),
    );
    expect(appParts.length).toBeGreaterThan(1);
    expect(
      plans.filter(({ runsWebsiteTests }) => runsWebsiteTests),
    ).toHaveLength(1);
  });

  test("[control:e2e-files-in-suite] each spec file on the disk belongs to a project of its Playwright config", () => {
    expect(findFilesOutsideTheSuite("apps/app", appConfig)).toEqual([]);
    expect(findFilesOutsideTheSuite("apps/web", websiteConfig)).toEqual([]);
    expect(
      findFilesOutsideTheSuite("apps/app", {
        ...appConfig,
        projects: [{ testMatch: /b01-mobile\.spec\.ts/ }],
      }).length,
    ).toBeGreaterThan(30);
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

  test("[control:e2e-routes-end] each app spec takes the shared test and closes its own pages with the shared helper", () => {
    const root = join(REPO_ROOT, "apps", "app", "e2e");
    const offenders = [...new Bun.Glob("**/*.spec.ts").scanSync(root)].filter(
      (file) => {
        const source = readFileSync(join(root, file), "utf8");
        const playwright =
          /import \{([^}]*)\} from "@playwright\/test"/.exec(source)?.[1] ?? "";
        return (
          /(^|,)\s*test\b/.test(playwright) || /ontext\.close\(\)/.test(source)
        );
      },
    );
    expect(offenders).toEqual([]);
  });
});
