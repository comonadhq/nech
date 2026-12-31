import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliDeps } from "../src/cli";
import {
  exitCodeFor,
  parseCliFailure,
  planRetry,
  type ExitCode,
} from "../src/http";
import { operation } from "../src/operations";

const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const token = "nech_pat_testSecret";
const roots: string[] = [];
afterEach(() => {
  for (const dir of roots.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
const key = ["--idempotency-key", "first"];
const send = ["messages", "send", "--conversation", id, "--text-stdin"];
const update = ["memories", "update", id, "--expected-version", "4"];
const resolve = [
  "memories",
  "resolve",
  id,
  "--expected-version",
  "4",
  "--resolution",
  "updated",
];
const head = {
  title: "old",
  summary: "info",
  body: "text",
  tags: ["a", "b", "c"],
  knowledgeDomains: ["books", "tools"],
};
const detail = {
  record: { ...head, currentVersion: 4 },
  latestSources: [{ redacted: true }, { redacted: false }],
};
function failure(
  status: number,
  code = "TEST",
  message = "test",
  details?: unknown,
) {
  return Response.json({ error: { code, message, details } }, { status });
}
export function setup() {
  const HOME = mkdtempSync(join(tmpdir(), "nech-cli-"));
  roots.push(HOME);
  const dir = join(HOME, ".local/state/nech/replay");
  const files = () =>
    existsSync(dir)
      ? readdirSync(dir)
          .filter((name) => name.endsWith(".json"))
          .map((name) => join(dir, name))
      : [];
  const file = () => {
    const [first] = files();
    if (!first) throw new Error("Missing replay file");
    return first;
  };
  const bytes = () => readFileSync(file(), "utf8");
  const calls: { url: URL; method: string; body: string }[] = [];
  const delays: number[] = [];
  const env = {
    HOME,
    NECH_TOKEN: token,
    NECH_API_URL: "https://api.example.test",
    NECH_WORKSPACE_ID: id,
  };
  async function run(
    args: string[],
    respond: (url: URL, body: string) => Response | Promise<Response> = () =>
      Response.json({ ok: true }),
    opts: {
      input?: string;
      env?: Record<string, string>;
      deps?: CliDeps;
      human?: boolean;
    } = {},
  ) {
    let stdout = "",
      stderr = "";
    const exit = await runCli(
      opts.human ? args : [...args, "--json"],
      { ...env, ...opts.env },
      {
        stdin: async () => opts.input ?? "hello",
        stdout: (s) => {
          stdout += s;
        },
        stderr: (s) => {
          stderr += s;
        },
      },
      {
        fetch: async (url, init) => {
          const body = String(init.body ?? "");
          calls.push({ url, method: init.method ?? "GET", body });
          return respond(url, body);
        },
        sleep: async (ms) => {
          delays.push(ms);
        },
        ...opts.deps,
      },
    );
    expect(stdout + stderr).not.toContain(token);
    expect(stderr).not.toMatch(
      /Bearer \S+|nech_(?:sbx|pat|mcp|rt|mrf|oc|ext|inv)_[A-Za-z0-9_-]+|whsec_[A-Za-z0-9+/]+={0,2}/i,
    );
    return { exit, stdout, stderr };
  }
  return { dir, run, files, file, bytes, calls, delays, HOME };
}

describe("[control:b16-cli-exit-codes] exit and output contract", () => {
  test("preserves unknown API codes and maps status independently", () => {
    for (const [status, exit] of [
      [400, 2],
      [401, 3],
      [402, 5],
      [403, 3],
      [404, 4],
      [409, 5],
      [429, 6],
      [500, 6],
      [503, 6],
    ] satisfies [number, ExitCode][]) {
      const body = {
        error: { code: "NEW_CODE", message: "test", details: { id } },
      };
      const result = parseCliFailure({ status, body });
      expect(result).toEqual({ kind: "api", status, error: body.error });
      expect(exitCodeFor(result)).toBe(exit);
    }
  });
  test("returns one JSON value and keeps human errors on stderr", async () => {
    const f = setup();
    expect(await f.run(["whoami"])).toEqual({
      exit: 0,
      stdout: '{"ok":true}\n',
      stderr: "",
    });
    expect(
      await f.run(["whoami"], () => failure(404), { human: true }),
    ).toEqual({ exit: 4, stdout: "", stderr: "test\n" });
    expect((await f.run(["unknown"])).exit).toBe(2);
  });
});

describe("[control:b16-cli-redaction] secrets never reach diagnostics or pending writes", () => {
  test("redacts only the active token in success data and all patterns in errors", async () => {
    const f = setup();
    const data = { message: token + " nech_pat_other" };
    const success = await f.run(["whoami"], () => Response.json(data));
    expect(JSON.parse(success.stdout)).toEqual({
      message: "[REDACTED] nech_pat_other",
    });
    const text =
      "Bearer tok nech_pat_p nech_mcp_m nech_rt_r nech_mrf_f nech_oc_o " +
      token;
    for (const status of [400, 401, 403, 404, 409, 429, 500]) {
      const result = await f.run(["whoami"], () =>
        failure(status, "API", text, { nested: [text] }),
      );
      expect(result.stdout).not.toMatch(
        /Bearer \S+|nech_(?:sbx|pat|mcp|rt|mrf|oc|ext|inv)_[A-Za-z0-9_-]+|whsec_[A-Za-z0-9+/]+={0,2}/i,
      );
      expect(JSON.parse(result.stdout).error.details.nested).toEqual([
        Array(7).fill("[REDACTED]").join(" "),
      ]);
    }
    const login = await f.run(
      ["auth", "login", "--token-stdin"],
      () => failure(401, "DENIED", text),
      { input: token },
    );
    expect(login.exit).toBe(3);
    const status = await f.run(["auth", "status"]);
    expect(JSON.parse(status.stdout).tokenPrefix).toBe("nech_pat_");
  });
  test("rejects stdin, keys, files, unkeyed input, and a secret in a merged field before persistence", async () => {
    const f = setup();
    const path = join(f.HOME, "data");
    writeFileSync(path, JSON.stringify({ embedded: token }));
    const cases: [string[], string, string][] = [
      [send, token, "body"],
      [
        [...send, "--idempotency-key", "prefix" + token],
        "text",
        "idempotencyKey",
      ],
      [
        [
          "profile",
          "update",
          "--description",
          token,
          "--expected-revision",
          "1",
        ],
        "",
        "body",
      ],
      [
        ["requests", "respond", id, "--text", "note", "--data-json", path],
        "",
        "body",
      ],
      [
        [
          "requests",
          "create",
          "--conversation",
          id,
          "--claimable",
          "--title",
          "task",
          "--body",
          "brief",
          "--input-json",
          path,
        ],
        "",
        "body",
      ],
      [
        [...update, "--replace-all", "--title", "new", "--body-file", path],
        "",
        "body",
      ],
      [[...update, "--title", "new"], "", "body"],
    ];
    for (const [args, input, field] of cases) {
      const result = await f.run(
        args,
        () =>
          Response.json({
            ...detail,
            record: { ...detail.record, summary: token },
          }),
        { input },
      );
      expect(result.exit).toBe(2);
      expect(JSON.parse(result.stdout)).toEqual({
        error: {
          code: "SECRET_IN_WRITE",
          message:
            "The write contains the active credential token. Remove it and try again.",
          details: { field },
        },
        exitCode: 2,
      });
      expect(f.files()).toEqual([]);
    }
    expect(f.calls.map((c) => [c.method, c.url.pathname])).toEqual([
      ["GET", "/v1/memories/detail"],
    ]);
    const text = "nech_pat_different";
    const success = await f.run(
      [...send, ...key],
      (_url, body) => Response.json(JSON.parse(body)),
      { input: text },
    );
    expect(success.exit).toBe(0);
    expect(f.calls[1]?.body).toBe(
      JSON.stringify({
        idempotencyKey: "first",
        conversationId: id,
        blocks: [{ type: "text", text }],
      }),
    );
    expect(success.stdout).toContain(text);
  });
  test("refuses a secret inside stored replay bytes without deleting the pending record", async () => {
    const f = setup();
    await f.run([...send, ...key], () => failure(500));
    const bytes = f.bytes().replace("hello", token);
    writeFileSync(f.file(), bytes);
    const res = await f.run(["replay", "first"]);
    expect(res.exit).toBe(2);
    expect(JSON.parse(res.stdout).error.code).toBe("SECRET_IN_WRITE");
    expect(f.calls).toHaveLength(1);
    expect(f.bytes()).toBe(bytes);
  });
});

describe("[control:b16-cli-lookups] UUIDs bypass discovery and a failed read prevents writes", () => {
  test("uses one write with only messages:send and no lookup", async () => {
    const f = setup();
    expect((await f.run(send)).exit).toBe(0);
    expect(f.calls.map((c) => [c.method, c.url.pathname])).toEqual([
      ["POST", "/v1/messages"],
    ]);
  });
  test("retries a slug lookup and rejects denied or absent channels without fallback", async () => {
    const args = [
      "messages",
      "send",
      "--conversation",
      "#ops",
      "--text",
      "hello",
    ];
    for (const status of [400, 404, 403, 200]) {
      const f = setup();
      const result = await f.run(args, () =>
        f.calls.length === 1
          ? failure(503)
          : status === 200
            ? Response.json({
                activeConversation: {
                  kind: "channel",
                  channel: { slug: "other", conversationId: id },
                },
              })
            : failure(status),
      );
      expect(result.exit).toBe(status === 403 ? 3 : 4);
      expect(result.stderr).toContain(
        status === 403 ? "Pass the conversation UUID" : "no channel #ops",
      );
      expect(f.calls.map((c) => c.url.pathname + c.url.search)).toEqual(
        Array(2).fill("/v1/workspace-shell?channelSlug=ops&messageLimit=1"),
      );
    }
  });
  test("finds a human by exact lowercase handle on page three without filtering the directory", async () => {
    const f = setup();
    const result = await f.run([...send, "--mention", "@Robin"], (url) => {
      if (url.pathname === "/v1/messages") return Response.json({ sent: true });
      const n = f.calls.length;
      return Response.json({
        agents: [
          {
            kind: "human",
            handle: n === 3 ? "robin" : "robins",
            participantId: other,
          },
        ],
        nextCursor: String(n),
      });
    });
    expect(result.exit).toBe(0);
    expect(
      f.calls.slice(0, 3).map((c) => Object.fromEntries(c.url.searchParams)),
    ).toEqual(
      [{}, { cursor: "1" }, { cursor: "2" }].map((extra) => ({
        kinds: "human,agent,service",
        limit: "50",
        ...extra,
      })),
    );
    expect(JSON.parse(f.calls[3]?.body ?? "").mentionParticipantIds).toEqual([
      other,
    ]);
  });
  test("handles external callers, unknown participants and external targets", async () => {
    for (const handle of ["@external", "@unknown", "@denied"]) {
      const f = setup();
      const result = await f.run([...send, "--mention", handle], () =>
        handle === "@denied"
          ? failure(403)
          : Response.json({ agents: [], nextCursor: null }),
      );
      expect(result.exit).toBe(handle === "@denied" ? 3 : 4);
      if (result.exit === 4)
        expect(result.stderr).toContain(
          "Pass the participant UUID for an external contact.",
        );
      expect(f.calls.map((c) => c.url.pathname)).toEqual([
        "/v1/participants/agents",
      ]);
    }
  });
  test("rejects unsupported flags, malformed sources and incompatible input before requesting", async () => {
    const f = setup();
    const answer = [
      "knowledge",
      "answer",
      id,
      "--outcome",
      "answered",
      "--answer",
      "yes",
      "--source",
    ];
    const extract = ["memories", "extract", "--conversation", id];
    for (const args of [
      ["agents", "sources"],
      ["profile", "update", "--expected-revision", "1"],
      ["knowledge", "answer", id, "--outcome", "unknown", "--note", "private"],
      [...extract],
      [...extract, "--message", id, "--message", id],
      [
        ...extract,
        ...Array.from({ length: 51 }, () => [
          "--message",
          crypto.randomUUID(),
        ]).flat(),
      ],
      ["messages", "search", "test", "--limit", "51"],
      ["messages", "list", "--conversation", id, "--limit", "0"],
      ["requests", "claim", id, "--lease-seconds", "59"],
      ["requests", "claim", id, "--lease-seconds", "3601"],
      [...send, "--broadcast"],
      ...[
        "url:http://example.test",
        "url:https://user@example.test",
        "url:https://example.test/" + "a".repeat(2049),
        "msg:bad",
        "kr:" + id,
      ].map((ref) => [...answer, ref]),
    ]) {
      expect((await f.run(args)).exit, args.join(" ")).toBe(2);
    }
    expect(f.calls).toEqual([]);
  });
});

describe("[control:b16-cli-memory-update] merge with an expected version", () => {
  test("both writes preserve the populated head and both sources by omission", async () => {
    for (const base of [update, resolve]) {
      const f = setup();
      const reason =
        base === update ? ["--change-reason", "r"] : ["--note", "n"];
      const result = await f.run(
        [...base, ...reason, "--title", "new", ...key],
        (url, body) => {
          if (url.pathname.endsWith("detail")) return Response.json(detail);
          const input = JSON.parse(body);
          return Response.json({
            record: {
              title: input.title,
              body: input.body ?? null,
              summary: input.summary ?? null,
              tags: input.tags ?? [],
              knowledgeDomains: input.knowledgeDomains ?? [],
            },
            latestSources: input.sources ?? detail.latestSources,
          });
        },
      );
      expect(result.exit).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        record: { ...head, title: "new" },
        latestSources: detail.latestSources,
      });
      expect(JSON.parse(f.calls[1]?.body ?? "")).toEqual({
        ...head,
        title: "new",
        expectedVersion: 4,
        memoryId: id,
        idempotencyKey: "first",
        ...(base === update
          ? { changeReason: "r" }
          : { resolution: "updated", note: "n" }),
      });
    }
  });
  test("refuses to drop a hidden source, including explicit clear", async () => {
    for (const base of [update, resolve])
      for (const source of [["--source", "msg:" + id], ["--clear-sources"]]) {
        const f = setup();
        const result = await f.run([...base, ...source], () =>
          Response.json(detail),
        );
        expect(result.exit).toBe(2);
        expect(result.stderr).toBe(
          "1 current sources are hidden from this token. This change would drop them. Pass --replace-all to replace all fields on purpose.\n",
        );
        expect(f.calls.map((c) => c.url.pathname)).toEqual([
          "/v1/memories/detail",
        ]);
      }
  });
  test("rejects an unchanged head, detects a stale read and preserves a later writer's conflict details", async () => {
    for (const stale of [true, false]) {
      const f = setup();
      const details = { memoryId: id, currentVersion: 5 };
      const res = await f.run([...update, "--title", "new"], (url) =>
        url.pathname.endsWith("detail")
          ? Response.json({
              ...detail,
              record: { ...head, currentVersion: stale ? 5 : 4 },
            })
          : failure(409, "MEMORY_VERSION_CONFLICT", "later writer", details),
      );
      expect(res.exit).toBe(5);
      expect(JSON.parse(res.stdout).error).toEqual({
        code: "MEMORY_VERSION_CONFLICT",
        message: stale
          ? "memory record version changed before write"
          : "later writer",
        details,
      });
      expect(f.calls.map((c) => c.method)).toEqual(
        stale ? ["GET"] : ["GET", "POST"],
      );
    }
    const f = setup();
    expect(
      (await f.run([...update, "--title", "old"], () => Response.json(detail)))
        .stderr,
    ).toBe("nothing to update\n");
    expect(f.calls.map((c) => c.method)).toEqual(["GET"]);
  });
  test("rejects invalid reason flags and conflicting clear flags, and replace-all skips the read", async () => {
    const f = setup();
    for (const args of [
      update,
      resolve,
      [...update, "--title", "new", "--note", "n"],
      [...resolve, "--title", "new", "--change-reason", "r"],
      [...update, "--tag", "test", "--clear-tags"],
      [...resolve, "--replace-all"],
      [...resolve.slice(0, -1), "kept", "--title", "x"],
    ])
      expect((await f.run(args)).exit).toBe(2);
    expect(f.calls).toEqual([]);
    expect(
      (await f.run([...update, "--title", "new", "--replace-all", ...key]))
        .exit,
    ).toBe(0);
    expect(f.calls.map((c) => c.method)).toEqual(["POST"]);
    expect(JSON.parse(f.calls[0]?.body ?? "")).toEqual({
      memoryId: id,
      title: "new",
      expectedVersion: 4,
      idempotencyKey: "first",
    });
  });
});

describe("[control:b16-cli-lease] claimant actions use only claim and renewal receipts", () => {
  test("renew and release require a receipt before any request", async () => {
    const f = setup();
    for (const action of ["renew", "release"])
      expect((await f.run(["requests", action, id])).exit).toBe(2);
    expect(f.calls).toEqual([]);
  });
  test("never adopts a newer epoch from requests get or retries a rejected action", async () => {
    const cases: [string, string[], number, string, ExitCode][] = [
      [
        "same actor reclaim",
        ["respond", id, "--text", "done", "--lease-token", "1"],
        409,
        "CLAIM_LEASE_STALE",
        5,
      ],
      [
        "old replay receipt",
        ["release", id, "--lease-token", "1"],
        409,
        "CLAIM_LEASE_STALE",
        5,
      ],
      [
        "lazy expiry",
        ["fail", id, "--lease-token", "1"],
        409,
        "CLAIM_LEASE_STALE",
        5,
      ],
      [
        "expired request",
        ["ask-input", id, "--question", "q", "--lease-token", "1"],
        409,
        "REQUEST_EXPIRED",
        5,
      ],
      [
        "paused renew",
        ["renew", id, "--lease-token", "1"],
        409,
        "CLAIM_LEASE_STALE",
        5,
      ],
      ["missing capability", ["claim", id], 403, "CLAIM_CAPABILITY_MISSING", 3],
      [
        "direct assignment",
        ["respond", id, "--text", "ok", "--lease-token", "1"],
        400,
        "INVALID_INPUT",
        2,
      ],
      [
        "assignee omitted",
        ["ask-input", id, "--question", "q"],
        400,
        "INVALID_INPUT",
        2,
      ],
      ["candidate omitted", ["fail", id], 403, "FORBIDDEN", 3],
    ];
    for (const [scenario, args, status, code, exit] of cases) {
      const f = setup();
      const result = await f.run(["requests", ...args], () =>
        failure(status, code),
      );
      expect(result.exit, scenario).toBe(exit);
      expect(JSON.parse(result.stdout).error.code).toBe(code);
      expect(f.calls.map((c) => c.method)).toEqual(["POST"]);
      expect(JSON.parse(f.calls[0]?.body ?? "").leaseToken).toBe(
        args.includes("--lease-token") ? 1 : undefined,
      );
    }
  });
  test("ambiguous renew, knowledge cancel and profile writes never retry", async () => {
    for (const args of [
      ["requests", "renew", id, "--lease-token", "8"],
      ["knowledge", "cancel", id],
      ["profile", "update", "--expected-revision", "3", "--clear-description"],
    ]) {
      const f = setup();
      const result = await f.run(args, () => {
        throw new Error("lost");
      });
      expect(result.exit).toBe(6);
      expect(result.stderr).toBe(
        "Outcome unknown. Check the current state before you try again.\n",
      );
      expect(f.calls).toHaveLength(1);
      expect(JSON.parse(f.calls[0]?.body ?? "")).not.toHaveProperty(
        "idempotencyKey",
      );
      expect(f.files()).toEqual([]);
    }
  });
});

describe("[control:b16-cli-retry] one serialized write across retries and manual replay", () => {
  test("only safe operations retry transient failures within the budget", async () => {
    const op = operation("messages.send");
    for (const [status, retryAfterMs, delayMs] of [
      [502, null, 250],
      [503, 0, 1000],
      [504, 11000, 10000],
      [429, 5000, 5000],
      [429, 10000, 10000],
      [429, null, null],
      [429, 11000, null],
      [500, null, null],
      [401, null, null],
      [403, null, null],
    ] satisfies [number, number | null, number | null][]) {
      const outcome = {
        kind: "response",
        status,
        retryAfterMs,
      } satisfies Parameters<typeof planRetry>[1];
      expect(planRetry(op, outcome, 1)).toEqual(
        delayMs === null ? { kind: "stop" } : { kind: "retry", delayMs },
      );
      expect(planRetry(op, outcome, 3)).toEqual({ kind: "stop" });
      expect(planRetry(operation("requests.renewLease"), outcome, 1)).toEqual({
        kind: "stop",
      });
    }
    const f = setup();
    const res = await f.run(
      ["whoami"],
      () => new Response("", { status: 429, headers: { "Retry-After": "5" } }),
    );
    expect(res.exit).toBe(6);
    expect(f.delays).toEqual([5000, 5000]);
    expect(f.calls).toHaveLength(3);
  });
  test("reuses a generated key and exact stdin bytes after a lost receipt", async () => {
    const f = setup();
    const writes = new Set<string>();
    const res = await f.run(
      send,
      (_url, body) => {
        const replayed = writes.has(body);
        writes.add(body);
        if (!replayed) throw new Error("lost response");
        return Response.json({ replayed, id });
      },
      { input: "line one\nline two" },
    );
    expect(res.exit).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ replayed: true, id });
    expect(writes.size).toBe(1);
    expect(f.calls[1]?.body).toBe(f.calls[0]?.body);
    expect(JSON.parse(f.calls[0]?.body ?? "").idempotencyKey).toMatch(
      /^[\da-f-]{36}$/,
    );
    expect(f.delays).toEqual([250]);
    expect(f.files()).toEqual([]);
  });
  test("a 500 or interruption keeps a private, credential-bound record for the exact bytes", async () => {
    for (const k of ["a/b", "..", "a".repeat(256)]) {
      const f = setup();
      const controller = new AbortController();
      const res = await f.run(
        [...send, "--idempotency-key", k],
        () => {
          if (k === "..") {
            controller.abort();
            throw new Error("stopped");
          }
          return failure(500);
        },
        { deps: { signal: controller.signal } },
      );
      expect(res.exit).toBe(k === ".." ? 130 : 6);
      expect(f.calls).toHaveLength(1);
      expect(res.stderr).toContain("Outcome unknown. Run nech replay " + k);
      const file = f.file();
      expect(file).toMatch(/\/replay\/[a-f0-9]{64}\.json$/);
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(statSync(f.dir).mode & 0o777).toBe(0o700);
      expect(JSON.parse(res.stdout).error.details).toEqual({
        idempotencyKey: k,
        attempts: 1,
        replayFile: file,
      });
      const bytes = f.bytes();
      expect(bytes).not.toContain(token);
      const record = JSON.parse(bytes);
      expect(record).toEqual({
        version: 1,
        recordId: expect.stringMatching(/^[\da-f-]{36}$/),
        operationId: "messages.send",
        method: "POST",
        path: "/v1/messages",
        apiOrigin: "https://api.example.test",
        workspaceId: id,
        credentialFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
        idempotencyKey: k,
        body: f.calls[0]?.body,
      });
      for (const env of [
        { NECH_TOKEN: "another" },
        { NECH_WORKSPACE_ID: other },
        { NECH_API_URL: "https://other.example.test" },
      ]) {
        expect((await f.run(["replay", k], undefined, { env })).exit).toBe(4);
      }
      for (const changed of [
        { credentialFingerprint: "different" },
        { workspaceId: other },
        { apiOrigin: "https://other.example.test" },
        { path: "//other.example.test" },
      ]) {
        writeFileSync(file, JSON.stringify({ ...record, ...changed }));
        expect((await f.run(["replay", k])).exit).toBe(3);
      }
      writeFileSync(file, bytes);
      const dropped = await f.run(["replay", "drop", k]);
      expect(dropped.exit).toBe(0);
      expect(JSON.parse(dropped.stdout)).toEqual({
        operationId: "messages.send",
        method: "POST",
        path: "/v1/messages",
        replayFile: file,
      });
      expect((await f.run(["replay", "drop", k])).exit).toBe(4);
      expect(f.calls).toHaveLength(1);
      expect(f.files()).toEqual([]);
    }
  });
  test("unwritable state and a held lock fail before fetch, including replay and drop", async () => {
    const f = setup();
    const path = join(f.HOME, "file");
    writeFileSync(path, "occupied");
    const invalid = await f.run(send, undefined, {
      env: { XDG_STATE_HOME: path },
    });
    expect(invalid.exit).toBe(1);
    expect(invalid.stderr).toBe("Cannot write the replay record\n");
    expect(f.calls).toEqual([]);
    await f.run([...send, ...key], () => failure(500));
    const bytes = f.bytes();
    const lock = f.file() + ".lock";
    writeFileSync(lock, "", { flag: "wx", mode: 0o600 });
    await Promise.all(
      [
        [...send, ...key],
        ["replay", "first"],
        ["replay", "drop", "first"],
      ].map(async (args) => {
        const res = await f.run(args);
        expect(res.exit).toBe(5);
        expect(JSON.parse(res.stdout).error.code).toBe("REPLAY_PENDING");
      }),
    );
    expect(f.calls).toHaveLength(1);
    expect(f.bytes()).toBe(bytes);
    expect(existsSync(lock)).toBe(true);
  });
  test("post-outcome lock contention warns without changing a successful or definitive error result", async () => {
    await Promise.all(
      [201, 400].map(async (status) => {
        const f = setup();
        let bytes = "";
        const result = await f.run([...send, ...key], () => {
          bytes = f.bytes();
          writeFileSync(f.file() + ".lock", "", { flag: "wx", mode: 0o600 });
          return status === 201
            ? Response.json({ id }, { status })
            : failure(status);
        });
        expect(result.exit).toBe(status === 201 ? 0 : 2);
        expect(result.stderr).toContain("Warning");
        expect(f.calls).toHaveLength(1);
        expect(f.bytes()).toBe(bytes);
      }),
    );
  });
  test("rejects clean first attempts definitively but preserves all unresolved attempts and replays", async () => {
    for (const status of [400, 404, 409]) {
      const f = setup();
      const result = await f.run([...send, ...key], () => failure(status));
      expect(result.exit).toBe(status === 400 ? 2 : status === 404 ? 4 : 5);
      expect(f.files()).toEqual([]);
    }
    for (const [status, exit] of [
      [400, 2],
      [401, 3],
      [403, 3],
      [404, 4],
      [408, 6],
      [409, 5],
      [429, 6],
      [500, 6],
      [503, 6],
      [0, 6],
    ] satisfies [number, ExitCode][]) {
      const f = setup();
      let first = "";
      function respond() {
        if (!first) {
          first = f.bytes();
          throw new Error("lost");
        }
        if (!status) throw new Error("offline");
        return failure(status);
      }
      for (const args of [
        [...send, ...key],
        ["replay", "first"],
      ]) {
        const res = await f.run(args, respond);
        expect(res.exit).toBe(exit);
        expect(f.bytes()).toBe(first);
        expect(JSON.parse(res.stdout).error.details.replayFile).toBe(f.file());
      }
      expect(f.calls).toHaveLength(status === 503 || !status ? 6 : 3);
      const definitive = await f.run(["replay", "first"], () =>
        status === 409
          ? failure(409, "IDEMPOTENCY_CONFLICT")
          : Response.json({ id, replayed: true }),
      );
      expect(definitive.exit).toBe(status === 409 ? 5 : 0);
      expect(f.files()).toEqual([]);
    }
  });
  test("membership loss after a commit cannot erase a merged write or trigger a second merge", async () => {
    const f = setup();
    const committed = new Set<string>();
    let bytes = "";
    let member = true;
    const respond = (url: URL, body: string) => {
      if (url.pathname.endsWith("detail")) return Response.json(detail);
      if (!bytes) {
        bytes = f.bytes();
        member = false;
        committed.add(body);
        throw new Error("lost");
      }
      if (!member) return failure(404, "MEMORY_UNAVAILABLE");
      const replayed = committed.has(body);
      committed.add(body);
      return Response.json({ replayed, version: 5 });
    };
    const first = await f.run([...update, "--body-stdin", ...key], respond, {
      input: "important",
    });
    expect(first.exit).toBe(4);
    expect(f.bytes()).toBe(bytes);
    expect((await f.run(["replay", "first"], respond)).exit).toBe(4);
    expect(f.bytes()).toBe(bytes);
    member = true;
    const res = await f.run(["replay", "first"], respond);
    expect(JSON.parse(res.stdout)).toEqual({ replayed: true, version: 5 });
    expect(committed.size).toBe(1);
    expect(f.calls.map((c) => c.method)).toEqual([
      "GET",
      "POST",
      "POST",
      "POST",
      "POST",
    ]);
    expect(new Set(f.calls.slice(1).map((c) => c.body)).size).toBe(1);
    expect(f.files()).toEqual([]);
  });
  test("SIGINT on manual replay and an interrupted backoff keep the same record", async () => {
    const f = setup();
    const controller = new AbortController();
    const first = await f.run([...send, ...key], () => failure(503), {
      deps: {
        signal: controller.signal,
        sleep: async () => {
          controller.abort();
        },
      },
    });
    expect(first.exit).toBe(130);
    const bytes = f.bytes();
    const interrupt = new AbortController();
    const res = await f.run(
      ["replay", "first"],
      () => {
        interrupt.abort();
        throw new Error("stopped");
      },
      { deps: { signal: interrupt.signal } },
    );
    expect(res.exit).toBe(130);
    expect(f.bytes()).toBe(bytes);
    expect(f.calls).toHaveLength(2);
  });
  test("independent workspaces with the same key have separate owners", async () => {
    const f = setup();
    const ready = Promise.withResolvers<void>();
    const a = Promise.withResolvers<Response>();
    const b = Promise.withResolvers<Response>();
    function gate(response: Promise<Response>) {
      return () => {
        if (f.calls.length === 2) ready.resolve();
        return response;
      };
    }
    const w1 = f.run([...send, ...key], gate(a.promise));
    const w2 = f.run([...send, ...key], gate(b.promise), {
      env: { NECH_WORKSPACE_ID: other },
    });
    await ready.promise;
    expect(f.files()).toHaveLength(2);
    const retained = f
      .files()
      .map((file) => readFileSync(file, "utf8"))
      .find((bytes) => JSON.parse(bytes).workspaceId === other);
    if (retained === undefined)
      throw new Error("Missing second workspace record");
    a.resolve(Response.json({ id }, { status: 201 }));
    expect((await w1).exit).toBe(0);
    expect(f.files()).toHaveLength(1);
    expect(f.bytes()).toBe(retained);
    b.resolve(Response.json({ id }, { status: 201 }));
    expect((await w2).exit).toBe(0);
    expect(f.files()).toEqual([]);
  });
  test("two different commands competing for one key produce exactly one request", async () => {
    const f = setup();
    const gate = Promise.withResolvers<Response>();
    const ready = Promise.withResolvers<void>();
    const respond = () => {
      ready.resolve();
      return gate.promise;
    };
    const first = f.run([...send, ...key], respond);
    const second = f.run(
      [
        "requests",
        "create",
        "--title",
        "check",
        "--claimable",
        "--body",
        "review",
        "--conversation",
        id,
        ...key,
      ],
      respond,
    );
    await ready.promise;
    const bytes = f.bytes();
    const loser = await Promise.race([first, second]);
    expect(loser.exit).toBe(5);
    expect(JSON.parse(loser.stdout).error).toMatchObject({
      code: "REPLAY_PENDING",
      details: { idempotencyKey: "first", replayFile: f.file() },
    });
    expect(f.calls).toHaveLength(1);
    expect(f.bytes()).toBe(bytes);
    gate.resolve(Response.json({ id }, { status: 201 }));
    expect(
      (await Promise.all([first, second])).map((r) => r.exit).sort(),
    ).toEqual([0, 5]);
    expect(f.files()).toEqual([]);
  });
  test("a locked comparison excludes a concurrent recreation and stale replay cleanup", async () => {
    const f = setup();
    const started = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    const replayStarted = Promise.withResolvers<void>();
    const replayResponse = Promise.withResolvers<Response>();
    const compared = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const first = f.run(
      [...send, ...key],
      () => {
        started.resolve();
        return response.promise;
      },
      {
        deps: {
          beforeUnlink: async () => {
            compared.resolve();
            await release.promise;
          },
        },
      },
    );
    await started.promise;
    const original = f.bytes();
    const replayed = f.run(["replay", "first"], () => {
      replayStarted.resolve();
      return replayResponse.promise;
    });
    await replayStarted.promise;
    response.resolve(Response.json({ id }));
    await compared.promise;
    expect(statSync(f.file() + ".lock").mode & 0o777).toBe(0o600);
    const next = f.run([...send, ...key], () => failure(500));
    expect(f.bytes()).toBe(original);
    release.resolve();
    expect((await first).exit).toBe(0);
    expect((await next).exit).toBe(6);
    const replacement = f.bytes();
    expect(JSON.parse(replacement).recordId).not.toBe(
      JSON.parse(original).recordId,
    );
    replayResponse.resolve(Response.json({ id, replayed: true }));
    expect((await replayed).exit).toBe(0);
    expect(f.bytes()).toBe(replacement);
  });
  test("a replacement outside the process lock survives the original response", async () => {
    const f = setup();
    let bytes = "";
    const res = await f.run(send, () => {
      bytes = JSON.stringify({
        ...JSON.parse(f.bytes()),
        recordId: crypto.randomUUID(),
      });
      writeFileSync(f.file(), bytes);
      return Response.json({ id });
    });
    expect(res.exit).toBe(0);
    expect(f.bytes()).toBe(bytes);
  });
});

