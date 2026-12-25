import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
export const SKILLS = ".agents/skills";
const BRIDGE = ".claude/skills";
const BRIDGE_TARGET = "../.agents/skills";
export const SHARED_STEPS = "docs/agents/finish-a-change.md";

const BRIDGE_REPAIR = `${BRIDGE} must be a git link to ${BRIDGE_TARGET}. Here it is a normal file or a different link, so Claude Code finds no skill. On Windows, turn on Developer Mode, run "git config core.symlinks true", and then "git checkout -- ${BRIDGE}".`;

const REPO_PATH =
  /^(?:\.\/)?((?:apps|packages|tooling|tests|docs|formal|infrastructure|\.github|\.agents|\.claude)(?:\/[^\s"'`|;,]*)?|(?:AGENTS|CONTEXT|README|NOTICE)\.md|package\.json|lefthook\.yml)$/;
const PATH_WITH_NO_ROOT =
  /^(?!\.{0,2}\/|\.scratch\/)[\w.-]+\/[\w./-]+\.(?:tsx?|sql|css|md)$/;
const FENCE = /^ *```\w*\n([^]*?)^ *```$/gm;
const IMPORT_IN_A_SAMPLE = /^\.\.\/((?:apps|packages)\/\S+)$/;

export const read = (path: string) =>
  readFileSync(join(REPO_ROOT, path), "utf8");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function skillNames(): string[] {
  return readdirSync(join(REPO_ROOT, SKILLS)).sort();
}

export function markdownFiles(folder: string): string[] {
  return readdirSync(join(REPO_ROOT, folder), {
    recursive: true,
    encoding: "utf8",
  })
    .filter((name) => name.endsWith(".md"))
    .map((name) => `${folder}/${name.replaceAll("\\", "/")}`)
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

export interface SkillFile {
  readonly path: string;
  readonly text: string;
}

export function problemsOf({ path, text }: SkillFile): string[] {
  const fences = [...text.matchAll(FENCE)];
  const prose = text.replace(FENCE, "");
  const spans = [...prose.matchAll(/`([^`\n]+)`/g)];
  const links = [...prose.matchAll(/\]\(([^)\s]+)\)/g)];
  return [
    ...[...fences, ...spans].flatMap(([, code = ""]) => codeProblems(code)),
    ...links.flatMap(([, target = ""]) => linkProblem(path, target) ?? []),
    ...decisionProblems(text),
  ];
}

export function headOf(text: string): Record<string, unknown> {
  const head: unknown = Bun.YAML.parse(
    /^---\n([^]*?)\n---\n/.exec(text)?.[1] ?? "",
  );
  return isRecord(head) ? head : {};
}

export function bridgeProblem(bridge = BRIDGE): string | undefined {
  const stat = lstatSync(join(REPO_ROOT, bridge), { throwIfNoEntry: false });
  const target =
    stat?.isSymbolicLink() === true
      ? readlinkSync(join(REPO_ROOT, bridge)).replaceAll("\\", "/")
      : undefined;
  return target === BRIDGE_TARGET ? undefined : BRIDGE_REPAIR;
}
