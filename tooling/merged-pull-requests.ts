import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { MAIN, runGit } from "./page-dates";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const LIST_FILE = "apps/web/tests/merged-pull-requests.generated.ts";
const FIRST_DAY = "2026-12-20";
const SQUASHED_COMMIT = /^(\d+) (.+) \(#(\d+)\)$/gm;

const utcDay = (seconds: string) =>
  new Date(Number(seconds) * 1000).toISOString().slice(0, 10);

export function mergedPullRequests(root: string) {
  const log = runGit(root, "log", "--first-parent", "--format=%ct %s", MAIN);
  if (!log.success)
    throw new Error(`git cannot read the commits of ${MAIN}. ${log.reason}`);
  return [...log.output.matchAll(SQUASHED_COMMIT)]
    .map(([, seconds = "", title = "", number = ""]) => ({
      number: Number(number),
      merged: utcDay(seconds),
      title,
    }))
    .filter(({ merged }) => merged >= FIRST_DAY)
    .toSorted((a, b) => a.number - b.number);
}

export function writeMergedPullRequests(): void {
  writeFileSync(
    join(REPO_ROOT, LIST_FILE),
    `import type { IsoDate } from "../src/content/public-document";

export const MERGED_PULL_REQUESTS: readonly {
  readonly number: number;
  readonly merged: IsoDate;
  readonly title: string;
}[] = ${JSON.stringify(mergedPullRequests(REPO_ROOT), null, 2)};
`,
  );
}
