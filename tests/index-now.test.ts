import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PUBLIC_PATHS } from "../apps/web/src/content/registry";
import { gitEnvironment } from "../tooling/git-environment";
import {
  announce,
  ANNOUNCE_JOB,
  announceDeploy,
  changedAddresses,
  readPageList,
} from "../tooling/index-now";
import { DATES_FILE } from "../tooling/page-dates";

const REPO_ROOT = resolve(import.meta.dir, "..");
const SITE = "https://nech.ai";
const ENDPOINT = "https://index.example.test/indexnow";
const GITHUB = {
  api: "https://github.example.test",
  repository: "owner/repository",
  token: "read-only-token",
};
const KEY = "0123456789abcdef0123456789abcdef";
const DAY = "2026-12-24";
const [ONE, TWO, THREE] = ["1", "2", "3"].map((digit) => digit.repeat(16));

const listOf = (
  words: Readonly<Record<string, string | undefined>>,
  updated = DAY,
) => `import type { IsoDate } from "./public-document";

export const PAGE_DATES: Readonly<
  Record<string, { readonly updated: IsoDate; readonly words: string }>
> = {
${Object.entries(words)
  .map(
    ([path, digest]) =>
      `  "${path}": { updated: "${updated}", words: "${digest}" },`,
  )
  .join("\n")}
};
`;

const FIRST = listOf({ "/": ONE, "/terms": ONE, "/old": ONE });
const SECOND = listOf({ "/": ONE, "/terms": TWO, "/new": THREE });
const CHANGED = [`${SITE}/terms`, `${SITE}/new`, `${SITE}/old`];