test("denial headers stop retries even when the connection fails before the error body", async () => {
  for (const status of [401, 403, 302]) {
    const f = setup();
    const result = await f.run(
      send,
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.error(new Error("disconnected"));
            },
          }),
          { status },
        ),
    );
    expect(result.exit).toBe(3);
    expect(f.calls).toHaveLength(1);
    expect(f.delays).toEqual([]);
    expect(f.files()).toHaveLength(1);
  }
});
test("a pending key blocks discovery and memory reads before a write", async () => {
  const f = setup();
  await f.run([...send, ...key], () => failure(500));
  const bytes = f.bytes();
  for (const args of [
    [...update, "--title", "new", ...key],
    ["messages", "send", "--text", "new", "--conversation", "#general", ...key],
  ]) {
    const result = await f.run(args, () => Response.json(detail));
    expect(result.exit).toBe(5);
    expect(JSON.parse(result.stdout).error.code).toBe("REPLAY_PENDING");
  }
  expect(f.calls).toHaveLength(1);
  expect(f.bytes()).toBe(bytes);
});
test("diagnostics also remove secrets from nested object keys and human output stays readable", async () => {
  const f = setup();
  const failureResult = await f.run(["whoami"], () =>
    failure(400, "BAD", "Invalid", { nech_pat_hidden: "text" }),
  );
  expect(failureResult.stdout).not.toContain("nech_pat_hidden");
  const result = await f.run(
    ["whoami"],
    () => Response.json({ workspaceId: id }),
    { human: true },
  );
  expect(result.stdout).toBe("workspaceId  " + id + "\n");
});
test("stale replay lock files recover automatically for replay and drop", async () => {
  const f = setup();
  const initial = await f.run([...send, ...key], () => failure(500));
  expect(initial.exit).toBe(6);
  const lockPath = f.file() + ".lock";
  writeFileSync(lockPath, "");
  const staleAt = new Date(Date.now() - 60_000);
  utimesSync(lockPath, staleAt, staleAt);
  const replayed = await f.run(["replay", "first"], () =>
    Response.json({ id, replayed: true }),
  );
  expect(replayed.exit).toBe(0);
  expect(existsSync(lockPath)).toBe(false);
  expect(f.files()).toEqual([]);

  const second = await f.run([...send, ...key], () => failure(500));
  expect(second.exit).toBe(6);
  writeFileSync(lockPath, "99999999\n");
  const dropped = await f.run(["replay", "drop", "first"], () =>
    Response.json({}),
  );
  expect(dropped.exit).toBe(0);
  expect(existsSync(lockPath)).toBe(false);
  expect(f.files()).toEqual([]);
});
test("SIGINT during replay lock wait leaves no 0-attempt record and omits outcome unknown", async () => {
  const f = setup();
  const controller = new AbortController();
  const hold = await f.run([...send, ...key], () => failure(500));
  expect(hold.exit).toBe(6);
  const realLock = f.file() + ".lock";
  await f.run(["replay", "drop", "first"], () => Response.json({}));
  writeFileSync(realLock, String(process.pid) + "\n");
  setTimeout(() => {
    controller.abort();
    rmSync(realLock, { force: true });
  }, 15);
  const res = await f.run([...send, ...key], () => Response.json({ id }), {
    deps: { signal: controller.signal },
  });
  expect(res.exit).toBe(130);
  expect(f.calls).toHaveLength(1);
  expect(f.files()).toEqual([]);
  expect(res.stderr).not.toContain("Outcome unknown");
  expect(JSON.parse(res.stdout).error.details).toBeUndefined();
});
test("SIGINT during replay drop lock wait keeps the pending record and exits 130", async () => {
  const f = setup();
  const controller = new AbortController();
  const hold = await f.run([...send, ...key], () => failure(500));
  expect(hold.exit).toBe(6);
  const original = f.bytes();
  const realLock = f.file() + ".lock";
  writeFileSync(realLock, String(process.pid) + "\n");
  setTimeout(() => {
    controller.abort();
    rmSync(realLock, { force: true });
  }, 15);
  const res = await f.run(
    ["replay", "drop", "first"],
    () => Response.json({}),
    {
      deps: { signal: controller.signal },
    },
  );
  expect(res.exit).toBe(130);
  expect(f.bytes()).toBe(original);
});

