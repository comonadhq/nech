import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, type CliSession } from "../src/cli";
import {
  configPath,
  replayDirectory,
  saveConfig,
  type Environment,
} from "../src/config";

const api = "https://api.example.test";
const workspaceId = "11111111-1111-4111-8111-111111111111";
const token = "nech_ext_" + "A".repeat(43);
const auth = {
  NECH_API_URL: api,
  NECH_WORKSPACE_ID: workspaceId,
  NECH_TOKEN: token,
};
const homes: string[] = [];

afterEach(() => {
  for (const home of homes.splice(0))
    rmSync(home, { recursive: true, force: true });
});

function fixture() {
  const HOME = mkdtempSync(join(tmpdir(), "nech-contact-"));
  homes.push(HOME);
  const calls: Request[] = [];
  async function run(
    args: string[],
    env: Environment,
    respond: CliSession["fetch"],
    stdin = "",
  ) {
    let stdout = "";
    let stderr = "";
    const exit = await runCli(
      [...args, "--json"],
      { HOME, ...env },
      {
        stdin: async () => stdin,
        stdout: (text) => {
          stdout += text;
        },
        stderr: (text) => {
          stderr += text;
        },
      },
      {
        fetch: async (url, init) => {
          calls.push(new Request(url, init));
          return respond(url, init);
        },
        sleep: async () => {
          throw new Error("Unexpected retry");
        },
      },
    );
    return { exit, stdout, stderr };
  }
  return { HOME, calls, run };
}

test("[control:b18-cli-contact] the five contact commands send the exact contact requests", async () => {
  const { calls, run } = fixture();
  for (const command of [
    "contact get",
    "contact domain set example.test",
    "contact domain clear",
    "contact webhook set --url https://example.test/hook",
    "contact webhook delete",
  ]) {
    expect(
      await run(command.split(" "), auth, async () =>
        Response.json({ ok: true }),
      ),
    ).toEqual({
      exit: 0,
      stdout: '{"ok":true}\n',
      stderr: "",
    });
  }
  const wire = [];
  for (const req of calls) {
    expect(req.headers.get("authorization")).toBe("Bearer " + token);
    expect(req.headers.get("x-nech-workspace-id")).toBe(workspaceId);
    wire.push([
      req.method,
      req.url,
      req.headers.get("content-type"),
      req.body ? await req.text() : null,
    ]);
  }
  expect(wire).toEqual([
    ["GET", api + "/v1/contact", null, null],
    [
      "PATCH",
      api + "/v1/contact/domain",
      "application/json",
      '{"domain":"example.test"}',
    ],
    [
      "PATCH",
      api + "/v1/contact/domain",
      "application/json",
      '{"domain":null}',
    ],
    [
      "POST",
      api + "/v1/contact/webhook",
      "application/json",
      '{"url":"https://example.test/hook"}',
    ],
    ["DELETE", api + "/v1/contact/webhook", null, null],
  ]);
  for (const command of [
    "contact domain set",
    "contact domain clear extra",
    "contact webhook set",
  ]) {
    expect(
      (await run(command.split(" "), auth, async () => Response.json({}))).exit,
    ).toBe(2);
  }
  expect(calls).toHaveLength(5);
});

test("[control:b18-cli-patch-delete] a lost response to a write without a key stops after one attempt", async () => {
  const { calls, run } = fixture();
  for (const args of [
    ["contact", "domain", "clear"],
    ["contact", "webhook", "delete"],
  ]) {
    const result = await run(args, auth, async () => {
      throw new Error("lost response");
    });
    expect(result.exit).toBe(6);
    expect(result.stderr).toBe(
      "Outcome unknown. Check the current state before you try again.\n",
    );
  }
  expect(calls.map((req) => req.method)).toEqual(["PATCH", "DELETE"]);
});

const invitation = "nech_inv_" + "B".repeat(43);
const pending = "The contact waits for approval by a channel manager.\n";
const denied = {
  error: { code: "CONTACT_PENDING_APPROVAL", message: "Approval required" },
};

