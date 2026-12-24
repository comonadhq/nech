import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gitEnvironment } from "../tooling/git-environment";

const REPO_ROOT = resolve(import.meta.dir, "..");
const BIN_DIR = join(REPO_ROOT, "node_modules", ".bin");
const LEFTHOOK_BIN = join(BIN_DIR, "lefthook");

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function run(
  cwd: string,
  command: readonly string[],
  env?: Readonly<Record<string, string>>,
): {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
} {
  const proc = Bun.spawnSync([...command], {
    cwd,
    env: {
      ...gitEnvironment(),
      PATH: `${BIN_DIR}:${process.env.PATH ?? ""}`,
      ...env,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: proc.exitCode,
    stdout: proc.stdout.toString("utf8"),
    stderr: proc.stderr.toString("utf8"),
  };
}

function createFixtureRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "nech-hooks-"));
  tempDirs.push(dir);
  for (const file of [
    "lefthook.yml",
    ".oxlintrc.json",
    ".formatignore",
    ".gitignore",
  ]) {
    const src = join(REPO_ROOT, file);
    writeFileSync(join(dir, file), readFileSync(src, "utf8"));
  }
  expect(run(dir, ["git", "init", "-b", "main"]).exitCode).toBe(0);
  expect(run(dir, ["git", "config", "user.name", "Test User"]).exitCode).toBe(
    0,
  );
  expect(
    run(dir, ["git", "config", "user.email", "test@example.com"]).exitCode,
  ).toBe(0);
  mkdirSync(join(dir, "src"), { recursive: true });
  writeFileSync(
    join(dir, "src", "partial.ts"),
    'export const first = "one";\nexport const second = "two";\n',
  );
  writeFileSync(
    join(dir, "src", "old file.ts"),
    'export const a = "keep-1";\nexport const b = "keep-2";\nexport const c = "keep-3";\nexport const renamed = "ok";\n',
  );
  writeFileSync(
    join(dir, "src", "remove me.ts"),
    'export const gone = "bye";\n',
  );
  expect(run(dir, ["git", "add", "."]).exitCode).toBe(0);
  expect(run(dir, ["git", "commit", "-m", "init"]).exitCode).toBe(0);
  return dir;
}

