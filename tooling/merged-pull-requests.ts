import { fileURLToPath } from "node:url";
import { MAIN, runGit } from "./page-dates";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIRST_DAY = "2026-12-20";
const SQUASHED_COMMIT = /^(\d+) (.+) \(#(\d+)\)$/gm;
const MERGE_COMMIT = /^(\d+) Merge pull request #(\d+) (.+)$/gm;

const utcDay = (seconds: string) =>
  new Date(Number(seconds) * 1000).toISOString().slice(0, 10);

export function mergedPullRequests(tip = MAIN, root = REPO_ROOT) {
  if (runGit(root, "rev-parse", "--is-shallow-repository").output === "true\n")
    throw new Error(
      "This clone does not have all commits. Run git fetch --unshallow origin main",
    );
  const log = runGit(root, "log", "--first-parent", "--format=%ct %s", tip);
  if (!log.success)
    throw new Error(`git cannot read the commits of ${tip}. ${log.reason}`);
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