test("[control:b02-cli] all 7 read-only oversight commands interpolate paths, forward query flags, and emit JSON", async () => {
  const f = setup();
  const agentId = "33333333-3333-4333-8333-333333333333";
  const senderId = "55555555-5555-4555-8555-555555555555";
  const msgId = "44444444-4444-4444-8444-444444444444";
  const cases: readonly {
    readonly argv: readonly string[];
    readonly expectedPath: string;
    readonly expectedSearch: Readonly<Record<string, string>>;
  }[] = [
    {
      argv: [
        "oversight",
        "conversations",
        "--kind",
        "dm",
        "--agent",
        agentId,
        "--include-member-conversations",
        "--cursor",
        "opaque-cursor-1",
        "--limit",
        "15",
      ],
      expectedPath: "/v1/oversight/conversations",
      expectedSearch: {
        kind: "dm",
        agentParticipantId: agentId,
        includeMemberConversations: "true",
        cursor: "opaque-cursor-1",
        limit: "15",
      },
    },
    {
      argv: ["oversight", "conversation", id],
      expectedPath: `/v1/oversight/conversations/${id}`,
      expectedSearch: {},
    },
    {
      argv: ["oversight", "messages", id, "--before", "42", "--limit", "20"],
      expectedPath: `/v1/oversight/conversations/${id}/messages`,
      expectedSearch: { beforeSequence: "42", limit: "20" },
    },
    {
      argv: [
        "oversight",
        "thread",
        msgId,
        "--conversation",
        id,
        "--after",
        "5",
        "--limit",
        "10",
      ],
      expectedPath: `/v1/oversight/conversations/${id}/threads/${msgId}`,
      expectedSearch: { afterSequence: "5", limit: "10" },
    },
    {
      argv: ["oversight", "revisions", msgId, "--conversation", id],
      expectedPath: `/v1/oversight/conversations/${id}/messages/${msgId}/revisions`,
      expectedSearch: {},
    },
    {
      argv: ["oversight", "entities", id, "--limit", "25"],
      expectedPath: `/v1/oversight/conversations/${id}/entities`,
      expectedSearch: { limit: "25" },
    },
    {
      argv: [
        "oversight",
        "search",
        "quantum",
        "--conversation",
        id,
        "--sender",
        senderId,
        "--agent",
        agentId,
        "--limit",
        "10",
      ],
      expectedPath: "/v1/oversight/search",
      expectedSearch: {
        query: "quantum",
        conversationId: id,
        senderParticipantId: senderId,
        agentParticipantId: agentId,
        limit: "10",
      },
    },
  ];

  for (const item of cases) {
    const startIdx = f.calls.length;
    const res = await f.run([...item.argv], () => Response.json({ ok: true }));
    expect(res.exit).toBe(0);
    expect(JSON.parse(res.stdout)).toEqual({ ok: true });
    const call = f.calls[startIdx];
    expect(call?.method).toBe("GET");
    const url = new URL(call?.url ?? "");
    expect(url.pathname).toBe(item.expectedPath);
    expect(Object.fromEntries(url.searchParams.entries())).toEqual(
      item.expectedSearch,
    );
  }

  const badSearchLimit = await f.run(
    ["oversight", "search", "quantum", "--limit", "51"],
    () => Response.json({ ok: true }),
  );
  expect(badSearchLimit.exit).toBe(2);

  const badListLimit = await f.run(
    ["oversight", "conversations", "--limit", "101"],
    () => Response.json({ ok: true }),
  );
  expect(badListLimit.exit).toBe(2);
});