describe("lefthook pre-commit index safety", () => {
  test("[control:hooks-preserve-index] preserves unstaged edits and handles renames, deletions, and spaces", () => {
    const dir = createFixtureRepo();

    writeFileSync(
      join(dir, "src", "partial.ts"),
      "export const first =   'one-staged'\nexport const second = \"two\";\n",
    );
    expect(run(dir, ["git", "add", "src/partial.ts"]).exitCode).toBe(0);
    writeFileSync(
      join(dir, "src", "partial.ts"),
      "export const first =   'one-staged'\nexport const second = \"two-unstaged\";\n",
    );

    expect(
      run(dir, ["git", "mv", "src/old file.ts", "src/new file.ts"]).exitCode,
    ).toBe(0);
    writeFileSync(
      join(dir, "src", "new file.ts"),
      'export const a = "keep-1";\nexport const b = "keep-2";\nexport const c = "keep-3";\nexport const renamed =   \'edited\'\n',
    );
    expect(run(dir, ["git", "add", "src/new file.ts"]).exitCode).toBe(0);
    writeFileSync(
      join(dir, "-lead space.ts"),
      "export const lead =   'dash'\n",
    );
    expect(run(dir, ["git", "add", "--", "-lead space.ts"]).exitCode).toBe(0);
    expect(run(dir, ["git", "rm", "src/remove me.ts"]).exitCode).toBe(0);

    const hookRun = run(dir, [LEFTHOOK_BIN, "run", "pre-commit"]);
    expect(hookRun.exitCode).toBe(0);

    const stagedPartial = run(dir, ["git", "show", ":src/partial.ts"]).stdout;
    expect(stagedPartial).toBe(
      'export const first = "one-staged";\nexport const second = "two";\n',
    );

    const worktreePartial = readFileSync(
      join(dir, "src", "partial.ts"),
      "utf8",
    );
    expect(worktreePartial).toBe(
      'export const first = "one-staged";\nexport const second = "two-unstaged";\n',
    );

    const stagedRenamed = run(dir, ["git", "show", ":src/new file.ts"]).stdout;
    expect(stagedRenamed).toBe(
      'export const a = "keep-1";\nexport const b = "keep-2";\nexport const c = "keep-3";\nexport const renamed = "edited";\n',
    );

    const stagedLead = run(dir, ["git", "show", ":-lead space.ts"]).stdout;
    expect(stagedLead).toBe('export const lead = "dash";\n');

    const stagedStatus = run(dir, [
      "git",
      "diff",
      "--cached",
      "--name-status",
    ]).stdout;
    expect(stagedStatus).toContain("src/old file.ts\tsrc/new file.ts");
    expect(stagedStatus).toContain("D\tsrc/remove me.ts");
  });

  test("[control:hooks-reject-warning] rejects a staged file with an oxlint warning", () => {
    const dir = createFixtureRepo();
    writeFileSync(
      join(dir, "src", "warn.ts"),
      "export function trigger(): number {\n  debugger;\n  return 1;\n}\n",
    );
    expect(run(dir, ["git", "add", "src/warn.ts"]).exitCode).toBe(0);

    const hookRun = run(dir, [LEFTHOOK_BIN, "run", "pre-commit"]);
    expect(hookRun.exitCode).not.toBe(0);
    expect(hookRun.stdout + hookRun.stderr).toContain("no-debugger");
  });

  test("[control:hooks-generated-file] accepts a commit that holds only a generated file", () => {
    const dir = createFixtureRepo();
    writeFileSync(
      join(dir, "src", "dates.generated.ts"),
      "export const DATES = {};\n",
    );
    expect(run(dir, ["git", "add", "src/dates.generated.ts"]).exitCode).toBe(0);
    const { exitCode, stdout, stderr } = run(dir, [
      LEFTHOOK_BIN,
      "run",
      "pre-commit",
    ]);
    expect(`${exitCode} ${stdout}${stderr}`).toMatch(/^0 [^]*oxlint/);
  });

  test("[control:ui-hook-ssr] lefthook.yml runs path-scoped check:ui-sdk only for UI, token, and gate files", () => {
    const config = readFileSync(join(REPO_ROOT, "lefthook.yml"), "utf8");
    expect(config).toContain("name: ui-sdk");
    expect(config).toContain("run: bun run check:ui-sdk");
    expect(config).toContain("apps/app/src");
    expect(config).toContain("apps/web/src");
    expect(config).toContain("packages/ui/src");
    expect(config).toContain("packages/design-tokens/src");
    expect(config).toContain("tooling/ui-sdk.ts");

    const dir = createFixtureRepo();
    mkdirSync(join(dir, "apps", "app", "src"), { recursive: true });
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "hook-ui-fixture",
        scripts: {
          "check:ui-sdk": "echo UI_SDK_HOOK_INVOKED && exit 1",
        },
      }),
    );
    writeFileSync(
      join(dir, "apps", "app", "src", "page.tsx"),
      "export function Page() {\n  return <main>Hello</main>;\n}\n",
    );
    expect(run(dir, ["git", "add", "apps/app/src/page.tsx"]).exitCode).toBe(0);

    const hookRun = run(dir, [LEFTHOOK_BIN, "run", "pre-commit"]);
    expect(hookRun.exitCode).not.toBe(0);
    expect(hookRun.stdout + hookRun.stderr).toContain("UI_SDK_HOOK_INVOKED");

    const nestedDir = createFixtureRepo();
    mkdirSync(join(nestedDir, "apps", "app", "src", "components"), {
      recursive: true,
    });
    writeFileSync(
      join(nestedDir, "package.json"),
      JSON.stringify({
        name: "hook-ui-nested-fixture",
        scripts: {
          "check:ui-sdk": "echo UI_SDK_NESTED_INVOKED && exit 1",
        },
      }),
    );
    writeFileSync(
      join(nestedDir, "apps", "app", "src", "components", "card.tsx"),
      "export function Card() {\n  return <section>Hi</section>;\n}\n",
    );
    expect(
      run(nestedDir, ["git", "add", "apps/app/src/components/card.tsx"])
        .exitCode,
    ).toBe(0);
    const nestedRun = run(nestedDir, [LEFTHOOK_BIN, "run", "pre-commit"]);
    expect(nestedRun.exitCode).not.toBe(0);
    expect(nestedRun.stdout + nestedRun.stderr).toContain(
      "UI_SDK_NESTED_INVOKED",
    );

    const manifestDir = createFixtureRepo();
    mkdirSync(join(manifestDir, "apps", "app"), { recursive: true });
    writeFileSync(
      join(manifestDir, "package.json"),
      JSON.stringify({
        name: "hook-ui-manifest-fixture",
        scripts: {
          "check:ui-sdk": "echo UI_SDK_MANIFEST_INVOKED && exit 1",
        },
      }),
    );
    writeFileSync(
      join(manifestDir, "apps", "app", "package.json"),
      JSON.stringify({ name: "@nech/app", dependencies: {} }) + "\n",
    );
    expect(
      run(manifestDir, ["git", "add", "apps/app/package.json"]).exitCode,
    ).toBe(0);
    const manifestRun = run(manifestDir, [LEFTHOOK_BIN, "run", "pre-commit"]);
    expect(manifestRun.exitCode).not.toBe(0);
    expect(manifestRun.stdout + manifestRun.stderr).toContain(
      "UI_SDK_MANIFEST_INVOKED",
    );
  });
});
