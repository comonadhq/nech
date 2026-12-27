import { readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { NECH_WEBSITE_URL } from "@nech/contracts";
import { isRecord } from "@nech/runtime";
import { DATES_FILE, readRows, runGit } from "./page-dates";
import type { Result } from "./result";

type Transport = (request: Request) => Promise<Response>;
type PageWords = ReadonlyMap<string, string>;
type Addresses = readonly string[];

type Outcome =
  | {
      readonly kind: "sent";
      readonly status: number;
      readonly addresses: Addresses;
    }
  | { readonly kind: "unchanged" }
  | { readonly kind: "unread"; readonly reason: string }
  | {
      readonly kind: "refused";
      readonly reason: string;
      readonly addresses: Addresses;
    };

interface Steps {
  readonly lastAnnounced: () => Promise<Result<string | null, string>>;
  readonly pagesBefore: (commit: string) => Result<PageWords, string>;
  readonly pagesNow: () => Result<PageWords, string>;
  readonly post: (addresses: Addresses) => Promise<Result<number, string>>;
}

interface GitHub {
  readonly api: string;
  readonly repository: string;
  readonly token: string;
}

interface Deploy {
  readonly root: string;
  readonly endpoint: string;
  readonly github: GitHub;
  readonly send: Transport;
}

export const ANNOUNCE_JOB = "announce-pages";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const LISTED_PAGE = /^ {2}"/gm;
const DEPLOY_TITLE = /^deploy ([0-9a-f]{40})$/;
const CHANGELOG_FILE = "apps/web/src/content/changelog.ts";
const KEY_FILE = /^([0-9a-f]{32})\.txt$/;
const RUNS_TO_READ = 30;

const failed = (error: string) => ({ ok: false, error }) as const;

export function changedAddresses(before: PageWords, now: PageWords): Addresses {
  return [...new Set([...now.keys(), ...before.keys()])]
    .filter((path) => before.get(path) !== now.get(path))
    .map((path) => `${NECH_WEBSITE_URL}${path}`);
}

export function readPageList(source: string): Result<PageWords, string> {
  const rows = readRows(source);
  const listed = source.match(LISTED_PAGE)?.length ?? 0;
  return rows.length > 0 && rows.length === listed
    ? { ok: true, value: new Map(rows.map(({ path, words }) => [path, words])) }
    : failed(`${rows.length} of ${listed} pages in the list are readable.`);
}

const announcement = (key: string, urlList: Addresses) => ({
  host: new URL(NECH_WEBSITE_URL).host,
  key,
  urlList,
});

export async function announce(steps: Steps): Promise<Outcome> {
  const last = await steps.lastAnnounced();
  if (!last.ok) return { kind: "unread", reason: last.error };
  const before: Result<PageWords, string> =
    last.value === null
      ? { ok: true, value: new Map() }
      : steps.pagesBefore(last.value);
  if (!before.ok) return { kind: "unread", reason: before.error };
  const now = steps.pagesNow();
  if (!now.ok) return { kind: "unread", reason: now.error };
  const addresses = changedAddresses(before.value, now.value);
  if (addresses.length === 0) return { kind: "unchanged" };
  const answer = await steps.post(addresses);
  return answer.ok
    ? { kind: "sent", status: answer.value, addresses }
    : { kind: "refused", reason: answer.error, addresses };
}

function pageListAt(root: string, commit: string): Result<string, string> {
  const file = runGit(root, "ls-tree", "--name-only", commit, "--", DATES_FILE);
  if (!file.success)
    return failed(`git cannot read the commit ${commit}. ${file.reason}`);
  if (file.output === "") return { ok: true, value: "" };
  const list = runGit(root, "show", `${commit}:${DATES_FILE}`);
  return list.success
    ? { ok: true, value: list.output }
    : failed(`git cannot read the list of ${commit}. ${list.reason}`);
}

function withChangelog(root: string, commit: string, pages: PageWords) {
  const file = `${commit}:${CHANGELOG_FILE}`;
  const { success, output } = runGit(root, "rev-parse", "--verify", file);
  return success ? new Map([...pages, ["/changelog", output.trim()]]) : pages;
}

function pagesBefore(root: string, commit: string): Result<PageWords, string> {
  const list = pageListAt(root, commit);
  if (!list.ok) return list;
  const pages = readPageList(list.value);
  return {
    ok: true,
    value: pages.ok ? withChangelog(root, commit, pages.value) : new Map(),
  };
}

function pagesNow(root: string): Result<PageWords, string> {
  const list = pageListAt(root, "HEAD");
  if (!list.ok) return list;
  const pages = readPageList(list.value);
  return pages.ok
    ? { ok: true, value: withChangelog(root, "HEAD", pages.value) }
    : pages;
}

async function answerFrom(
  name: string,
  send: Transport,
  request: Request,
): Promise<Result<Response, string>> {
  try {
    return { ok: true, value: await send(request) };
  } catch (cause) {
    const reason = cause instanceof Error ? cause.message : String(cause);
    return failed(`${name} gave no answer (${reason}).`);
  }
}

function gitHubReader({ api, repository, token }: GitHub, send: Transport) {
  const deadline = AbortSignal.timeout(60_000);
  return async (
    path: string,
    list: string,
  ): Promise<Result<readonly Readonly<Record<string, unknown>>[], string>> => {
    const answer = await answerFrom(
      "GitHub",
      send,
      new Request(`${api}/repos/${repository}/actions/${path}`, {
        headers: {
          accept: "application/vnd.github+json",
          authorization: `Bearer ${token}`,
        },
        signal: deadline,
      }),
    );
    if (!answer.ok) return answer;
    if (answer.value.status !== 200)
      return failed(`GitHub answered with HTTP ${answer.value.status}.`);
    const body: unknown = await answer.value.json().catch(() => null);
    const records = isRecord(body) ? body[list] : null;
    return Array.isArray(records) && records.every(isRecord)
      ? { ok: true, value: records }
      : failed(`GitHub sent no list of ${list}.`);
  };
}

async function lastAnnounced(
  github: GitHub,
  send: Transport,
): Promise<Result<string | null, string>> {
  const read = gitHubReader(github, send);
  const listed = await read(
    `workflows/deploy.yml/runs?branch=main&status=success&per_page=${RUNS_TO_READ}`,
    "workflow_runs",
  );
  if (!listed.ok) return listed;
  const runs: { id: number; title: string; startedAt: string }[] = [];
  for (const { id, display_title: title, run_started_at: at } of listed.value) {
    if (
      typeof id !== "number" ||
      typeof title !== "string" ||
      typeof at !== "string"
    )
      return failed("GitHub sent a run with no number, title or start.");
    runs.push({ id, title, startedAt: at });
  }
  runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  for (const { id, title } of runs) {
    const commit = DEPLOY_TITLE.exec(title)?.[1];
    if (commit === undefined) continue;
    const jobs = await read(
      `runs/${id}/jobs?filter=latest&per_page=100`,
      "jobs",
    );
    if (!jobs.ok) return jobs;
    if (
      jobs.value.some(
        ({ name, conclusion }) =>
          name === ANNOUNCE_JOB && conclusion === "success",
      )
    )
      return { ok: true, value: commit };
  }
  return { ok: true, value: null };
}

function keyIn(root: string): string {
  const [key, ...others] = readdirSync(join(root, "apps/web/public")).flatMap(
    (name) => KEY_FILE.exec(name)?.[1] ?? [],
  );
  if (key === undefined || others.length > 0)
    throw new Error("The website must have one IndexNow key file");
  return key;
}

export function announceDeploy({
  root,
  endpoint,
  github,
  send,
}: Deploy): Promise<Outcome> {
  const key = keyIn(root);
  return announce({
    lastAnnounced: () => lastAnnounced(github, send),
    pagesBefore: (commit) => pagesBefore(root, commit),
    pagesNow: () => pagesNow(root),
    post: async (addresses) => {
      const answer = await answerFrom(
        "IndexNow",
        send,
        new Request(endpoint, {
          method: "POST",
          headers: { "content-type": "application/json; charset=utf-8" },
          body: JSON.stringify(announcement(key, addresses)),
          redirect: "manual",
          signal: AbortSignal.timeout(20_000),
        }),
      );
      if (!answer.ok) return answer;
      const { status } = answer.value;
      return status === 200 || status === 202
        ? { ok: true, value: status }
        : failed(`IndexNow answered with HTTP ${status}.`);
    },
  });
}

function report(outcome: Outcome): void {
  switch (outcome.kind) {
    case "sent":
      console.log(
        `IndexNow took ${outcome.addresses.length} addresses with HTTP ${outcome.status}:\n${outcome.addresses.join("\n")}`,
      );
      return;
    case "unchanged":
      console.log("No page changed its words, so nothing was sent.");
      return;
    case "unread":
      console.error(
        `Nothing was sent. ${outcome.reason} The next deploy tries again.`,
      );
      process.exitCode = 1;
      return;
    case "refused":
      console.error(
        `${outcome.reason} The next deploy sends these ${outcome.addresses.length} addresses again:\n${outcome.addresses.join("\n")}`,
      );
      process.exitCode = 1;
      return;
    default:
      return outcome satisfies never;
  }
}

if (import.meta.main) {
  const { endpoint } = parseArgs({
    options: { endpoint: { type: "string" } },
  }).values;
  const {
    GITHUB_API_URL: api,
    GITHUB_REPOSITORY: repository,
    GH_TOKEN: token,
  } = process.env;
  if (
    endpoint === undefined ||
    api === undefined ||
    repository === undefined ||
    token === undefined
  )
    throw new Error(
      "Usage: GITHUB_API_URL=<address> GITHUB_REPOSITORY=<owner/name> GH_TOKEN=<token> bun tooling/index-now.ts --endpoint <address>",
    );
  report(
    await announceDeploy({
      root: REPO_ROOT,
      endpoint,
      github: { api, repository, token },
      send: fetch,
    }),
  );
}