test("[control:sh-cli-flag] messages send passes --sender-harness and rejects blank values", async () => {
  const f = setup();
  const okRes = await f.run(
    [
      "messages",
      "send",
      "--conversation",
      id,
      "--text",
      "Shipped",
      "--sender-harness",
      "claude-code",
      ...key,
    ],
    () => Response.json({ id }, { status: 201 }),
  );
  expect(okRes.exit).toBe(0);
  expect(f.calls).toHaveLength(1);
  expect(JSON.parse(f.calls[0]?.body ?? "{}")).toMatchObject({
    conversationId: id,
    senderHarness: "claude-code",
  });

  const blankEmpty = await f.run(
    [
      "messages",
      "send",
      "--conversation",
      id,
      "--text",
      "Shipped",
      "--sender-harness",
      "",
      "--idempotency-key",
      "blank-1",
    ],
    () => Response.json({ id }, { status: 201 }),
  );
  expect(blankEmpty.exit).toBe(2);
  expect(f.calls).toHaveLength(1);

  const blankSpaces = await f.run(
    [
      "messages",
      "send",
      "--conversation",
      id,
      "--text",
      "Shipped",
      "--sender-harness",
      "   ",
      "--idempotency-key",
      "blank-2",
    ],
    () => Response.json({ id }, { status: 201 }),
  );
  expect(blankSpaces.exit).toBe(2);
  expect(f.calls).toHaveLength(1);
});

