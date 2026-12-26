import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isRecord, redactSecrets } from "@nech/runtime";

test("[control:b24-runbooks] operators can find the trigger, procedure and recovery check", () => {
  for (const name of [
    "incident",
    "backup-restore",
    "rollout-rollback",
    "vendor-outages",
    "secret-rotation",
  ]) {
    const book = readFileSync("docs/runbooks/" + name + ".md", "utf8");
    expect(book.match(/^## .+$/gm)).toEqual([
      "## When",
      "## Steps",
      "## Verify",
    ]);
    if (name === "backup-restore") {
      for (const term of [/dry run/i, /--apply --plan/, /exit code `?3/i])
        expect(book).toMatch(term);
      const verifySection = book.split("## Verify")[1] ?? "";
      expect(verifySection).toContain("--apply --plan restore-plan.json");
    }
    if (name === "secret-rotation") {
      expect(book).toContain("NECH_RESTORE_ADMIN_DATABASE_URL");
      expect(book).toContain("NECH_SECRET_KEYS");
      expect(book).toContain("NECH_SECRET_ACTIVE_KEY_ID");
      expect(book).not.toContain("NECH_TOKEN");
    }
  }
});

const RELEASE_COMMAND = "bun apps/api/src/check-first-picture.ts";

test("[control:b24-deploy-templates] the API image and Fly checks allow time to drain", () => {
  const docker = readFileSync("Dockerfile", "utf8").replace(/\\\r?\n/g, " ");
  const instructions = docker.split(/\r?\n/u).map((line) => line.trim());
  expect(instructions.filter((line) => /^FROM /i.test(line))).toEqual([
    "FROM oven/bun:1.4.5 AS deps",
    "FROM oven/bun:1.4.5-slim AS runtime",
  ]);
  expect(instructions).toContain(
    "RUN bun install --frozen-lockfile --production",
  );
  const runtime = instructions.slice(
    instructions.indexOf("FROM oven/bun:1.4.5-slim AS runtime"),
  );
  expect(runtime.filter((line) => /^(COPY|ADD|RUN)\s/i.test(line))).toEqual([
    "COPY --from=deps /workspace/ ./",
    "COPY . .",
  ]);
  expect(instructions).toContain("USER bun");
  expect(instructions).toContain("EXPOSE 3701");
  expect(instructions).toContain('CMD ["bun", "apps/api/src/main.ts"]');
  expect(instructions.filter((line) => /^(ARG|ENV)\s/i.test(line))).toEqual([
    "ENV NODE_ENV=production",
  ]);
  const ignored = readFileSync(".dockerignore", "utf8").split(/\r?\n/u);
  for (const entry of [
    ".env*",
    ".git",
    "node_modules",
    ".next",
    ".turbo",
    "tests",
    "test-results",
    "playwright-report",
  ]) {
    expect(ignored).toContain(entry);
    expect(ignored).toContain("**/" + entry);
  }
  const config: unknown = Bun.TOML.parse(
    readFileSync("infrastructure/fly/fly.toml", "utf8"),
  );
  if (
    !isRecord(config) ||
    !isRecord(config.env) ||
    typeof config.kill_timeout !== "number"
  )
    throw new Error("Invalid Fly configuration");
  expect(config.env).toEqual({
    NODE_ENV: "production",
    PORT: "3701",
    NECH_TRUST_PROXY: "1",
    NECH_RESIDENCY_ENFORCE: "true",
    NECH_DRAIN_SECONDS: "10",
  });
  expect(config).toMatchObject({
    primary_region: "lhr",
    kill_signal: "SIGTERM",
    kill_timeout: 30,
    build: {
      dockerfile: "../../Dockerfile",
    },
    vm: [
      {
        cpu_kind: "shared",
        cpus: 2,
        memory: "1gb",
      },
    ],
    http_service: {
      internal_port: 3701,
      force_https: true,
      min_machines_running: 2,
      concurrency: {
        type: "connections",
        soft_limit: 800,
        hard_limit: 1000,
      },
      checks: [
        { method: "GET", path: "/health", interval: "10s", timeout: "2s" },
      ],
    },
    checks: {
      ready: { type: "http", port: 3701, method: "GET", path: "/ready" },
    },
  });
  expect(config.deploy).toEqual({
    strategy: "rolling",
    release_command: RELEASE_COMMAND,
  });
  if (!isRecord(config.build) || typeof config.build.dockerfile !== "string")
    throw new Error("Invalid Fly build configuration");
  const resolvedDockerfile = resolve(
    "infrastructure/fly",
    config.build.dockerfile,
  );
  expect(existsSync(resolvedDockerfile)).toBe(true);
  expect(resolvedDockerfile).toBe(resolve("Dockerfile"));
  expect(config.kill_timeout).toBeGreaterThan(
    Number(config.env.NECH_DRAIN_SECONDS) + 12,
  );
});

test("[control:release-first-picture] a release stops before it changes a machine when the new image cannot draw a picture", async () => {
  const run = async (before: readonly string[]) => {
    const [, ...rest] = RELEASE_COMMAND.split(" ");
    const { exitCode, stdout, stderr } = Bun.spawnSync(
      [...before, process.execPath, ...rest],
      { env: { PATH: process.env.PATH }, stdout: "pipe", stderr: "pipe" },
    );
    return [exitCode, stdout.toString(), stderr.toString()];
  };
  expect(await run([])).toEqual([0, "This image draws pictures here.\n", ""]);
  if (process.platform !== "linux" || process.arch !== "x64") return;
  expect(
    await run([
      process.execPath,
      "packages/runtime/tests/kernel-without-limits.ts",
    ]),
  ).toEqual([1, "", "The kernel refused the limits of the picture process.\n"]);
});

test("Fly template pins 2 shared CPUs and 1 GB RAM and redaction hides webhook-signature", () => {
  const config: unknown = Bun.TOML.parse(
    readFileSync("infrastructure/fly/fly.toml", "utf8"),
  );
  if (!isRecord(config) || !Array.isArray(config.vm)) {
    throw new Error("Missing Fly vm configuration");
  }
  expect(config.vm).toEqual([
    {
      cpu_kind: "shared",
      cpus: 2,
      memory: "1gb",
    },
  ]);
  const redacted = redactSecrets(
    "webhook-signature: v1,abc123def456ghi789== v1,second1234567890ab== webhook-signature=v1,othersecretvalue==",
  );
  expect(redacted).not.toContain("abc123def456ghi789");
  expect(redacted).not.toContain("second1234567890ab");
  expect(redacted).not.toContain("othersecretvalue");
});
