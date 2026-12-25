import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAIN, runGit } from "./page-dates";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
export const LIST_FILE = "apps/web/tests/merged-pull-requests.generated.ts";
const FIRST_DAY = "2026-12-20";
const SQUASHED_COMMIT = /^(\d+) (.+) \(#(\d+)\)$/gm;
const MERGE_COMMIT = /^(\d+) Merge pull request #(\d+) (.+)$/gm;
const LISTED_NUMBER = /^ {4}"number": (\d+),$/gm;

const utcDay = (seconds: string) =>
  new Date(Number(seconds) * 1000).toISOString().slice(0, 10);

export function mergedPullRequests(root: string) {
  const log = runGit(root, "log", "--first-parent", "--format=%ct %s", MAIN);
  if (!log.success)
    throw new Error(`git cannot read the commits of ${MAIN}. ${log.reason}`);
  const commits = log.output.replace(MERGE_COMMIT, "$1 $3 (#$2)");
  return [...commits.matchAll(SQUASHED_COMMIT)]
    .map(([, seconds = "", title = "", number = ""]) => ({
      number: Number(number),
      merged: utcDay(seconds),
      title,
    }))
    .filter(({ merged }) => merged >= FIRST_DAY)
    .toSorted((a, b) => a.number - b.number);
}

export function writeMergedPullRequests(root = REPO_ROOT): void {
  const path = join(root, LIST_FILE);
  const merged = mergedPullRequests(root);
  const onMain = new Set(merged.map(({ number }) => number));
  const lost = [...readFileSync(path, "utf8").matchAll(LISTED_NUMBER)]
    .map(([, number]) => Number(number))
    .filter((number) => !onMain.has(number));
  if (lost.length > 0)
    throw new Error(
      `${MAIN} does not have #${lost.join(", #")}. Run git fetch origin main, or git fetch --unshallow origin main in a shallow clone`,
    );
  writeFileSync(
    path,
    `import type { IsoDate } from "../src/content/public-document";

export const MERGED_PULL_REQUESTS: readonly {
  readonly number: number;
  readonly merged: IsoDate;
  readonly title: string;
}[] = ${JSON.stringify(merged, null, 2)};
`,
  );
}