describe("[control:message-files-cli] a message with only a file", () => {
  const file = {
    type: "artefact_ref",
    artefactId: other,
    filename: "window.jpg",
  };
  test("the list and the thread print it, with and without --json", async () => {
    const page = { messages: [{ id, blocks: [file] }], hasMore: false };
    for (const args of [
      ["messages", "list", "--conversation", id],
      ["messages", "thread", other, "--conversation", id],
    ])
      for (const human of [true, false]) {
        const result = await setup().run(args, () => Response.json(page), {
          human,
        });
        expect({ args, exit: result.exit, stderr: result.stderr }).toEqual({
          args,
          exit: 0,
          stderr: "",
        });
        expect(result.stdout).toContain("window.jpg");
      }
  });
});

test("[control:snooze-cli] inbox snooze sends an absolute UTC deadline and rejects bad durations locally", async () => {
  const now = () => new Date("2028-02-01T12:00:00Z");
  const snooze = (until: string) => [
    "inbox",
    "snooze",
    "--thread",
    id,
    "--until",
    until,
  ];
  for (const [duration, deadline] of [
    ["1m", "2028-02-01T12:01:00.000Z"],
    ["30m", "2028-02-01T12:30:00.000Z"],
    ["3h", "2028-02-01T15:00:00.000Z"],
    ["1d", "2028-02-02T12:00:00.000Z"],
    ["30d", "2028-03-02T12:00:00.000Z"],
  ] as const) {
    const { run, calls } = setup();
    const result = await run(snooze(duration), undefined, { deps: { now } });
    expect(result.exit).toBe(0);
    expect(JSON.parse(calls[0]?.body ?? "{}").until).toBe(deadline);
  }
  for (const duration of [
    "31d",
    "0m",
    "3.5h",
    "tomorrow",
    "2028-02-01T12:00:59.999Z",
    "2028-03-02T12:00:00.001Z",
  ]) {
    const { run, calls } = setup();
    expect(
      (await run(snooze(duration), undefined, { deps: { now } })).exit,
    ).toBe(2);
    expect(calls).toHaveLength(0);
  }
});

