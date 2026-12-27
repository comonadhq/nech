import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gitEnvironment } from "../../../tooling/git-environment";
import { mergedPullRequests } from "../../../tooling/merged-pull-requests";
import { MAIN } from "../../../tooling/page-dates";

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

function repository() {
  const root = mkdtempSync(join(tmpdir(), "merged-pull-requests-"));
  folders.push(root);
  const git = (committed: string, ...args: readonly string[]) => {
    const { success, stderr } = Bun.spawnSync(["git", "-C", root, ...args], {
      env: {
        ...gitEnvironment(),
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
        GIT_COMMITTER_DATE: committed,
      },
    });
    if (!success) throw new Error(stderr.toString());
  };
  git("", "init", "--quiet");
  return {
    root,
    merge: (committed: string, subject: string) =>
      git(
        committed,
        "-c",
        "commit.gpgsign=false",
        "commit",
        "--quiet",
        "--no-verify",
        "--allow-empty",
        "-m",
        subject,
      ),
    publish: (commit = "HEAD") =>
      git("", "update-ref", "refs/remotes/origin/main", commit),
  };
}

describe("[control:public-merged-list] the list of merged pull requests", () => {
  test("it holds each pull request of main from 20 December 2026, with its day in UTC", () => {
    const { root, merge, publish } = repository();
    merge("2026-12-19T23:59:59Z", "fix(e2e): remove four races (#46)");
    merge("2026-12-20T00:00:00Z", "feat(ui): add a drawer (B01) (#47)");
    merge(
      "2026-12-24T23:30:00-02:00",
      "fix(db): keep the access (#100) (#108)",
    );
    merge("2026-12-24T12:00:00Z", "feat(app): share one link (#80)");
    merge("2026-12-25T12:00:00Z", "chore: a commit with no pull request");
    publish();
    merge("2026-12-25T13:00:00Z", "feat(web): not on main yet (#109)");
    expect(mergedPullRequests(MAIN, root)).toEqual([
      {
        number: 47,
        merged: "2026-12-20",
        title: "feat(ui): add a drawer (B01)",
      },
      { number: 80, merged: "2026-12-24", title: "feat(app): share one link" },
      {
        number: 108,
        merged: "2026-12-25",
        title: "fix(db): keep the access (#100)",
      },
    ]);
  });

  test("it holds a pull request that came with a merge commit", () => {
    const { root, merge, publish } = repository();
    merge("2026-12-25T12:00:00Z", "Merge pull request #109 from owner/branch");
    publish();
    expect(mergedPullRequests(MAIN, root)).toEqual([
      { number: 109, merged: "2026-12-25", title: "from owner/branch" },
    ]);
  });

  test("the queue of merges reads the commits that wait in front of it", () => {
    const { root, merge, publish } = repository();
    merge("2026-12-25T12:00:00Z", "feat(app): on main (#109)");
    publish();
    merge("2026-12-25T13:00:00Z", "feat(web): in the queue (#110)");
    expect(
      mergedPullRequests("HEAD", root).map(({ number }) => number),
    ).toEqual([109, 110]);
  });

  test("a clone without all commits stops with the command that repairs it", () => {
    const { root, merge } = repository();
    merge("2026-12-24T12:00:00Z", "feat(app): share one link (#80)");
    merge("2026-12-25T12:00:00Z", "feat(web): one more (#109)");
    const shallow = mkdtempSync(join(tmpdir(), "merged-pull-requests-"));
    folders.push(shallow);
    const { success, stderr } = Bun.spawnSync(
      ["git", "clone", "-q", "--depth=1", pathToFileURL(root).href, shallow],
      { env: gitEnvironment() },
    );
    expect(success, stderr.toString()).toBe(true);
    expect(() => mergedPullRequests("HEAD", shallow)).toThrow(
      "git fetch --unshallow origin main",
    );
  });
});
