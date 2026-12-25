import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { firstPortOf, holdPorts } from "../tooling/run-web-e2e";
import { STACK_SETTINGS, stackSetting } from "../tooling/stack-settings";
import {
  chooseStackText,
  nechStacks,
  settingsOfADifferentStack,
  settingsOfStack,
} from "../tooling/with-stack";

const REPO_ROOT = resolve(import.meta.dir, "..");
const THE_FIRST_STACK =
  /["'`](?:postgres(?:ql)?:\/\/[^"'`\s]*:5532\d|https?:\/\/[^"'`\s/]*:5532\d(?!\d|\/auth\/v1))/;
const TESTS_OF_AN_ADDRESS = [
  "packages/runtime/tests/b23-residency.test.ts",
  "packages/runtime/tests/storage-client.test.ts",
  "tests/named-stack.test.ts",
];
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

const USERS_OF_THE_FILE_STORE = [
  "apps/api/tests/artefacts.test.ts",
  "packages/db/tests/b17-linked-scope.test.ts",
  "packages/db/tests/b24-restore-drill.test.ts",
  "packages/db/tests/rls-pool.test.ts",
  "packages/runtime/tests/b23-storage.test.ts",
];
const ENV_WITH_NO_STACK = {
  ...process.env,
  ...Object.fromEntries(STACK_SETTINGS.map((name) => [name, ""])),
  SUPABASE_URL: "http://127.0.0.1:1",
  SUPABASE_SERVICE_ROLE_KEY: "a key of a different stack",
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:1",
};

async function outcomeOf(command: string, env: Record<string, string>) {
  const run = Bun.spawn(command.split(" "), {
    cwd: REPO_ROOT,
    env: { ...ENV_WITH_NO_STACK, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
    run.exited,
  ]);
  return { text: stdout + stderr, exitCode };
}

function read(file: string): string {
  return readFileSync(join(REPO_ROOT, file), "utf8");
}

describe("a run that writes to a local stack", () => {
  test.concurrent.each(RUNS)(
    "[control:stack-run-stops] %s stops and says what to set",
    async (command) => {
      const { text, exitCode } = await outcomeOf(command, {});
      expect(exitCode).toBeGreaterThan(0);
      expect(text).toMatch(/Not set: NECH_[A-Z0-9_]+/);
      expect(text).toContain("bun run with-stack");
      expect(text).not.toContain("ECONNREFUSED");
    },
    60_000,
  );

  test.concurrent.each(USERS_OF_THE_FILE_STORE)(
    "[control:stack-stops-first] %s stops before its first connection when only the file store is missing",
    async (file) => {
      let connections = 0;
      const database = Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open: (socket) => {
            connections += 1;
            socket.end();
          },
          data: () => {},
        },
      });
      const address = `postgresql://postgres:postgres@127.0.0.1:${database.port}/postgres`;
      const { text, exitCode } = await outcomeOf(`bun test ./${file}`, {
        NECH_TEST_ADMIN_DB_URL: address,
        NECH_TEST_RUNTIME_DB_URL: address,
        NECH_TEST_WORKER_DB_URL: address,
      });
      database.stop(true);
      expect(exitCode).toBeGreaterThan(0);
      expect(text).toContain(
        "Not set: NECH_STORAGE_URL, NECH_STORAGE_SERVICE_KEY.",
      );
      expect(connections).toBe(0);
    },
    60_000,
  );

  test("[control:stack-no-default] no test and no tool types the address of the first stack", () => {
    const files = [
      "{apps,packages}/*/{tests,e2e}/**/*.ts",
      "packages/sdk/*/tests/**/*.ts",
      "{tests,tooling}/**/*.ts",
    ].flatMap((pattern) => [
      ...new Bun.Glob(pattern).scanSync({ cwd: REPO_ROOT }),
    ]);
    expect(files.length).toBeGreaterThan(400);
    expect(
      files.filter((file) => THE_FIRST_STACK.test(read(file))).toSorted(),
    ).toEqual(TESTS_OF_AN_ADDRESS);
    expect(
      files.filter((file) => /"supabase",\s*"status"/.test(read(file))),
    ).toEqual(["tooling/with-stack.ts"]);
  });

  test.each([
    'const LOCAL = "postgresql://postgres:postgres@127.0.0.1:55322/postgres";',
    'process.env.X || "postgres://localhost:55322/postgres"',
    'const { URL = "http://127.0.0.1:55321" } = process.env;',
    '"http://localhost:55321/rest/v1"',
  ])("the look for a typed address finds %s", (text) => {
    expect(text).toMatch(THE_FIRST_STACK);
  });

  test("[control:stack-pgtap] the pgTAP suite runs only on a local stack, asks nothing, and is red when its tool stops", async () => {
    const folder = mkdtempSync(join(tmpdir(), "pgtap-"));
    const tool = join(folder, "supabase");
    writeFileSync(tool, `#!/bin/sh\necho "$@"\nkill -9 $$\n`, { mode: 0o755 });
    const pathWithTool = { PATH: `${folder}:${process.env.PATH ?? ""}` };
    const local = await outcomeOf("bun tooling/pgtap.ts", {
      ...pathWithTool,
      NECH_TEST_ADMIN_DB_URL: "postgresql://postgres@127.0.0.1:56322/postgres",
    });
    const hosted = await outcomeOf("bun tooling/pgtap.ts", {
      ...pathWithTool,
      NECH_TEST_ADMIN_DB_URL: "postgresql://postgres@db.example.com/postgres",
    });
    rmSync(folder, { recursive: true });
    expect(local.text).toContain("127.0.0.1:56322/postgres --yes --workdir");
    expect(local.exitCode).toBeGreaterThan(0);
    expect(hosted.text).toContain("names the host db.example.com");
    expect(hosted.text).not.toContain("--yes");
    expect(hosted.exitCode).toBeGreaterThan(0);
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

  test("[control:stack-choice] with more than one stack, the command names each one with its project, port and folder", () => {
    const docker = [
      "nech|/home/a/nech/packages/supabase|0.0.0.0:55322->5432/tcp, [::]:55322->5432/tcp",
      "other|/home/a/other|0.0.0.0:54322->5432/tcp",
      "nechtar|/home/a/nechtar|0.0.0.0:57322->5432/tcp",
      "nech-mine|/home/a/mine|0.0.0.0:55722->5432/tcp",
      "",
    ].join("\n");
    const stacks = nechStacks(docker, "nech");
    expect(stacks.map(({ project, port }) => [project, port])).toEqual([
      ["nech", "55322"],
      ["nech-mine", "55722"],
    ]);
    expect(chooseStackText(stacks)).toContain(
      "- nech-mine, port 55722: bun run with-stack --workdir=/home/a/mine <your command>",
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

  test("[control:stack-unit-origins] a unit test does not see the servers of a browser run", async () => {
    const { text, exitCode } = await outcomeOf(
      "bun test ./apps/app/tests/return-url.test.ts",
      {
        NECH_WEB_ORIGIN: "http://localhost:3730",
        NECH_API_URL: "http://127.0.0.1:3731",
        NECH_DOCS_ORIGIN: "http://127.0.0.1:3732",
      },
    );
    expect(text).toMatch(/\n 0 fail\n/);
    expect(exitCode).toBe(0);
  }, 60_000);

  test("[control:stack-other-ports] two browser runs take different ports with one setting", () => {
    expect(firstPortOf({})).toBe(3700);
    expect(firstPortOf({ NECH_E2E_FIRST_PORT: "3730" })).toBe(3730);
    for (const text of ["80", "65534", "3730.5", "web"])
      expect(() => firstPortOf({ NECH_E2E_FIRST_PORT: text })).toThrow(
        `NECH_E2E_FIRST_PORT is ${text}.`,
      );
    expect(read("tooling/run-web-e2e.ts").match(/\b37\d\d\b/g)).toEqual([
      "3700",
      "3730",
      "3730",
    ]);
  });

  test("[control:stack-own-ports] a browser run holds its ports from its start, so a second run stops", () => {
    const free = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: { data: () => {} },
    });
    const { port } = free;
    expect(() => holdPorts([port])).toThrow(`Port ${port} is in use.`);
    free.stop(true);
    const first = holdPorts([port]);
    expect(() => holdPorts([port])).toThrow("NECH_E2E_FIRST_PORT");
    first.release(port);
    holdPorts([port]).releaseAll();
    holdPorts([port]).releaseAll();
  });
});