describe("[control:wait-cli] nech wait", () => {
  const timeout = (nextCursor: string) =>
    Response.json({
      changed: false,
      timedOut: true,
      items: [],
      hasMore: false,
      nextCursor,
    });
  test("resolves a channel once, chains bounded waits and emits only the last JSON page", async () => {
    const { run, calls } = setup();
    const result = await run(
      [
        "wait",
        "--conversation",
        "#general",
        "--thread",
        other,
        "--after",
        "7",
        "--unread-only",
        "--limit",
        "2",
        "--timeout",
        "2m",
      ],
      (url) => {
        if (url.pathname === "/v1/workspace-shell")
          return Response.json({
            activeConversation: {
              kind: "channel",
              channel: { slug: "general", conversationId: id },
            },
          });
        return timeout(String(6 + calls.length));
      },
    );
    expect(result.exit).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      changed: false,
      timedOut: true,
      items: [],
      hasMore: false,
      nextCursor: "10",
    });
    expect(
      calls.slice(1).map(({ url }) => Object.fromEntries(url.searchParams)),
    ).toEqual(
      ["55", "55", "10"].map((timeoutSeconds, i) => ({
        afterCursor: String(i + 7),
        conversationId: id,
        threadRootMessageId: other,
        unreadOnly: "true",
        limit: "2",
        timeoutSeconds,
      })),
    );
  });
  for (const args of [
    ["wait", "--timeout", "0"],
    ["inbox", "poll"],
  ]) {
    test(`${args.join(" ")} keeps the group prefix in the printed continuation`, async () => {
      const { run, calls } = setup();
      const result = await run(
        [...args, "--prefix", "ops"],
        () =>
          args[0] === "wait"
            ? timeout("9")
            : Response.json({ items: [], hasMore: false, nextCursor: "9" }),
        { human: true },
      );
      expect(result.exit).toBe(0);
      expect(calls[0]?.url.searchParams.get("groupPrefix")).toBe("ops");
      expect(result.stdout).toContain(
        "Next: nech wait --after 9 --prefix ops\n",
      );
    });
  }
  test("quotes shell metacharacters in a printed group prefix", async () => {
    const { run } = setup();
    const result = await run(
      ["wait", "--timeout", "0", "--prefix", "ops' $HOME"],
      () => timeout("9"),
      { human: true },
    );
    expect(result.stdout).toContain("--prefix 'ops'\\'' $HOME'\n");
  });
  test("stops on changed and prints the continuation for wait and poll", async () => {
    for (const args of [
      ["wait", "--timeout", "30m"],
      ["wait", "--timeout", "30s"],
      ["inbox", "poll"],
    ]) {
      const { run, calls } = setup();
      const result = await run(
        args,
        () =>
          Response.json({
            changed: true,
            timedOut: false,
            items: [{ inboxCursor: "9" }],
            hasMore: false,
            nextCursor: "9",
          }),
        { human: true },
      );
      expect(result.stdout).toContain("Next: nech wait --after 9\n");
      expect(result.stdout).not.toContain("--prefix");
      expect(calls).toHaveLength(1);
      if (args[0] === "wait")
        expect(calls[0]?.url.searchParams.get("timeoutSeconds")).toBe(
          args[2] === "30s" ? "30" : "55",
        );
    }
  });
  test("a signal ends a long wait without starting another request", async () => {
    const { run, calls } = setup();
    const controller = new AbortController();
    const result = await run(
      ["wait", "--timeout", "120"],
      () => {
        controller.abort();
        return timeout("1");
      },
      { deps: { signal: controller.signal } },
    );
    expect(result.exit).toBe(130);
    expect(calls).toHaveLength(1);
  });
  test.each([
    ["--timeout", "31m"],
    ["--timeout", "1.5"],
    ["--limit", "51"],
    ["--thread", other],
  ])("rejects %s %s before making a request", async (flag, value) => {
    const { run, calls } = setup();
    expect((await run(["wait", flag, value])).exit).toBe(2);
    expect(calls).toHaveLength(0);
  });
});