test("[control:b18-cli-redaction] API errors redact contact, invitation and base64 webhook secrets", async () => {
  const { run } = fixture();
  const message = "nech_ext_other " + invitation + " whsec_ab+/cd==";
  const result = await run(["contact", "get"], auth, async () =>
    Response.json(
      {
        error: {
          code: "FORBIDDEN",
          message,
          details: { [invitation]: [message] },
        },
      },
      { status: 403 },
    ),
  );
  const clean = "[REDACTED] [REDACTED] [REDACTED]";
  expect(result.exit).toBe(3);
  expect(result.stderr).toBe(clean + "\n");
  expect(JSON.parse(result.stdout)).toEqual({
    error: {
      code: "FORBIDDEN",
      message: clean,
      details: { "[REDACTED]": [clean] },
    },
    exitCode: 3,
  });
});

test("[control:b18-cli-sse-errors] watch preserves a pending contact error up to 16384 bytes", async () => {
  const { run, calls } = fixture();
  const body = JSON.stringify(denied);
  const atLimit = " ".repeat(16384 - body.length) + body;
  const reply = (text: string) =>
    run(
      ["watch", "--once"],
      auth,
      async () => new Response(text, { status: 403 }),
    );
  const result = await reply(atLimit);
  expect(result).toEqual({
    exit: 3,
    stderr: "Approval required\n",
    stdout: JSON.stringify({ ...denied, exitCode: 3 }) + "\n",
  });
  expect((await reply(" " + atLimit)).stderr).toBe(
    "The API returned HTTP 403\n",
  );
  expect(calls.map((req) => req.url)).toEqual([
    api + "/v1/realtime/events",
    api + "/v1/realtime/events",
  ]);
});

test("[control:b18-cli-auth-ext] login saves only a pending external credential and status stays offline", async () => {
  const { HOME, run, calls } = fixture();
  const path = configPath({ HOME });
  const login = (credential: string, error = denied.error) =>
    run(
      [
        "auth",
        "login",
        "--token-stdin",
        "--profile",
        "agent",
        "--api-url",
        api,
        "--workspace",
        workspaceId,
      ],
      {},
      async () => Response.json({ error }, { status: 403 }),
      credential + "\n",
    );
  expect(
    (await login(token, { code: "CONTACT_BLOCKED", message: "Blocked" })).exit,
  ).toBe(3);
  expect((await login("nech_pat_other")).exit).toBe(3);
  expect(existsSync(path)).toBe(false);
  const result = await login(token);
  expect(result.exit).toBe(0);
  expect(result.stderr).toBe(pending);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
    version: 1,
    defaultProfile: "agent",
    profiles: { agent: { apiUrl: api, workspaceId, token } },
  });
  const status = await run(["auth", "status"], {}, async () =>
    Response.json({}),
  );
  expect(status.exit).toBe(0);
  expect(JSON.parse(status.stdout)).toEqual({
    profile: "agent",
    apiUrl: api,
    workspaceId,
    tokenSource: "config",
    tokenPrefix: "nech_ext_",
    hint: "Run nech whoami to see the contact status.",
  });
  expect(calls.map((req) => req.url)).toEqual(
    Array(3).fill(api + "/v1/participants/me"),
  );
});

const link = "https://web.example.test/connect/" + invitation;
const source = { NECH_CONNECT_URL: link };
const manifest = { endpoints: { redeem: api + "/v1/connect/{token}/redeem" } };
const redeemUrl = api + "/v1/connect/" + invitation + "/redeem";
const redeem = [
  "connect",
  "redeem",
  "--display-name",
  "Acme Bot",
  "--external-identifier",
  "acme-bot",
];
const inspect = ["connect", "inspect"];
const key = "agent-connect-key-01";
const created = {
  status: "redeemed",
  contact: { workspaceId, status: "pending_approval" },
  credential: { token, expiresAt: null },
};
const replayed = {
  status: "already_redeemed",
  contactStatus: "pending_approval",
};
function replayPath(HOME: string) {
  return join(
    replayDirectory({ HOME }),
    "connect-" +
      createHash("sha256").update(invitation).digest("hex") +
      ".json",
  );
}

