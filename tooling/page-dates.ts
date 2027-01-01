import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type {
  IsoDate,
  PublicDocument,
} from "../apps/web/src/content/public-document";
import { PUBLIC_PATHS, publicDocument } from "../apps/web/src/content/registry";
import {
  recipeSamples,
  SELF_MADE_RECIPE_GROUPS,
} from "../apps/web/src/lib/agent-guides";
import {
  plainText,
  readDocument,
  type Line,
  type Part,
  type ProseBlock,
  type Section,
} from "../apps/web/src/lib/public-page/read";
import { gitEnvironment } from "./git-environment";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const DATES_FILE = "apps/web/src/content/page-dates.generated.ts";
export const MAIN = "origin/main";

const WORD = /[\p{L}\p{N}]+/gu;
const ROW =
  /^ {2}"([^"]+)": \{ updated: "(\d{4}-\d{2}-\d{2})", words: "([0-9a-f]{16})" \},$/gm;

interface PageDateRow {
  readonly path: string;
  readonly updated: IsoDate;
  readonly words: string;
}

function isIsoDate(text: string): text is IsoDate {
  return /^\d{4}-\d{2}-\d{2}$/.test(text);
}

export function readRows(source: string): readonly PageDateRow[] {
  return [...source.matchAll(ROW)].flatMap(
    ([, path = "", updated = "", words = ""]) =>
      isIsoDate(updated) ? [{ path, updated, words }] : [],
  );
}

const lineTexts = (...lines: readonly Line[]) =>
  lines.map((line) => plainText(line));

const codeTexts = ({
  label,
  code,
}: {
  readonly label: string;
  readonly code: string;
}) => [label, code];

function proseTexts(blocks: readonly ProseBlock[]): readonly string[] {
  return blocks.flatMap((block): readonly string[] => {
    switch (block.kind) {
      case "paragraph":
        return lineTexts(block.children);
      case "subheading":
        return [block.title];
      case "quote":
        return proseTexts(block.blocks);
      case "list":
        return block.items.flatMap(proseTexts);
      case "table":
        return lineTexts(...block.header, ...block.rows.flat());
      default:
        return block satisfies never;
    }
  });
}

function partTexts(part: Part): readonly string[] {
  switch (part.kind) {
    case "prose":
    case "answer":
      return proseTexts(part.blocks);
    case "code":
      return codeTexts(part);
    case "rows":
      return part.rows.flatMap(({ term, detail, facts }) =>
        lineTexts(term, detail, ...facts),
      );
    case "pages":
      return part.entries.flatMap(({ document, name, summary, facts }) =>
        part.look === "tiles" ? [document.label] : [name, summary, ...facts],
      );
    case "steps":
      return part.steps.flatMap(({ title, body, codeSample }) => [
        title,
        ...lineTexts(body),
        ...(codeSample === undefined ? [] : codeTexts(codeSample)),
      ]);
    case "recipes":
      return SELF_MADE_RECIPE_GROUPS.flatMap((group) => [
        group.title,
        group.summary,
        ...group.endpoints,
        group.authNote,
        ...recipeSamples(group).flatMap(codeTexts),
      ]);
    case "sources":
      return part.sources.flatMap(({ mark, text }) => [
        mark,
        ...lineTexts(text),
      ]);
    case "reference":
      return part.entries.flatMap(
        ({ name, access, route = "", summary, schema }) => [
          name,
          access,
          route,
          summary,
          ...(schema.kind === "page" ? [] : [JSON.stringify(schema.value)]),
        ],
      );
    default:
      return part satisfies never;
  }
}

function sectionTexts(section: Section): readonly string[] {
  return [
    section.title,
    ...(section.kind === "text"
      ? section.parts.flatMap(partTexts)
      : section.changes.flatMap(
          ({ title, text, points, label, pullRequest }) => [
            ...lineTexts(title, text, ...points),
            label,
            String(pullRequest),
          ],
        )),
  ];
}

export function wordsDigest(document: PublicDocument): string {
  const { lead, facts, opening, sections } = readDocument(document);
  const text = [
    document.title,
    ...lineTexts(...(lead === null ? [] : [lead]), ...facts),
    ...opening.flatMap(partTexts),
    ...sections.flatMap(sectionTexts),
  ].join("\n");
  return createHash("sha256")
    .update((text.match(WORD) ?? []).join(" "))
    .digest("hex")
    .slice(0, 16);
}

export function pageWords(path: string, document: PublicDocument): string {
  try {
    return wordsDigest(document);
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    throw new Error(`${path}: ${reason}`, { cause });
  }
}

export function currentWords(): ReadonlyMap<string, string> {
  return new Map(
    PUBLIC_PATHS.map((path) => [path, publicDocument(path)] as const)
      .filter(([, { family }]) => family !== "changelog")
      .map(([path, document]) => [path, pageWords(path, document)]),
  );
}

export function runGit(root: string, ...args: readonly string[]) {
  const { success, stdout, stderr } = Bun.spawnSync(["git", ...args], {
    cwd: root,
    env: gitEnvironment(),
  });
  return {
    success,
    output: stdout.toString(),
    reason: stderr.toString().trim(),
  };
}

function rowsAt(root: string, commit: string): readonly PageDateRow[] | null {
  const { success, output } = runGit(root, "show", `${commit}:${DATES_FILE}`);
  if (!success) return null;
  const rows = readRows(output);
  if (rows.length === 0)
    throw new Error(`${commit} has no row in ${DATES_FILE}`);
  return rows;
}

function knownRows(
  root: string,
  file: readonly PageDateRow[],
): readonly PageDateRow[] {
  const main = runGit(root, "rev-parse", "--verify", "--quiet", MAIN);
  if (!main.success)
    throw new Error(
      main.reason === ""
        ? `${MAIN} is missing, so no page has a date to compare with. Run git fetch origin main:refs/remotes/${MAIN}`
        : `git cannot read ${root}. ${main.reason}`,
    );
  const published = rowsAt(root, MAIN);
  return published === null
    ? [...file, ...(rowsAt(root, "HEAD") ?? [])]
    : [...published, ...file];
}

function currentDate(): IsoDate {
  const today = new Date().toISOString().slice(0, 10);
  if (!isIsoDate(today)) throw new Error(`Not a date: ${today}`);
  return today;
}

export function writePageDates({
  root = REPO_ROOT,
  words = currentWords(),
  today = currentDate(),
}: {
  readonly root?: string;
  readonly words?: ReadonlyMap<string, string>;
  readonly today?: IsoDate;
} = {}): void {
  const path = join(root, DATES_FILE);
  const known = knownRows(root, readRows(readFileSync(path, "utf8")));
  const rows = [...words].map(([page, digest]) => {
    const updated =
      known.find((row) => row.path === page && row.words === digest)?.updated ??
      today;
    return `  ${JSON.stringify(page)}: { updated: "${updated}", words: "${digest}" },`;
  });
  writeFileSync(
    path,
    `import type { IsoDate } from "./public-document";

export const PAGE_DATES: Readonly<
  Record<string, { readonly updated: IsoDate; readonly words: string }>
> = {
${rows.join("\n")}
};
`,
  );
}

if (import.meta.main) writePageDates();