const claimedUntil = "2099-01-01T00:00:00.000Z";
const receipt = () =>
  Response.json({
    request: { id },
    claimedLeaseToken: 7,
    claimedLeaseExpiresAt: claimedUntil,
  });

describe("saved claims", () => {
  test("renew updates a private receipt and only the matching profile and workspace can use it", async () => {
    const f = setup();
    const env = {
      NECH_CONFIG_DIR: join(f.HOME, "private"),
      NECH_PROFILE: "../../train",
    };
    expect(
      (await f.run(["requests", "claim", id], receipt, { env })).exit,
    ).toBe(0);
    const dir = join(env.NECH_CONFIG_DIR, "claims");
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    const file = join(dir, readdirSync(dir)[0] ?? "");
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
      requestId: id,
      profile: env.NECH_PROFILE,
      workspaceId: id,
      leaseToken: 7,
      leaseExpiresAt: claimedUntil,
    });
    const renew = ["requests", "renew", id];
    for (const otherEnv of [
      { NECH_PROFILE: "other" },
      { NECH_WORKSPACE_ID: other },
    ])
      expect(
        (await f.run(renew, undefined, { env: { ...env, ...otherEnv } })).exit,
      ).toBe(2);
    expect(
      (
        await f.run(
          renew,
          () =>
            Response.json({
              requestId: id,
              leaseToken: 8,
              leaseExpiresAt: "2099-02-02T00:00:00Z",
            }),
          { env },
        )
      ).exit,
    ).toBe(0);
    expect(JSON.parse(f.calls.at(-1)?.body ?? "")).toMatchObject({
      leaseToken: 7,
    });
    expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({
      leaseToken: 8,
      leaseExpiresAt: "2099-02-02T00:00:00Z",
    });
    await f.run(
      ["requests", "release", id, "--lease-token", "3"],
      () => failure(409, "CLAIM_LEASE_STALE"),
      { env },
    );
    expect(JSON.parse(f.calls.at(-1)?.body ?? "")).toMatchObject({
      leaseToken: 3,
    });
    await f.run(
      ["requests", "ask-input", id, "--question", "When?"],
      undefined,
      { env },
    );
    expect(JSON.parse(f.calls.at(-1)?.body ?? "")).toMatchObject({
      leaseToken: 8,
    });
    expect(
      (await f.run(["requests", "claim", "../../bad"], receipt, { env })).exit,
    ).toBe(2);
  });
  for (const args of [
    ["respond", id, "--text", "Done"],
    ["release", id],
    ["fail", id],
  ]) {
    test(
      args[0] + " uses and clears the receipt on success or lost lease",
      async () => {
        const f = setup();
        for (const reply of [
          undefined,
          () => failure(409, "REQUEST_EXPIRED"),
        ]) {
          await f.run(["requests", "claim", id], receipt);
          await f.run(["requests", ...args], reply);
          expect(JSON.parse(f.calls.at(-1)?.body ?? "")).toMatchObject({
            leaseToken: 7,
          });
          expect((await f.run(["requests", "renew", id])).exit).toBe(2);
        }
      },
    );
  }
});