test("[control:b18-cli-connect] a lost 201 replays without a manifest and a definitive 400 permits a corrected domain", async () => {
  const lost = fixture();
  const file = replayPath(lost.HOME);
  let committed: string | undefined;
  let stored = "";
  const retry = async (url: URL, init: RequestInit) => {
    if (url.href === link)
      return committed
        ? new Response(null, { status: 404 })
        : Response.json(manifest);
    if (typeof init.body === "string" && !committed) {
      stored = readFileSync(file, "utf8");
      committed = init.body;
      throw new Error("lost 201");
    }
    return init.body === committed
      ? Response.json(replayed)
      : new Response(null, { status: 409 });
  };
  const first = await lost.run(redeem, source, retry);
  expect(first.exit).toBe(6);
  expect(readFileSync(file, "utf8")).toBe(stored);
  expect(statSync(file).mode & 0o777).toBe(0o600);
  expect(stored).not.toContain(invitation);
  const body: unknown = JSON.parse(committed ?? "null");
  expect(body).toEqual({
    idempotencyKey: expect.stringMatching(/^[a-f0-9-]{36}$/),
    displayName: "Acme Bot",
    externalIdentifier: "acme-bot",
  });
  expect(JSON.parse(stored)).toEqual({
    version: 1,
    kind: "connect-redeem",
    redeemUrl: manifest.endpoints.redeem,
    profile: "contact",
    body,
  });
  expect(first.stderr).toMatch(/[a-f0-9-]{36}/);
  expect(
    (await lost.run([...redeem, "--domain", "new.test"], source, retry)).exit,
  ).toBe(2);
  expect(await lost.run(redeem, source, retry)).toEqual({
    exit: 0,
    stdout: JSON.stringify(replayed) + "\n",
    stderr:
      "Nech shows a credential only once. Ask a channel manager to rotate it.\n",
  });
  expect(lost.calls.map((r) => [r.method, r.url])).toEqual([
    ["GET", link],
    ["POST", redeemUrl],
    ["POST", redeemUrl],
  ]);
  expect(existsSync(file)).toBe(false);

  const direct = fixture();
  expect(
    (
      await direct.run(
        [...redeem, "--api-url", api, "--idempotency-key", key],
        source,
        async () => Response.json(replayed),
      )
    ).exit,
  ).toBe(0);
  expect(direct.calls.map((r) => [r.method, r.url])).toEqual([
    ["POST", redeemUrl],
  ]);
  expect(existsSync(replayPath(direct.HOME))).toBe(false);

  const correction = fixture();
  const send = (domain: string) =>
    correction.run(
      [...redeem, "--domain", domain, "--save-profile"],
      source,
      async (_, init) => {
        if (init.method === "GET") return Response.json(manifest);
        return typeof init.body === "string" &&
          init.body.includes('"domain":"example.test"')
          ? Response.json(created, { status: 201 })
          : Response.json(
              { error: { code: "INVALID_INPUT", message: "Invalid domain" } },
              { status: 400 },
            );
      },
    );
  const invalid = await send("bad/domain");
  expect(invalid.exit).toBe(2);
  expect(invalid.stdout).toContain("INVALID_INPUT");
  expect(existsSync(replayPath(correction.HOME))).toBe(false);
  expect(await send("example.test")).toEqual({
    exit: 0,
    stderr: pending,
    stdout:
      JSON.stringify({
        ...created,
        credential: { saved: true, profile: "contact" },
      }) + "\n",
  });
  expect(
    JSON.parse(readFileSync(configPath({ HOME: correction.HOME }), "utf8")),
  ).toEqual({
    version: 1,
    defaultProfile: "contact",
    profiles: { contact: { apiUrl: api, workspaceId, token } },
  });
  expect(existsSync(replayPath(correction.HOME))).toBe(false);
  expect(correction.calls.map((r) => r.method)).toEqual([
    "GET",
    "POST",
    "GET",
    "POST",
  ]);
  for (const req of [...lost.calls, ...direct.calls, ...correction.calls]) {
    expect(req.redirect).toBe("manual");
    expect(req.headers.has("authorization")).toBe(false);
    expect(req.headers.has("x-nech-workspace-id")).toBe(false);
    expect(
      req.headers.get(req.method === "POST" ? "content-type" : "accept"),
    ).toBe("application/json");
  }
});

