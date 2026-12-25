import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitEnvironment } from "../../../tooling/git-environment";
import { mergedPullRequests } from "../../../tooling/merged-pull-requests";

test("[control:public-merged-list] the list holds each pull request of main from 20 December 2026, with its day in UTC", () => {
  const root = mkdtempSync(join(tmpdir(), "merged-pull-requests-"));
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
  const merge = (committed: string, subject: string) =>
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
    );
  try {
    git("", "init", "--quiet");
    merge("2026-12-19T23:59:59Z", "fix(e2e): remove four races (#46)");
    merge("2026-12-20T00:00:00Z", "feat(ui): add a drawer (B01) (#47)");
    merge(
      "2026-12-24T23:30:00-02:00",
      "fix(db): keep the access (#100) (#108)",
    );
    merge("2026-12-24T12:00:00Z", "feat(app): share one link (#80)");
    merge("2026-12-25T12:00:00Z", "chore: a commit with no pull request");
    git("", "update-ref", "refs/remotes/origin/main", "HEAD");
    merge("2026-12-25T13:00:00Z", "feat(web): not on main yet (#109)");
    expect(mergedPullRequests(root)).toEqual([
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
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