describe("requests run", () => {
  const start = ["requests", "run", "--json"];
  const single = [...start, "--request", id];
  const child = (program: string) => ["--", "node", "-e", program];
  function answer(url: URL) {
    switch (url.pathname) {
      case "/v1/requests":
        return Response.json({ requests: [{ id: other }, { id }] });
      case "/v1/requests/claim":
        return receipt();
      case "/v1/requests/status":
        return Response.json({
          request: {
            id,
            conversationId: other,
            title: "Train",
            body: "Check dates",
            input: { day: 2 },
            threadRootMessageId: other,
            lease: { token: 7 },
            status: "accepted",
          },
        });
      case "/v1/requests/renew-lease":
        return Response.json({
          requestId: id,
          leaseToken: 8,
          leaseExpiresAt: claimedUntil,
        });
      default:
        return Response.json({ ok: true });
    }
  }
  test("help describes how to run a command and override a saved receipt", async () => {
    const { stdout } = await setup().run(["requests", "run", "--help"]);
    expect(stdout).toContain("requests run --ready");
    expect(stdout).toContain("saved claim");
  });
  test("keep the receipt when a conflicting key or invalid response leaves the claim active", async () => {
    const f = setup();
    await f.run(["requests", "claim", id], receipt);
    await f.run(["requests", "release", id], () =>
      failure(409, "IDEMPOTENCY_CONFLICT"),
    );
    expect((await f.run(["requests", "renew", id], answer)).exit).toBe(0);
    await f.run(["requests", "release", id], answer);
    const r = await f.run(
      [...single, ...child("")],
      (url) =>
        url.pathname.endsWith("/respond")
          ? failure(400, "INVALID_INPUT")
          : answer(url),
      { human: true },
    );
    expect(r.exit).toBe(2);
    expect(JSON.parse(f.calls.at(-1)?.body ?? "")).toMatchObject({
      text: "Completed.",
    });
    expect((await f.run(["requests", "release", id], answer)).exit).toBe(0);
  });
  test("reject invalid options and a missing command before contacting Nech", async () => {
    const f = setup();
    for (const args of [
      [],
      ["--"],
      ["--request", "bad", ...child("")],
      ["--request", id, "--ready", ...child("")],
      ["--on-failure", "skip", ...child("")],
      ["--lease-seconds", "59", ...child("")],
      ["--other", ...child("")],
    ]) {
      expect(
        (await f.run([...start, ...args], answer, { human: true })).exit,
      ).toBe(2);
    }
    expect(f.calls).toHaveLength(0);
  });
  test("no ready requests is a successful no-op", async () => {
    const f = setup();
    const args = ["requests", "run", ...child("process.exit(1)")];
    for (const json of [true, false]) {
      const r = await f.run(
        json ? ["--json", ...args] : args,
        () => Response.json({ requests: [] }),
        { human: true },
      );
      expect(r.exit).toBe(0);
      expect(json ? JSON.parse(r.stdout) : r.stdout.trim()).toEqual(
        json
          ? { ran: false, reason: "no_ready_requests" }
          : "No ready requests available.",
      );
    }
  });
  test("try the next ready task on conflict and pass only literal args and request data to a worker", async () => {
    const f = setup();
    const r = await f.run(
      [
        ...start,
        "--ready",
        "--conversation",
        other,
        "--match-capabilities",
        "--lease-seconds",
        "60",
        ...child(`
      const e=process.env;
      console.log(JSON.stringify([e.NECH_REQUEST_ID,e.NECH_CONVERSATION_ID,e.NECH_REQUEST_TITLE,e.NECH_REQUEST_BODY,e.NECH_REQUEST_LEASE_TOKEN,e.NECH_REQUEST_INPUT_JSON,e.NECH_REQUEST_THREAD_ROOT_ID,e.NECH_TOKEN==="nech_pat_testSecret",process.argv.slice(1)]))
    `),
        "--",
        "--token",
        "$(echo bad)",
      ],
      (url, body) =>
        body.includes('"requestId":"' + other + '"')
          ? failure(409, "CONFLICT")
          : answer(url),
      { human: true },
    );
    expect(r.exit, r.stderr).toBe(0);
    expect(Object.fromEntries(f.calls[0]?.url.searchParams ?? [])).toEqual({
      role: "claimable",
      readyOnly: "true",
      limit: "20",
      conversationId: other,
      matchCapabilities: "true",
    });
    expect(f.calls.map((c) => c.url.pathname)).toEqual([
      "/v1/requests",
      "/v1/requests/claim",
      "/v1/requests/claim",
      "/v1/requests/status",
      "/v1/requests/respond",
    ]);
    const bodies = f.calls.filter((c) => c.body).map((c) => JSON.parse(c.body));
    expect(new Set(bodies.map((b) => b.idempotencyKey)).size).toBe(3);
    expect(bodies[1]).toMatchObject({ leaseSeconds: 60, requestId: id });
    expect(bodies[2]).toMatchObject({ requestId: id, leaseToken: 7 });
    expect(JSON.parse(bodies[2].text)).toEqual([
      id,
      other,
      "Train",
      "Check dates",
      "7",
      '{"day":2}',
      other,
      false,
      ["--token", "$(echo bad)"],
    ]);
    expect((await f.run(["requests", "renew", id])).exit).toBe(2);
  });
  test("renew while running and respond with the latest token and bounded Unicode", async () => {
    const f = setup();
    const r = await f.run(
      [
        ...single,
        ...child('setTimeout(()=>console.log("😀".repeat(14000)),80)'),
      ],
      answer,
      { human: true, deps: { renewAfterMs: () => 20 } },
    );
    expect(r.exit, r.stderr).toBe(0);
    expect(f.calls[0]?.url.pathname).toBe("/v1/requests/claim");
    expect(f.calls.some((c) => c.url.pathname.endsWith("/renew-lease"))).toBe(
      true,
    );
    expect(JSON.parse(f.calls.at(-1)?.body ?? "")).toMatchObject({
      text: "😀".repeat(12000),
      leaseToken: 8,
    });
  });
  for (const action of ["release", "fail"]) {
    test("nonzero exit calls " + action, async () => {
      const f = setup();
      const r = await f.run(
        [
          ...single,
          ...(action === "release" ? ["--on-failure", "release"] : []),
          ...child(
            'console.error("nech_pat_fake "+ "a".repeat(3000));process.exitCode=2',
          ),
        ],
        answer,
        { human: true },
      );
      expect(r.exit).toBe(1);
      expect(f.calls.at(-1)?.url.pathname).toBe("/v1/requests/" + action);
      const body = JSON.parse(f.calls.at(-1)?.body ?? "");
      expect(body.leaseToken).toBe(7);
      if (action === "fail") {
        expect(body.reason).toHaveLength(2000);
        expect(body.reason).toStartWith("[REDACTED]");
      }
      expect((await f.run(["requests", "release", id])).exit).toBe(2);
    });
  }
  for (const reason of ["lost lease", "SIGINT"]) {
    test.skipIf(process.platform === "win32")(
      reason + " stops a subprocess holding the pipes after its parent exits",
      async () => {
        const f = setup();
        const controller = new AbortController();
        const pidFile = join(f.HOME, "pid");
        const background = `
          const { renameSync, writeFileSync } = require("node:fs");
          const [, path, parent] = process.argv;
          process.on("SIGTERM", () => writeFileSync(path + ".term", ""));
          const ready = setInterval(() => {
            if (process.ppid === Number(parent)) return;
            clearInterval(ready);
            writeFileSync(path + ".tmp", String(process.pid));
            renameSync(path + ".tmp", path);
          }, 10);
          setTimeout(() => process.exit(1), 4000);
        `;
        const worker = `
          require("node:child_process").spawn(process.execPath,
            ["-e", process.argv[1], process.argv[2], String(process.pid)],
            { stdio: "inherit" }).unref();
        `;
        const run = f.run(
          [...single, ...child(worker), background, pidFile],
          (url) => {
            if (!url.pathname.endsWith("renew-lease") || !existsSync(pidFile))
              return answer(url);
            if (reason === "SIGINT") controller.abort("SIGINT");
            return failure(409, "CLAIM_LEASE_STALE");
          },
          {
            human: true,
            deps: { renewAfterMs: () => 25, signal: controller.signal },
          },
        );
        const deadline = Date.now() + 2500;
        while (!existsSync(pidFile) && Date.now() < deadline)
          await Bun.sleep(10);
        const pid = Number(readFileSync(pidFile, "utf8"));
        if (!Number.isSafeInteger(pid) || pid <= 1)
          throw Error("Invalid worker PID");
        const alive = () => {
          try {
            return process.kill(pid, 0);
          } catch (error) {
            if (
              error instanceof Error &&
              "code" in error &&
              error.code === "ESRCH"
            )
              return false;
            throw error;
          }
        };
        try {
          while (alive() && Date.now() < deadline) await Bun.sleep(10);
          expect(alive()).toBe(false);
          expect(existsSync(pidFile + ".term")).toBe(true);
          expect((await run).exit).toBe(reason === "SIGINT" ? 130 : 5);
          expect(f.calls.at(-1)?.url.pathname).toBe(
            reason === "SIGINT"
              ? "/v1/requests/release"
              : "/v1/requests/renew-lease",
          );
        } finally {
          if (alive()) process.kill(pid, "SIGKILL");
          await run;
        }
      },
    );
  }
  for (const interrupt of [false, true]) {
    test(
      interrupt
        ? "SIGINT releases even with the session aborted"
        : "lost lease stops the child without any response",
      async () => {
        const f = setup();
        const controller = new AbortController();
        const r = await f.run(
          [...single, ...child("setInterval(()=>{},10000)")],
          (url) => {
            if (url.pathname.endsWith("renew-lease")) {
              if (interrupt) controller.abort("SIGINT");
              return failure(409, "CLAIM_LEASE_STALE");
            }
            return answer(url);
          },
          {
            human: true,
            deps: { renewAfterMs: () => 60, signal: controller.signal },
          },
        );
        expect(r.exit).not.toBe(0);
        if (!interrupt) expect(r.stderr).toMatch(/lease/i);
        expect(f.calls.at(-1)?.url.pathname).toBe(
          interrupt ? "/v1/requests/release" : "/v1/requests/renew-lease",
        );
        expect((await f.run(["requests", "renew", id])).exit).toBe(2);
      },
    );
  }
});

test("[control:schedule-cli] use exactly one time flag and keep the UTC deadline", async () => {
  const now = () => new Date("2028-02-01T12:00:00Z");
  const args = [
    "messages",
    "schedule",
    "--conversation",
    id,
    "--text",
    "Invoice",
  ];
  for (const flags of [
    [],
    ["--in", "0m"],
    ["--in", "31d"],
    ["--in", "1h", "--at", "2028-02-01T14:00:00Z"],
    ["--at", "1m"],
    ["--at", "2028-02-01T12:00:59Z"],
  ]) {
    const { run, calls } = setup();
    expect(
      (await run([...args, ...flags], undefined, { deps: { now } })).exit,
    ).toBe(2);
    expect(calls).toHaveLength(0);
  }
  for (const flags of [
    ["--in", "1m"],
    ["--at", "2028-02-01T13:01:00+01:00"],
  ]) {
    const { run, calls } = setup();
    expect(
      (await run([...args, ...flags], undefined, { deps: { now } })).exit,
    ).toBe(0);
    expect(JSON.parse(calls[0]?.body ?? "{}").sendAt).toBe(
      "2028-02-01T12:01:00.000Z",
    );
  }
});

test("structured-data-cli", async () => {
  const data = { total: 42 };
  const json = JSON.stringify(data);
  for (const command of ["send", "schedule", "edit"]) {
    const f = setup();
    const file = join(f.HOME, "invoice.json");
    writeFileSync(file, json);
    const input =
      command === "send"
        ? ["--data", json]
        : [
            "--data-file",
            command === "schedule" ? file : "-",
            "--text",
            "Ready",
          ];
    const flags =
      command === "edit"
        ? [id, "--expected-revision", "0"]
        : command === "schedule"
          ? ["--in", "5m", ...key]
          : key;
    const result = await f.run(
      [
        "messages",
        command,
        ...flags,
        "--conversation",
        id,
        ...input,
        "--data-title",
        "Invoice",
        "--data-schema",
        "invoice.summary",
      ],
      undefined,
      { input: json },
    );
    expect(result.exit, result.stderr).toBe(0);
    expect(JSON.parse(f.calls[0]?.body ?? "{}").blocks).toEqual([
      ...(command === "send" ? [] : [{ type: "text", text: "Ready" }]),
      { type: "data", data, title: "Invoice", schema: "invoice.summary" },
    ]);
  }
  for (const flags of [
    ["--data", "[]"],
    ["--data", JSON.stringify({ items: Array(200).fill(null) })],
    ["--data", JSON.stringify({ note: "\u0000" })],
    ["--data", "{"],
    ["--data-title", "A"],
    ["--data", json, "--data-file", "-"],
    ["--data-file", "-", "--text-stdin"],
    ["--data", '{"__proto__":true}'],
  ]) {
    const f = setup();
    expect(
      (
        await f.run([
          "messages",
          "send",
          "--conversation",
          id,
          ...flags,
          ...key,
        ])
      ).exit,
    ).toBe(2);
    expect(f.calls).toHaveLength(0);
  }
});