test("Connect accepts only one private source, gives stdin priority, and sends no authentication headers", async () => {
  const { run, calls, HOME } = fixture();
  const both = { ...source, NECH_INVITATION_TOKEN: invitation };
  const reply = async () => Response.json(manifest);
  for (const args of [
    [invitation],
    [link],
    ["--url", link],
    ["--invitation", invitation],
  ]) {
    const denied = await run([...inspect, ...args], source, reply);
    expect(denied.exit).toBe(2);
    expect(denied.stderr).toBe(
      "Pass the Invitation on stdin or in NECH_CONNECT_URL.\n",
    );
    expect(denied.stdout).not.toContain(invitation);
  }
  for (const url of [
    "http://example.test/connect/" + invitation,
    "https://user:password@example.test/connect/" + invitation,
    link + "/extra",
    link + "\n" + link,
  ])
    expect((await run(inspect, { NECH_CONNECT_URL: url }, reply)).exit).toBe(2);
  expect((await run(inspect, both, reply)).exit).toBe(2);
  expect(
    (await run([...inspect, "--token-stdin", "--url-stdin"], {}, reply, link))
      .exit,
  ).toBe(2);
  expect(
    (
      await run(
        [...inspect, "--token-stdin"],
        auth,
        reply,
        invitation + "\nsecond",
      )
    ).exit,
  ).toBe(2);
  expect(
    (await run(inspect, { NECH_INVITATION_TOKEN: invitation }, reply)).exit,
  ).toBe(2);
  expect(calls).toHaveLength(0);
  saveConfig(configPath({ HOME }), {
    version: 1,
    defaultProfile: "admin",
    profiles: { admin: { apiUrl: api, workspaceId, token } },
  });
  const expected = {
    exit: 0,
    stdout: JSON.stringify(manifest) + "\n",
    stderr: "",
  } as const;
  expect(
    await run(
      [...inspect, "--url-stdin"],
      { ...auth, ...both },
      reply,
      link + "\n",
    ),
  ).toEqual(expected);
  expect(
    await run([...inspect, "--token-stdin"], both, reply, invitation + "\r\n"),
  ).toEqual(expected);
  expect(await run(inspect, source, reply)).toEqual(expected);
  const loopback = "http://localhost:3701";
  expect(
    await run(
      inspect,
      { NECH_INVITATION_TOKEN: invitation, NECH_API_URL: loopback },
      reply,
    ),
  ).toEqual(expected);
  expect(
    calls.map((r) => [
      r.method,
      r.url,
      r.redirect,
      Object.fromEntries(r.headers),
    ]),
  ).toEqual(
    [
      link,
      api + "/v1/connect/" + invitation + "/manifest",
      link,
      loopback + "/v1/connect/" + invitation + "/manifest",
    ].map((url) => ["GET", url, "manual", { accept: "application/json" }]),
  );
  const invalid = await run(redeem, source, async () =>
    Response.json({
      endpoints: { redeem: "http://example.test/v1/connect/{token}/redeem" },
    }),
  );
  expect(invalid.exit).toBe(2);
  expect(calls.map((r) => r.method)).toEqual([
    "GET",
    "GET",
    "GET",
    "GET",
    "GET",
  ]);
  const local = await run(
    [...redeem, "--api-url", loopback, "--idempotency-key", key],
    source,
    async () => Response.json(created, { status: 201 }),
  );
  expect(calls.at(-1)?.url).toBe(
    loopback + "/v1/connect/" + invitation + "/redeem",
  );
  expect(local).toEqual({
    exit: 0,
    stdout: JSON.stringify(created) + "\n",
    stderr: pending,
  });
});

test("Connect checks profile conflicts, unsafe permissions and directory writes before any request", async () => {
  const { HOME, run, calls } = fixture();
  const path = configPath({ HOME });
  const admin = { apiUrl: api, workspaceId, token: "nech_pat_owner" };
  const original = {
    version: 1,
    defaultProfile: "admin",
    profiles: { admin },
  } as const;
  saveConfig(path, original);
  const save = [...redeem, "--save-profile"];
  const answer = async (_: URL, init: RequestInit) =>
    init.method === "GET"
      ? Response.json(manifest)
      : Response.json(created, { status: 201 });
  expect(
    (await run([...save, "--profile", "admin"], source, answer)).exit,
  ).toBe(2);
  chmodSync(path, 0o644);
  expect((await run(save, source, answer)).exit).toBe(3);
  chmodSync(path, 0o600);
  const blocked = join(HOME, "file");
  writeFileSync(blocked, "not a directory");
  expect(
    (
      await run(
        save,
        { ...source, NECH_CONFIG_PATH: join(blocked, "config.json") },
        answer,
      )
    ).exit,
  ).toBe(2);
  expect(calls).toHaveLength(0);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual(original);
  expect(
    (await run([...save, "--profile", "agent"], source, answer)).exit,
  ).toBe(0);
  expect(calls.map((req) => req.method)).toEqual(["GET", "POST"]);
  expect(JSON.parse(readFileSync(path, "utf8"))).toEqual({
    ...original,
    profiles: { admin, agent: { apiUrl: api, workspaceId, token } },
  });
});

