import { expect, test } from "bun:test";
import { listMcpEventDefinitions } from "@nech/domain";
import { REFERENCE } from "../apps/web/src/lib/reference.generated";
import { runCli } from "../packages/sdk/cli/src/cli";
import {
  headOf,
  markdownFiles,
  problemsOf,
  read,
} from "../tooling/repository-skills";

const folder = "skills/nech";

test("[control:portable-skill] an installed skill leads to every reference", () => {
  const skill = read(folder + "/SKILL.md");
  const head = headOf(skill);
  expect(head.name).toBe("nech");
  expect(head.description).toMatch(/^(?=.*\S)[^<>]{1,1023}$/);
  expect(skill.split("\n").length).toBeLessThan(300);
  const files = markdownFiles(folder + "/references");
  expect(files).toContain(folder + "/references/personal-agents.md");
  for (const file of files) {
    expect(skill).toContain("](" + file.slice(folder.length + 1) + ")");
    expect(read(file).trim(), file).toMatch(/^# .+\n+\S/);
  }
});

test("[control:portable-skill-tools] the skill uses published MCP tools and contains only portable links and examples", () => {
  const published = new Set<string>(REFERENCE.mcpTools.map(({ name }) => name));
  const catalog = listMcpEventDefinitions(
    [
      "messages:read",
      "knowledge:read",
      "approvals:read",
      "handoffs:read",
      "requests:read",
    ],
    "full",
  );
  const eventTerms = new Set(
    catalog.flatMap(({ name, inputSchema }) => [
      name,
      ...Object.keys(inputSchema.properties ?? {}).flatMap((key) => [
        key,
        "arguments." + key,
      ]),
    ]),
  );
  for (const path of markdownFiles(folder)) {
    const text = read(path);
    const names =
      text
        .replace(/`[a-z0-9][a-z0-9._-]{0,31}=[a-z0-9_]+`/g, "")
        .replace(/`([a-z_.]+)`/g, (code: string, term: string) =>
          eventTerms.has(term) ? "" : code,
        )
        .match(/\b(?:whoami|[a-z][a-z0-9]*(?:_[a-z0-9]+)+)\b/g) ?? [];
    expect(
      names.filter((name) => !published.has(name)),
      path,
    ).toEqual([]);
    expect(problemsOf({ path, text }), path).toEqual([]);
    expect(text, path).not.toMatch(
      /(?:\.agents|\.astack|\.claude|apps|packages|tooling|docs\/plans|\/home|\/Users|\/tmp)\/|docs\/agents\/finish-a-change|AGENTS\.md|CONTEXT\.md/,
    );
    expect(text, path).not.toMatch(
      /nech_(?:sbx|pat|ext|mcp|inv|rt|oc|mrf)_|whsec_|Bearer\s+\S+|-----BEGIN .*PRIVATE KEY|\b[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}\b/i,
    );
  }
});

test("[control:portable-skill-cli] the installed CLI lists every command and flag in the skill", async () => {
  let help = "";
  const exit = await runCli(
    ["--help"],
    {},
    {
      stdin: async () => "",
      stdout: (text) => {
        help += text;
      },
      stderr: (message) => {
        throw new Error(message);
      },
    },
  );
  expect(exit).toBe(0);
  const lines = help.split(/\n| \| /);
  const global = lines.find((line) => line.startsWith("Use nech <command>"));
  const examples = markdownFiles(folder).flatMap((path) => [
    ...read(path).matchAll(/\bnech ([a-z][^\n`]*)/g),
  ]);
  expect(examples.map(([, command]) => command)).toContain(
    "channels list --json",
  );
  for (const [, example = ""] of examples) {
    const [name] = example.split(" --");
    const usage = lines.find((line) => line.split(" --")[0] === name);
    expect(usage, example).toBeString();
    const allowed = new Set((global + " " + usage).match(/--[\w-]+/g));
    for (const flag of example.match(/--[\w-]+/g) ?? [])
      expect(allowed.has(flag), example).toBe(true);
  }
});
