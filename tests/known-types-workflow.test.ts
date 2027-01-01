import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isRecord } from "@nech/runtime";
import { countHealthyMachines } from "../tooling/deploy";

const WORKFLOWS = join(resolve(import.meta.dir, ".."), ".github", "workflows");
const read = (name: string) => readFileSync(join(WORKFLOWS, name), "utf8");
const actionsOf = (workflow: string) =>
  [...workflow.matchAll(/uses:\s*(\S+)/gu)].map((match) => match[1] ?? "");

describe("[control:known-types-workflow] the workflow that turns the known parameter types off and on", () => {
  const text = read("known-parameter-types.yml");
  const deploy = read("deploy.yml");
  const workflow: unknown = Bun.YAML.parse(text);
  if (!isRecord(workflow) || !isRecord(workflow.jobs))
    throw new Error("the workflow has no jobs");
  const job = workflow.jobs.switch;
  if (!isRecord(job) || !Array.isArray(job.steps))
    throw new Error("the workflow has no job switch with steps");
  const steps = job.steps.filter(isRecord);

  test("a person starts it by hand with one choice, and the job runs only on main", () => {
    expect(workflow.on).toEqual({
      workflow_dispatch: {
        inputs: {
          list: {
            description: expect.any(String),
            type: "choice",
            required: true,
            options: ["off", "on"],
          },
        },
      },
    });
    expect(Object.keys(workflow.jobs ?? {})).toEqual(["switch"]);
    expect(job.if).toBe("github.ref == 'refs/heads/main'");
  });

  test("it never runs beside a deploy, and it does not end one", () => {
    expect(workflow.concurrency).toEqual({
      group:
        "${{ github.ref == 'refs/heads/main' && 'deploy-production' || format('switch-skipped-{0}', github.run_id) }}",
      "cancel-in-progress": false,
      queue: "max",
    });
    expect(deploy).toContain("'deploy-production'");
  });

  test("it reads the repository only, takes its secret from production, and pins the actions of the deploy", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(job.permissions).toBeUndefined();
    expect(job.environment).toBe("production");
    expect(
      [...text.matchAll(/secrets\.(\w+)/gu)].map(([, name]) => name),
    ).toEqual(["FLY_API_TOKEN_API", "FLY_API_TOKEN_API"]);
    const actions = actionsOf(text);
    expect(actions).toHaveLength(3);
    for (const action of actions) {
      expect(action).toMatch(/^[^@]+@[0-9a-f]{40}$/u);
      expect(actionsOf(deploy)).toContain(action);
    }
    const flyctl = steps.find(({ uses }) =>
      String(uses).startsWith("superfly/flyctl-actions/setup-flyctl@"),
    );
    expect(flyctl?.with).toEqual({ version: "0.5.38" });
    expect(deploy).toContain('version: "0.5.38"');
  });

  test("no expression reaches a command, and the shell refuses each word that is not on or off", () => {
    const commands = steps.flatMap(({ run }) =>
      typeof run === "string" ? [run] : [],
    );
    expect(commands).toHaveLength(4);
    for (const command of commands) expect(command).not.toContain("${{");
    const [, change] = commands;
    if (change === undefined) throw new Error("no command changes the switch");
    const runWith = (word: string) => {
      const run = Bun.spawnSync(
        ["bash", "-e", "-c", `flyctl() { printf '%s\\n' "$@"; }\n${change}`],
        { env: { LIST: word, FLY_APP_API: "nech-api", PATH: "/usr/bin:/bin" } },
      );
      return [run.exitCode, run.stdout.toString()];
    };
    for (const word of ["on", "off"])
      expect(runWith(word)).toEqual([
        0,
        `secrets\nset\nNECH_KNOWN_PARAMETER_TYPES=${word}\n--app\nnech-api\n`,
      ]);
    for (const word of ["", "ON", "off --stage", "on\nX=1", "$(id)", "*"])
      expect([word, ...runWith(word)]).toEqual([word, 1, ""]);
  });

  test("it waits for two healthy machines, and then it reads the health and the readiness", () => {
    const commands = steps.map(({ run }) => String(run));
    const wait = commands.findIndex((run) => run.includes("healthy-machines"));
    const verify = commands.findIndex((run) => run.includes("verify-api"));
    expect(commands[wait]).toContain("--count 2");
    expect(wait).toBeGreaterThan(
      commands.findIndex((run) => run.includes("flyctl secrets set")),
    );
    expect(verify).toBeGreaterThan(wait);
    expect(Number(job["timeout-minutes"])).toBeLessThanOrEqual(15);
  });
});

test("[control:known-types-machines] a machine counts as healthy only when it runs and each of its checks passes", () => {
  const passing = [
    { name: "servicecheck-00-http-3701", status: "passing" },
    { name: "ready", status: "passing" },
  ];
  const healthy = { id: "a", state: "started", checks: passing };
  expect(countHealthyMachines(JSON.stringify([healthy, healthy]))).toBe(2);
  for (const other of [
    { ...healthy, state: "stopped" },
    { ...healthy, state: "replacing" },
    { ...healthy, checks: [] },
    { id: "b", state: "started" },
    { ...healthy, checks: [passing[0], { name: "ready", status: "critical" }] },
    { ...healthy, checks: [passing[0], { name: "ready", status: "warning" }] },
    null,
  ])
    expect([
      other,
      countHealthyMachines(JSON.stringify([healthy, other])),
    ]).toEqual([other, 1]);
  expect(countHealthyMachines("[]")).toBe(0);
  for (const broken of ["", "Error: unauthorized", "{}"])
    expect(() => countHealthyMachines(broken)).toThrow(
      "flyctl gave no list of machines",
    );
});
