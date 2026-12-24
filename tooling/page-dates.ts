import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { IsoDate } from "../apps/web/src/content/public-document";
import { PUBLIC_PATHS, publicDocument } from "../apps/web/src/content/registry";
import { documentMarkdown } from "../apps/web/src/lib/public-page/page-markdown";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DATES_FILE = "apps/web/src/content/page-dates.generated.ts";
const MAIN = "origin/main";

const LINK_TARGET = /\]\([^)\s]*\)/g;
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

export function wordsDigest(markdown: string): string {
  const words = markdown.replace(LINK_TARGET, "]").match(WORD) ?? [];
  return createHash("sha256")
    .update(words.join(" "))
    .digest("hex")
    .slice(0, 16);
}

export function currentWords(): ReadonlyMap<string, string> {
  return new Map(
    PUBLIC_PATHS.map((path) => {
      const document = publicDocument(path);
      const text = documentMarkdown({ path, document }, "full");
      return [path, wordsDigest(`${document.title}\n\n${text}`)];
    }),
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