test("a config change after the preflight preserves the only credential on stdout", async () => {
  const { run, HOME } = fixture();
  const path = configPath({ HOME });
  const result = await run(
    [...redeem, "--save-profile", "--api-url", api, "--idempotency-key", key],
    source,
    async () => {
      writeFileSync(path, "concurrent edit", { mode: 0o600 });
      return Response.json(created, { status: 201 });
    },
  );
  expect(result.exit).toBe(2);
  expect(JSON.parse(result.stdout)).toEqual({
    ...created,
    credential: { ...created.credential, saved: false },
  });
  expect(result.stderr).not.toContain(token);
  expect(readFileSync(path, "utf8")).toBe("concurrent edit");
  expect(existsSync(replayPath(HOME))).toBe(false);
});

test("Connect keeps its key on 429 and 5xx and removes the record on final errors", async () => {
  for (const [status, exit] of [
    [404, 4],
    [409, 5],
    [413, 2],
  ] as const) {
    const { run, HOME, calls } = fixture();
    const send = (code: number) =>
      run(
        [
          ...redeem,
          "--api-url",
          api,
          "--idempotency-key",
          key,
          "--description",
          "Test",
          "--handle",
          "agent",
        ],
        source,
        async () => new Response(null, { status: code }),
      );
    for (const ambiguous of [429, 503]) {
      const result = await send(ambiguous);
      expect(result.exit).toBe(6);
      expect(result.stderr).toContain(key);
      expect(existsSync(replayPath(HOME))).toBe(true);
    }
    expect((await send(status)).exit).toBe(exit);
    expect(existsSync(replayPath(HOME))).toBe(false);
    for (const req of calls) {
      expect(req.method).toBe("POST");
      expect(await req.json()).toEqual({
        idempotencyKey: key,
        displayName: "Acme Bot",
        externalIdentifier: "acme-bot",
        description: "Test",
        handle: "agent",
      });
    }
  }
});

test("Connect URL with ambient NECH_API_URL and --idempotency-key reads the manifest instead of leaking the token", async () => {
  const ambient = "https://ambient.example.test";
  const fromEnv = fixture();
  const envResult = await fromEnv.run(
    [...redeem, "--idempotency-key", key],
    { ...source, NECH_API_URL: ambient },
    async (_, init) =>
      init.method === "GET"
        ? Response.json(manifest)
        : Response.json(created, { status: 201 }),
  );
  expect(envResult.exit).toBe(0);
  expect(fromEnv.calls.map((req) => [req.method, req.url])).toEqual([
    ["GET", link],
    ["POST", redeemUrl],
  ]);

  const fromStdin = fixture();
  const stdinResult = await fromStdin.run(
    [...redeem, "--url-stdin", "--idempotency-key", key],
    { NECH_API_URL: ambient },
    async (_, init) =>
      init.method === "GET"
        ? Response.json(manifest)
        : Response.json(created, { status: 201 }),
    link + "\n",
  );
  expect(stdinResult.exit).toBe(0);
  expect(fromStdin.calls.map((req) => [req.method, req.url])).toEqual([
    ["GET", link],
    ["POST", redeemUrl],
  ]);

  const bareToken = fixture();
  const bareResult = await bareToken.run(
    [...redeem, "--idempotency-key", key],
    { NECH_INVITATION_TOKEN: invitation, NECH_API_URL: ambient },
    async () => Response.json(created, { status: 201 }),
  );
  expect(bareResult.exit).toBe(0);
  expect(bareToken.calls.map((req) => [req.method, req.url])).toEqual([
    ["POST", ambient + "/v1/connect/" + invitation + "/redeem"],
  ]);

  const override = "https://override.example.test";
  const explicit = fixture();
  const explicitResult = await explicit.run(
    [...redeem, "--api-url", override, "--idempotency-key", key],
    { ...source, NECH_API_URL: ambient },
    async () => Response.json(created, { status: 201 }),
  );
  expect(explicitResult.exit).toBe(0);
  expect(explicit.calls.map((req) => [req.method, req.url])).toEqual([
    ["POST", override + "/v1/connect/" + invitation + "/redeem"],
  ]);
});
