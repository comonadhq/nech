import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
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

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DATES_FILE = "apps/web/src/content/page-dates.generated.ts";
const MAIN = "origin/main";

const WORD = /[\p{L}\p{N}]+/gu;
const ROW =
  /^ {2}"([^"]+)": \{ updated: "(\d{4}-\d{2}-\d{2})", words: "([0-9a-f]{16})" \},$/gm;

export interface PageDateRow {
  readonly path: string;
  readonly updated: IsoDate;
  readonly words: string;
}

export type MainRows =
  | { readonly kind: "rows"; readonly rows: readonly PageDateRow[] }
  | { readonly kind: "first run" }
  | { readonly kind: "no ref" };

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
      return part.entries.flatMap(({ document, summary, facts }) =>
        part.look === "tiles"
          ? [document.label]
          : [document.title, summary, ...facts],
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
        group.endpointSummary,
        group.authNote,
        ...recipeSamples(group).flatMap(codeTexts),
      ]);
    case "sources":
      return part.sources.flatMap(({ mark, text }) => [
        mark,
        ...lineTexts(text),
      ]);
    case "reference":
      return part.entries.flatMap(({ name, access, summary, schema }) => [
        name,
        access,
        summary,
        ...(schema.kind === "inline" ? [JSON.stringify(schema.value)] : []),
      ]);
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

export function currentWords(): ReadonlyMap<string, string> {
  return new Map(
    PUBLIC_PATHS.map((path) => [path, wordsDigest(publicDocument(path))]),
  );
}

export function nextDates({
  words,
  main,
  file,
  today,
}: {
  readonly words: ReadonlyMap<string, string>;
  readonly main: MainRows;
  readonly file: readonly PageDateRow[];
  readonly today: IsoDate;
}): ReadonlyMap<string, Pick<PageDateRow, "updated" | "words">> {
  const rows = main.kind === "rows" ? [...main.rows, ...file] : file;
  return new Map(
    [...words].map(([path, digest]) => {
      const known = rows.filter((row) => row.path === path);
      const row =
        known.find((candidate) => candidate.words === digest) ??
        (main.kind === "first run" ? known[0] : undefined);
      return [path, { updated: row?.updated ?? today, words: digest }];
    }),
  );
}

function git(...args: readonly string[]): string | null {
  const { success, stdout } = Bun.spawnSync(["git", ...args], {
    cwd: REPO_ROOT,
    stderr: "ignore",
  });
  return success ? stdout.toString() : null;
}

function rowsOnMain(): MainRows {
  if (git("rev-parse", "--verify", "--quiet", MAIN) === null)
    return { kind: "no ref" };
  const source = git("show", `${MAIN}:${DATES_FILE}`);
  if (source === null) return { kind: "first run" };
  const rows = readRows(source);
  if (rows.length === 0) throw new Error(`${MAIN} has no row in ${DATES_FILE}`);
  return { kind: "rows", rows };
}

function currentDate(): IsoDate {
  const today = new Date().toISOString().slice(0, 10);
  if (!isIsoDate(today)) throw new Error(`Not a date: ${today}`);
  return today;
}

export function writePageDates({
  path = `${REPO_ROOT}${DATES_FILE}`,
  main = rowsOnMain(),
  today = currentDate(),
}: {
  readonly path?: string;
  readonly main?: MainRows;
  readonly today?: IsoDate;
} = {}): void {
  const dates = nextDates({
    words: currentWords(),
    main,
    file: readRows(readFileSync(path, "utf8")),
    today,
  });
  const rows = [...dates].map(
    ([page, { updated, words }]) =>
      `  ${JSON.stringify(page)}: { updated: "${updated}", words: "${words}" },`,
  );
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