const folders: string[] = [];
afterAll(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

function history(...lists: readonly (string | null)[]) {
  const root = mkdtempSync(join(tmpdir(), "nech-index-now-"));
  folders.push(root);
  const git = (...args: readonly string[]) => {
    const { success, stdout, stderr } = Bun.spawnSync(["git", ...args], {
      cwd: root,
      env: {
        ...gitEnvironment(),
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
    if (!success) throw new Error(stderr.toString());
    return stdout.toString().trim();
  };
  const write = (name: string, text: string) => {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), text);
  };
  git("init", "-q", "-b", "main");
  write(`apps/web/public/${KEY}.txt`, `${KEY}\n`);
  const save = (name: string, text: string) => {
    write(name, text);
    git("add", ".");
    git("commit", "-q", "-m", name);
    return git("rev-parse", "HEAD");
  };
  const commits = lists.map((list, index) => {
    if (list !== null) write(DATES_FILE, list);
    return save("README.md", String(index));
  });
  return { root, commits, save };
}

interface Run {
  readonly commit: string;
  readonly announced: string | null;
  readonly startedAt?: string;
}

function network(
  runs: readonly Run[] | Response,
  answer: () => Response | Promise<Response> = () =>
    new Response(null, { status: 200 }),
) {
  const reads: string[] = [];
  const posts: unknown[] = [];
  const send = async (request: Request): Promise<Response> => {
    const { origin, pathname, search, searchParams } = new URL(request.url);
    if (request.url === ENDPOINT) {
      posts.push({
        method: request.method,
        type: request.headers.get("content-type"),
        body: await request.json(),
      });
      return answer();
    }
    if (origin !== GITHUB.api) throw new Error(`Unexpected ${request.url}`);
    expect(request.headers.get("authorization")).toBe(`Bearer ${GITHUB.token}`);
    reads.push(`${pathname}${search}`);
    if (runs instanceof Response) return runs.clone();
    const job = /\/actions\/runs\/(\d+)\/jobs$/.exec(pathname);
    if (job === null)
      return Response.json({
        workflow_runs: runs
          .map(({ commit, startedAt }, id) => ({
            id,
            display_title: `deploy ${commit}`,
            run_started_at:
              startedAt ??
              `2026-12-24T12:${String(59 - id).padStart(2, "0")}:00Z`,
          }))
          .slice(0, Number(searchParams.get("per_page"))),
      });
    const announced = runs[Number(job[1])]?.announced ?? null;
    return Response.json({
      jobs: [
        { name: "smoke", conclusion: "success" },
        ...(announced === null
          ? []
          : [{ name: ANNOUNCE_JOB, conclusion: announced }]),
      ],
    });
  };
  return { send, reads, posts };
}

const postOf = (urlList: readonly string[]) => ({
  method: "POST",
  type: "application/json; charset=utf-8",
  body: { host: "nech.ai", key: KEY, urlList },
});

const deploy = (root: string, { send }: ReturnType<typeof network>) =>
  announceDeploy({ root, endpoint: ENDPOINT, github: GITHUB, send });

describe("[control:public-index-changes] the addresses that changed", () => {
  const words = (list: string) => {
    const read = readPageList(list);
    if (!read.ok) throw new Error(read.error);
    return read.value;
  };

  test("new words, a new page and a page that is gone are changes", () => {
    expect(changedAddresses(words(FIRST), words(SECOND))).toEqual(CHANGED);
    expect(changedAddresses(new Map(), words(SECOND))).toEqual([
      `${SITE}/`,
      `${SITE}/terms`,
      `${SITE}/new`,
    ]);
  });

  test("a new date or a new order with the same words is no change", () => {
    const moved = listOf(
      { "/old": ONE, "/terms": ONE, "/": ONE },
      "2026-12-25",
    );
    expect(changedAddresses(words(FIRST), words(moved))).toEqual([]);
  });

  test.each([
    ["is empty", ""],
    ["has no page", listOf({})],
    [
      "has one page in another form",
      SECOND.replace('"/new": { updated', '"/new": {\n    updated'),
    ],
  ])("a list that %s cannot be read", (_name, list) => {
    expect(readPageList(list).ok).toBe(false);
  });
});

describe("[control:public-index-now] the order of the effects", () => {
  const pages = new Map([["/terms", TWO ?? ""]]);

  function recorder(changes: {
    readonly last?: string;
    readonly before?: string | typeof pages;
    readonly now?: string | typeof pages;
    readonly post?: string;
  }) {
    const effects: string[] = [];
    const read = (list: string | typeof pages) =>
      typeof list === "string"
        ? ({ ok: false, error: list } as const)
        : ({ ok: true, value: list } as const);
    const { last, before = new Map(), now = pages, post } = changes;
    return {
      effects,
      steps: {
        lastAnnounced: async () => {
          effects.push("read the last announced deploy");
          return last === undefined
            ? ({ ok: true, value: "a1" } as const)
            : ({ ok: false, error: last } as const);
        },
        pagesBefore: (commit: string) => {
          effects.push(`read ${commit}`);
          return read(before);
        },
        pagesNow: () => {
          effects.push("read HEAD");
          return read(now);
        },
        post: async (addresses: readonly string[]) => {
          effects.push(`post ${addresses.join(" ")}`);
          return post === undefined
            ? ({ ok: true, value: 200 } as const)
            : ({ ok: false, error: post } as const);
        },
      },
    };
  }
  const reads = ["read the last announced deploy", "read a1", "read HEAD"];
  const post = `post ${SITE}/terms`;

  test("both states are read before one post", async () => {
    const { steps, effects } = recorder({});
    expect(await announce(steps)).toEqual({
      kind: "sent",
      status: 200,
      addresses: [`${SITE}/terms`],
    });
    expect(effects).toEqual([...reads, post]);
  });

  test("equal states send no post", async () => {
    const { steps, effects } = recorder({ before: pages });
    expect(await announce(steps)).toEqual({ kind: "unchanged" });
    expect(effects).toEqual(reads);
  });

  test.each([
    ["the last deploy", { last: "no answer" }, reads.slice(0, 1), "no answer"],
    ["the old list", { before: "bad list" }, reads.slice(0, 2), "bad list"],
    ["the new list", { now: "bad list" }, reads, "bad list"],
  ] as const)(
    "without %s nothing is sent",
    async (_name, changes, expected, reason) => {
      const { steps, effects } = recorder(changes);
      expect(await announce(steps)).toEqual({ kind: "unread", reason });
      expect(effects).toEqual([...expected]);
    },
  );

  test("a retry after a refused post sends the same addresses", async () => {
    const { steps, effects } = recorder({ post: "HTTP 429" });
    const refused = {
      kind: "refused",
      reason: "HTTP 429",
      addresses: [`${SITE}/terms`],
    } as const;
    expect(await announce(steps)).toEqual(refused);
    expect(await announce(steps)).toEqual(refused);
    expect(effects).toEqual([...reads, post, ...reads, post]);
  });
});

describe("[control:public-index-last-deploy] the last announced deploy", () => {
  test("a deploy sends the changes since the last deploy that IndexNow took", async () => {
    const { root, commits } = history(FIRST, SECOND, SECOND);
    const [first = "", second = ""] = commits;
    const site = network([
      { commit: second, announced: "failure" },
      { commit: second, announced: "skipped" },
      { commit: first, announced: "success" },
      { commit: second, announced: "success" },
    ]);
    expect(await deploy(root, site)).toEqual({
      kind: "sent",
      status: 200,
      addresses: CHANGED,
    });
    expect(site.posts).toEqual([postOf(CHANGED)]);
    expect(site.reads).toEqual([
      "/repos/owner/repository/actions/workflows/deploy.yml/runs?branch=main&status=success&per_page=30",
      ...[0, 1, 2].map(
        (id) =>
          `/repos/owner/repository/actions/runs/${id}/jobs?filter=latest&per_page=100`,
      ),
    ]);
  });

  test("a new entry of the changelog sends the page of the changelog", async () => {
    const { root, commits, save } = history(FIRST);
    const before = save("apps/web/src/content/changelog.ts", "one entry");
    save("apps/web/src/content/changelog.ts", "two entries");
    const changelog = { addresses: [`${SITE}/changelog`] };
    const site = network([{ commit: before, announced: "success" }]);
    expect(await deploy(root, site)).toMatchObject(changelog);
    const [first = ""] = commits;
    const later = network([{ commit: first, announced: "success" }]);
    expect(await deploy(root, later)).toMatchObject(changelog);
  });

  test("an old deploy that ran again later is the last one", async () => {
    const { root, commits } = history(FIRST, SECOND);
    const [first = "", second = ""] = commits;
    const site = network([
      { commit: second, announced: "success" },
      {
        commit: first,
        announced: "success",
        startedAt: "2026-12-24T23:00:00Z",
      },
    ]);
    expect(await deploy(root, site)).toMatchObject({ addresses: CHANGED });
  });

  test("all addresses go out when none of the 30 newest deploys was announced", async () => {
    const { root, commits } = history(FIRST, SECOND);
    const [first = "", second = ""] = commits;
    const refused = Array.from({ length: 30 }, () => ({
      commit: second,
      announced: "failure",
    }));
    const announced = { commit: first, announced: "success" };
    expect(
      await deploy(root, network([...refused.slice(1), announced])),
    ).toMatchObject({ addresses: CHANGED });
    expect(await deploy(root, network([...refused, announced]))).toMatchObject({
      addresses: [`${SITE}/`, `${SITE}/terms`, `${SITE}/new`],
    });
  });

  test("all addresses go out when no deploy was announced or the last one has no list", async () => {
    const { root, commits } = history(null, SECOND);
    const [first = ""] = commits;
    const all = [`${SITE}/`, `${SITE}/terms`, `${SITE}/new`];
    for (const announced of [null, "success"]) {
      const site = network([{ commit: first, announced }]);
      expect(await deploy(root, site)).toMatchObject({ addresses: all });
      expect(site.posts).toEqual([postOf(all)]);
    }
  });

  test.each([
    ["GitHub refuses the read", () => new Response(null, { status: 403 })],
    ["GitHub sends another form", () => Response.json({ workflow_runs: [{}] })],
    ["GitHub sends no JSON", () => new Response("<html>")],
  ])("nothing is sent when %s", async (_name, answer) => {
    const { root } = history(SECOND);
    const site = network(answer());
    expect(await deploy(root, site)).toMatchObject({ kind: "unread" });
    expect(site.posts).toEqual([]);
  });

  test("nothing is sent when git cannot read the last announced commit", async () => {
    const { root } = history(SECOND);
    const site = network([{ commit: "f".repeat(40), announced: "success" }]);
    expect(await deploy(root, site)).toMatchObject({ kind: "unread" });
    expect(site.posts).toEqual([]);
  });

  test.each([
    ["no list", null],
    ["an empty list", listOf({})],
    ["a list in another form", listOf({ "/terms": "1".repeat(12) })],
  ])("nothing is sent when this deploy has %s", async (_name, list) => {
    const { root } = history(list);
    const site = network([]);
    expect(await deploy(root, site)).toMatchObject({ kind: "unread" });
    expect(site.posts).toEqual([]);
  });

  test("after a change of the form of the list, one deploy sends all addresses and the next one only its changes", async () => {
    const oldForm = listOf({ "/": "1".repeat(12), "/terms": "1".repeat(12) });
    const { root, commits } = history(oldForm, FIRST);
    const [first = "", second = ""] = commits;
    const announced = { commit: first, announced: "success" };
    expect(await deploy(root, network([announced]))).toMatchObject({
      kind: "sent",
      addresses: [`${SITE}/`, `${SITE}/terms`, `${SITE}/old`],
    });
    expect(
      await deploy(
        root,
        network([{ commit: second, announced: "success" }, announced]),
      ),
    ).toEqual({ kind: "unchanged" });
  });
});

describe("[control:public-index-answer] the answer of IndexNow", () => {
  const { root } = history(listOf({ "/": ONE }));

  test.each([200, 202])("HTTP %p is a success", async (status) => {
    const site = network([], () => new Response(null, { status }));
    expect(await deploy(root, site)).toEqual({
      kind: "sent",
      status,
      addresses: [`${SITE}/`],
    });
  });

  test.each([
    [
      "a refused post",
      () => new Response("details", { status: 403 }),
      "IndexNow answered with HTTP 403.",
    ],
    [
      "a redirect",
      () => Response.redirect(`${SITE}/`, 307),
      "IndexNow answered with HTTP 307.",
    ],
    [
      "a network fault",
      () => Promise.reject(new TypeError("Unable to connect")),
      "IndexNow gave no answer (Unable to connect).",
    ],
  ])(
    "%s keeps the addresses for the next deploy",
    async (_name, answer, reason) => {
      const site = network([], answer);
      expect(await deploy(root, site)).toEqual({
        kind: "refused",
        reason,
        addresses: [`${SITE}/`],
      });
      expect(site.posts).toHaveLength(1);
    },
  );
});

describe("[control:public-index-tool] the tool in the workflow", () => {
  async function run(status: number) {
    const posts: unknown[] = [];
    using server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: async (request) => {
        if (request.method === "GET")
          return Response.json({ workflow_runs: [] });
        posts.push(await request.json());
        return new Response(null, { status });
      },
    });
    const tool = Bun.spawn(
      [
        "bun",
        join(REPO_ROOT, "tooling/index-now.ts"),
        "--endpoint",
        `${server.url.origin}/indexnow`,
      ],
      {
        env: {
          ...gitEnvironment(),
          GITHUB_API_URL: server.url.origin,
          GITHUB_REPOSITORY: "owner/repository",
          GH_TOKEN: "read-only-token",
        },
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [output, problems, exitCode] = await Promise.all([
      new Response(tool.stdout).text(),
      new Response(tool.stderr).text(),
      tool.exited,
    ]);
    return { posts, output, problems, exitCode };
  }
  const all = [
    ...PUBLIC_PATHS.filter((path) => path !== "/changelog"),
    "/changelog",
  ].map((path) => `${SITE}${path}`);
  const [keyFile = ""] = readdirSync(join(REPO_ROOT, "apps/web/public")).filter(
    (name) => name.endsWith(".txt"),
  );

  test("the first run sends each public address with the live key", async () => {
    const { posts, output, problems, exitCode } = await run(202);
    expect(posts).toEqual([
      { host: "nech.ai", key: keyFile.replace(".txt", ""), urlList: all },
    ]);
    expect(output).toBe(
      `IndexNow took ${all.length} addresses with HTTP 202:\n${all.join("\n")}\n`,
    );
    expect([problems, exitCode]).toEqual(["", 0]);
  });

  test("a refused post names the reason and the addresses, and the job does not count as announced", async () => {
    const { posts, output, problems, exitCode } = await run(429);
    expect(posts).toHaveLength(1);
    expect(problems).toBe(
      `IndexNow answered with HTTP 429. The next deploy sends these ${all.length} addresses again:\n${all.join("\n")}\n`,
    );
    expect([output, exitCode]).toEqual(["", 1]);
  });
});
