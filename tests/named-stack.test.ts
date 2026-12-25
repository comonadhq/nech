import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { portInUse } from "../tooling/run-web-e2e";
import { STACK_SETTINGS, stackSetting } from "../tooling/stack-settings";
import {
  settingsOfADifferentStack,
  settingsOfStack,
} from "../tooling/with-stack";

const REPO_ROOT = resolve(import.meta.dir, "..");
const A_DEFAULT_STACK =
  /\?\?\s*\(?\s*["'`][a-z]+:\/\/[^"'`]*(?:127\.0\.0\.1|localhost):5532\d/;
const A_RUN_THAT_WRITES =
  /\b(?:test:rls|test:db|test:pgtap|test:e2e:ui|parity:doors|probe:providers|check:all)\b/;
const RUNS = [
  "bun test ./packages/db/tests/b14-knowledge.test.ts",
  "bun test ./packages/runtime/tests/runtime.test.ts",
  "bun test ./apps/api/tests/doors.test.ts",
  "bun test ./apps/worker/tests/requests.test.ts",
  "bun tooling/pgtap.ts",
  "bun tooling/parity-doors.ts",
  "bun tooling/probe-providers.ts",
  "bun tooling/schema-drift.ts --live",
  "bun tooling/run-web-e2e.ts --part=app-1",
];
const OTHER_STACK = {
  DB_URL: "postgresql://postgres:postgres@127.0.0.1:56322/postgres",
  API_URL: "http://127.0.0.1:56321",
  ANON_KEY: "anon",
  SERVICE_ROLE_KEY: "service",
  JWT_SECRET: "secret",
};

function read(file: string): string {
  return readFileSync(join(REPO_ROOT, file), "utf8");
}

describe("a run that writes to a local stack", () => {
  test.concurrent.each(RUNS)(
    "[control:stack-run-stops] %s stops and says what to set",
    async (command) => {
      const env = Object.fromEntries(
        Object.entries(process.env).filter(
          ([name]) => !/^(?:NECH_|SUPABASE_|NEXT_PUBLIC_)/.test(name),
        ),
      );
      const run = Bun.spawn(command.split(" "), {
        cwd: REPO_ROOT,
        env,
        stdout: "pipe",
        stderr: "pipe",
      });
      const [stdout, stderr, exitCode] = await Promise.all([
        new Response(run.stdout).text(),
        new Response(run.stderr).text(),
        run.exited,
      ]);
      const text = stdout + stderr;
      expect(exitCode).toBeGreaterThan(0);
      expect(text).toMatch(/Not set: NECH_[A-Z0-9_]+/);
      expect(text).toContain("bun run with-stack");
      expect(text).not.toContain("ECONNREFUSED");
    },
    60_000,
  );

  test("[control:stack-no-default] no test and no tool has the address of a local stack as a default", () => {
    const files = [
      ...new Bun.Glob("{apps,packages}/*/{tests,e2e}/**/*.ts").scanSync(
        REPO_ROOT,
      ),
      ...new Bun.Glob("tooling/**/*.ts").scanSync(REPO_ROOT),
    ].filter((file) => !file.includes("node_modules"));
    expect(files.length).toBeGreaterThan(300);
    expect(files.filter((file) => A_DEFAULT_STACK.test(read(file)))).toEqual(
      [],
    );
    expect(
      files.filter((file) => /"supabase",\s*"status"/.test(read(file))),
    ).toEqual(["tooling/with-stack.ts"]);
    expect(
      'process.env.X ??\n  "postgresql://postgres:postgres@127.0.0.1:55322/postgres"',
    ).toMatch(A_DEFAULT_STACK);
  });

  test("[control:stack-in-ci] each job of a workflow names its stack", () => {
    const runs = [
      ...new Bun.Glob(".github/workflows/*.yml").scanSync({
        cwd: REPO_ROOT,
        dot: true,
      }),
    ].flatMap((file) =>
      read(file)
        .split("\n")
        .filter((line) => A_RUN_THAT_WRITES.test(line)),
    );
    expect(runs).toHaveLength(2);
    for (const run of runs)
      expect(run).toMatch(/^ {8}run: bun run with-stack bun run test:/);
  });
});

describe("the settings of a stack", () => {
  test("[control:stack-one-command] one command gives each setting from the same stack", () => {
    const settings = settingsOfStack(OTHER_STACK);
    expect(Object.keys(settings).toSorted()).toEqual(STACK_SETTINGS.toSorted());
    expect(settings.NECH_TEST_WORKER_DB_URL).toBe(
      "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:56322/postgres",
    );
    expect(JSON.stringify(settings)).not.toContain("5532");
    expect(() => settingsOfStack({ ...OTHER_STACK, API_URL: "" })).toThrow(
      "supabase status gives no API_URL",
    );
  });

  test("[control:stack-no-mix] the command refuses a setting of a different stack", () => {
    const settings = settingsOfStack(OTHER_STACK);
    expect(settingsOfADifferentStack(settings, {})).toEqual([]);
    expect(settingsOfADifferentStack(settings, settings)).toEqual([]);
    expect(
      settingsOfADifferentStack(settings, {
        NECH_STORAGE_URL: "http://127.0.0.1:55321",
      }),
    ).toEqual(["NECH_STORAGE_URL"]);
  });

  test("the text names each missing setting of the group at one time", () => {
    expect(() =>
      stackSetting("NECH_TEST_ADMIN_DB_URL", {
        NECH_TEST_RUNTIME_DB_URL: "postgresql://x",
        NECH_TEST_WORKER_DB_URL: " ",
      }),
    ).toThrow("Not set: NECH_TEST_ADMIN_DB_URL, NECH_TEST_WORKER_DB_URL.");
    expect(
      stackSetting("NECH_STORAGE_URL", { NECH_STORAGE_URL: " http://x " }),
    ).toBe("http://x");
  });

  test("[control:stack-own-ports] the browser run finds a server of a different run on its port", () => {
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data: () => {} },
    });
    const { port } = server;
    expect(portInUse([port])).toBe(port);
    server.stop(true);
    expect(portInUse([port])).toBeUndefined();
  });
});
