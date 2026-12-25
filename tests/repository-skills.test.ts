import { describe, expect, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const SKILLS = ".agents/skills";
const BRIDGE = ".claude/skills";
const BRIDGE_TARGET = "../.agents/skills";
const SHARED_STEPS = "docs/agents/finish-a-change.md";

const BRIDGE_REPAIR = `${BRIDGE} must be a git link to ${BRIDGE_TARGET}. Here it is a normal file or a different link, so Claude Code finds no skill. On Windows, turn on Developer Mode, run "git config core.symlinks true", and then "git checkout -- ${BRIDGE}".`;

const REPO_PATH =
  /^(?:\.\/)?((?:apps|packages|tooling|tests|docs|formal|infrastructure|\.github|\.agents|\.claude)(?:\/[^\s"'`|;,]*)?|(?:AGENTS|CONTEXT|README|NOTICE)\.md|package\.json|lefthook\.yml)$/;
const PATH_WITH_NO_ROOT =
  /^(?!\.{0,2}\/|\.scratch\/)[\w.-]+\/[\w./-]+\.(?:tsx?|sql|css|md)$/;
const IMPORT_IN_A_SAMPLE = /^\.\.\/((?:apps|packages)\/\S+)$/;

const read = (path: string) => readFileSync(join(REPO_ROOT, path), "utf8");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function skillNames(): string[] {
  return readdirSync(join(REPO_ROOT, SKILLS)).sort();
}

function markdownFiles(folder: string): string[] {
  return readdirSync(join(REPO_ROOT, folder), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((name) => name.endsWith(".md"))
    .map((name) => join(folder, name))
    .sort();
}

function scriptsOf(folder: string): ReadonlySet<string> {
  const manifest: unknown = JSON.parse(read(join(folder, "package.json")));
  return new Set(
    isRecord(manifest) && isRecord(manifest.scripts)
      ? Object.keys(manifest.scripts)
      : [],
  );
}

function matchesOf(pattern: string): string[] {
  let found = ["."];
  for (const part of pattern.replace(/\/$/, "").split("/")) {
    const isPattern = /<[^>]+>|\*/.test(part);
    const name = new RegExp(
      `^${part
        .split(/<[^>]+>|\*/)
        .map((text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
        .join(".+")}$`,
    );
    found = found.flatMap((folder) => {
      if (!isPattern) {
        const path = join(folder, part);
        return existsSync(join(REPO_ROOT, path)) ? [path] : [];
      }
      return lstatSync(join(REPO_ROOT, folder)).isDirectory()
        ? readdirSync(join(REPO_ROOT, folder))
            .filter((entry) => name.test(entry))
            .map((entry) => join(folder, entry))
        : [];
    });
  }
  return found;
}

function pathProblem(word: string): string | undefined {
  const [path = "", symbol] = word.replace(/^\.\//, "").split("#");
  if (/:\d+/.test(path)) return `${word} has a line number, which goes stale`;
  const found = matchesOf(path);
  if (found.length === 0) return `${path} does not exist`;
  if (
    symbol !== undefined &&
    !found.some((file) => read(file).includes(symbol))
  )
    return `${path} does not contain ${symbol}`;
  return undefined;
}

function importProblem(word: string): string | undefined {
  const module = IMPORT_IN_A_SAMPLE.exec(word)?.[1];
  return module === undefined ||
    [".ts", ".tsx"].some((end) => existsSync(join(REPO_ROOT, module + end)))
    ? undefined
    : `${module} is no module`;
}

function codeProblems(code: string): string[] {
  const problems = [
    ...code.matchAll(/\bbun run (?:--cwd (\S+) )?([a-z][\w:.-]*)/g),
  ].flatMap(([, folder = ".", script = ""]) => {
    if (matchesOf(folder).length === 0) return [`${folder} does not exist`];
    return scriptsOf(folder).has(script)
      ? []
      : [`${join(folder, "package.json")} has no script ${script}`];
  });
  for (const raw of code.split(/\s+/)) {
    const word = raw.replace(/^[("']+|[)"',.;:]+$/g, "");
    if (REPO_PATH.test(word)) {
      const problem = pathProblem(word);
      if (problem !== undefined) problems.push(problem);
    } else if (PATH_WITH_NO_ROOT.test(word)) {
      problems.push(`${word} is not a path from the root of the repository`);
    }
    const importing = importProblem(word);
    if (importing !== undefined) problems.push(importing);
  }
  return problems;
}

const headingId = (heading: string) =>
  heading
    .toLowerCase()
    .replace(/[^\w\- ]/g, "")
    .replaceAll(" ", "-");

function linkProblem(file: string, target: string): string | undefined {
  if (/^https?:/.test(target)) return undefined;
  const [path = "", section] = target.split("#");
  const absolute = path === "" ? file : join(dirname(file), path);
  if (!existsSync(join(REPO_ROOT, absolute)))
    return `the link ${target} leads to no file`;
  const ids = [...read(absolute).matchAll(/^#+ (.+)$/gm)].map(
    ([, heading = ""]) => headingId(heading),
  );
  return section === undefined || ids.includes(section)
    ? undefined
    : `the link ${target} leads to no heading`;
}

function decisionProblems(text: string): string[] {
  return [...text.matchAll(/\bADR (\d{4})(?: (D\d+))?/g)].flatMap(
    ([name, number = "", decision]) => {
      const [record] = matchesOf(`docs/adr/${number}-*.md`);
      if (record === undefined) return [`${name} does not exist`];
      return decision === undefined ||
        read(record).includes(`\n### ${decision}. `)
        ? []
        : [`${name} has no heading in ${record}`];
    },
  );
}

function problemsOf(file: string, text: string): string[] {
  const fences = [...text.matchAll(/^```\w*\n([^]*?)^```$/gm)];
  const prose = text.replace(/^```\w*\n[^]*?^```$/gm, "");
  const spans = [...prose.matchAll(/`([^`\n]+)`/g)];
  const links = [...prose.matchAll(/\]\(([^)\s]+)\)/g)];
  return [
    ...[...fences, ...spans].flatMap(([, code = ""]) => codeProblems(code)),
    ...links.flatMap(([, target = ""]) => linkProblem(file, target) ?? []),
    ...decisionProblems(text),
  ];
}

function headOf(text: string): Record<string, unknown> {
  const head: unknown = Bun.YAML.parse(
    /^---\n([^]*?)\n---\n/.exec(text)?.[1] ?? "",
  );
  return isRecord(head) ? head : {};
}

describe("repository skills", () => {
  test("[control:skills-one-source] the folder of Claude Code is a link to the one source folder", () => {
    const stat = lstatSync(join(REPO_ROOT, BRIDGE), { throwIfNoEntry: false });
    const target =
      stat?.isSymbolicLink() === true
        ? readlinkSync(join(REPO_ROOT, BRIDGE)).replaceAll("\\", "/")
        : undefined;
    expect(target === BRIDGE_TARGET ? "linked" : BRIDGE_REPAIR).toBe("linked");
  });

  test.each(skillNames())(
    "[control:skills-valid-head] %s has a head that each tool can read",
    (name) => {
      const text = read(`${SKILLS}/${name}/SKILL.md`);
      const head = headOf(text);
      expect(Object.keys(head).sort()).toEqual(["description", "name"]);
      expect(head.name).toBe(name);
      expect(name).toMatch(/^(?=.{1,64}$)[a-z0-9]+(?:-[a-z0-9]+)*$/);
      const description = String(head.description);
      expect(description).toMatch(/^[^<>]{1,1024}$/);
      expect(description).toContain("Use ");
      expect(text.split("\n").length).toBeLessThan(500);
    },
  );

  test.each([...markdownFiles(SKILLS), SHARED_STEPS])(
    "[control:skills-no-decay] %s names only files, commands and decisions that exist",
    (file) => {
      expect(problemsOf(file, read(file))).toEqual([]);
    },
  );

  test("[control:skills-decay-found] a wrong name in a skill is a problem", () => {
    const text = [
      "Read `apps/web/src/content/no-such-page.ts` and `packages/ui/src/index.ts#NoSuchPart`.",
      "Read `src/content/registry.ts` and `tests/gates.test.ts:12`.",
      "Run `bun run no:such-script` and `bun run --cwd packages/supabase no-such-script`.",
      "Follow [the pairs](references/no-such-file.md), [a part](SKILL.md#no-such-part), ADR 9999 and ADR 0046 D99.",
      '`import { NoSuchView } from "../apps/app/src/components/no-such-view";`',
      "```sh",
      "bun test ./tests/no-such.test.ts",
      "```",
      "These are right: `apps/web/src/content/<name>.ts`, `bun run check:static`, ADR 0046 D4 and [the rules](SKILL.md).",
    ].join("\n");
    const [name = ""] = skillNames();
    expect(problemsOf(`${SKILLS}/${name}/SKILL.md`, text).sort()).toEqual([
      "ADR 0046 D99 has no heading in docs/adr/0046-one-record-for-each-public-page.md",
      "ADR 9999 does not exist",
      "apps/app/src/components/no-such-view is no module",
      "apps/web/src/content/no-such-page.ts does not exist",
      "package.json has no script no:such-script",
      "packages/supabase/package.json has no script no-such-script",
      "packages/ui/src/index.ts does not contain NoSuchPart",
      "src/content/registry.ts is not a path from the root of the repository",
      "tests/gates.test.ts:12 has a line number, which goes stale",
      "tests/no-such.test.ts does not exist",
      "the link SKILL.md#no-such-part leads to no heading",
      "the link references/no-such-file.md leads to no file",
    ]);
  });

  test("[control:skills-in-agents-md] AGENTS.md gives each skill one row", () => {
    const listed = [
      ...read("AGENTS.md").matchAll(
        /^\| .+ \| \[`([a-z0-9-]+)`\]\(\.\/\.agents\/skills\/([a-z0-9-]+)\/SKILL\.md\) +\|$/gm,
      ),
    ].map(([, label, folder]) => {
      expect(label).toBe(folder);
      return folder;
    });
    expect(listed.sort()).toEqual(skillNames());
  });

  test("[control:skills-each-file-found] each reference file has a link in its SKILL.md", () => {
    const unlinked = skillNames().flatMap((name) => {
      const folder = `${SKILLS}/${name}`;
      const main = read(`${folder}/SKILL.md`);
      return markdownFiles(folder)
        .map((file) => relative(folder, file))
        .filter((file) => file !== "SKILL.md" && !main.includes(`](${file}`));
    });
    expect(unlinked).toEqual([]);
  });
});
