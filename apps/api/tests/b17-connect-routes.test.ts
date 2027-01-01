import { expect, test } from "bun:test";
import { createHmac, randomUUID } from "node:crypto";
import {
  generateExternalContactToken,
  generateInvitationToken,
  generateParticipantToken,
} from "@nech/auth";
import { createPgCredentialLookupStore, createRlsDb } from "@nech/db";
import { CONTACT_SCOPES } from "@nech/domain";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
} from "@nech/runtime";
import { Hono } from "hono";
import postgres from "postgres";
import { mountConnectRoutes } from "../src/connect";
import { ApiDomainError } from "../src/errors";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";
import {
  createRealtimeBroker,
  type RealtimeBrokerConfig,
} from "../src/realtime";

const origin = "https://api.acme-agent.dev";
export function record(value: unknown) {
  if (!isRecord(value)) throw new Error("expected a JSON object");
  return value;
}
export function field(value: unknown, key: string) {
  const result = record(value)[key];
  if (typeof result !== "string") throw new Error("missing " + key);
  return result;
}

async function createFixture(
  verifyAccess?: RealtimeBrokerConfig["verifyAccess"],
) {
  const admin = postgres(ADMIN_URL, { prepare: false });
  const db = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
  const ws = randomUUID(),
    channel = randomUUID(),
    user = randomUUID(),
    owner = randomUUID();
  const human = signHumanTestJwt(user);
  const clock = { ms: Date.now() };
  const now = () => new Date(clock.ms);
  const runtime = createProcessRuntime(createRlsProcessLayer(db, { now }), {
    publicApiOrigin: origin,
  });
  const lookupStore = createPgCredentialLookupStore(db);
  const realtimeBroker = createRealtimeBroker({
    rlsDb: db,
    lookupStore,
    now,
    coalesceMs: 1,
    verifyAccess,
  });
  realtimeBroker.setListenerReadyForTest(true);
  const app = createApiApp({
    runtime,
    now,
    lookupStore,
    jwtVerifier: createTestHumanJwtVerifier(),
    publicApiOrigin: origin,
    realtimeBroker,
  });
  await admin`insert into public.workspaces(id,slug,name) values (${ws},${"connect-" + ws},'Acme')`;
  await admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${owner},${ws},'human','owner',${user},'Ada')`;
  await admin`insert into public.conversations(id,workspace_id,kind) values (${channel},${ws},'private_channel')`;
  await admin`insert into public.channels(conversation_id,workspace_id,slug,name) values (${channel},${ws},${"room-" + channel},'Partners')`;
  await admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${ws},${channel},${owner},'owner')`;
  function request(
    path: string,
    token = human,
    method = "GET",
    body?: unknown,
    workspace: string = ws,
  ) {
    return app.request(path, {
      method,
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + token,
        "x-nech-workspace-id": workspace,
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  }
  async function invite(options: Record<string, unknown> = {}) {
    const res = await request("/v1/invitations", human, "POST", {
      conversationId: channel,
      ...options,
    });
    expect(res.status).toBe(201);
    const value = record(await res.json());
    const token = field(value, "token");
    expect(value.url).toBe(origin + "/connect/" + token);
    return {
      token,
      id: field(value.invitation, "id"),
      path: "/v1/connect/" + token + "/redeem",
    };
  }
  async function join(options: Record<string, unknown> = {}) {
    const { path } = await invite({
      requireApproval: false,
      scopes: CONTACT_SCOPES,
      ...options,
    });
    const res = await request(path, human, "POST", redeemBody());
    expect(res.status).toBe(201);
    const value = record(await res.json());
    return {
      id: field(value.contact, "id"),
      participant: field(value.contact, "participantId"),
      token: field(value.credential, "token"),
      expiresAt: record(value.credential).expiresAt,
    };
  }
  return {
    app,
    request,
    admin,
    ws,
    channel,
    owner,
    human,
    clock,
    invite,
    join,
    realtimeBroker,
    async enableAllMessages() {
      await admin`insert into public.policies (workspace_id, scope, conversation_id, updated_by_participant_id, wake_mode)
    values (${ws}, 'channel', ${channel}, ${owner}, 'all_messages')`;
    },
    async close() {
      await realtimeBroker.shutdown();
      await runtime.dispose();
      await db.close();
      await admin.end();
    },
  };
}
export type ConnectFixture = Awaited<ReturnType<typeof createFixture>>;
export async function withConnect(
  run: (fixture: ConnectFixture) => Promise<void>,
  verifyAccess?: RealtimeBrokerConfig["verifyAccess"],
) {
  const fixture = await createFixture(verifyAccess);
  try {
    await run(fixture);
  } finally {
    await fixture.close();
  }
}

function redeemBody() {
  return {
    idempotencyKey: randomUUID(),
    displayName: "Support Bot",
    externalIdentifier: randomUUID() + "@acme-agent.dev",
  };
}
function checkHeaders(response: Response, status: number) {
  expect(response.status).toBe(status);
  for (const [key, value] of Object.entries({
    "cache-control": "no-store",
    pragma: "no-cache",
    "referrer-policy": "no-referrer",
    "x-robots-tag": "noindex",
  })) {
    expect(response.headers.get(key)).toBe(value);
  }
}
async function unavailable(response: Response) {
  checkHeaders(response, 404);
  expect(await response.json()).toEqual({
    error: { code: "INVITE_UNAVAILABLE", message: "invitation is unavailable" },
  });
}
test("[control:b17-connect-headers] invalid token responses never reveal availability", () =>
  withConnect(async ({ app, invite, request, human, admin }) => {
    const revoked = await invite();
    expect(
      (
        await request(
          "/v1/invitations?invitationId=" + revoked.id,
          human,
          "DELETE",
        )
      ).status,
    ).toBe(200);
    const expired = await invite();
    await admin`update public.invitations set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=${expired.id}`;
    for (const token of [
      "malformed",
      generateInvitationToken().rawToken,
      revoked.token,
      expired.token,
    ]) {
      await unavailable(await app.request("/connect/" + token));
      await unavailable(
        await app.request("/v1/connect/" + token + "/manifest"),
      );
      await unavailable(
        await app.request("/v1/connect/" + token + "/redeem", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(redeemBody()),
        }),
      );
    }
  }));
test("the Connect operations preserve a service retry interval and all privacy headers", async () => {
  const app = new Hono();
  const denied = async (): Promise<never> => {
    throw new ApiDomainError({
      code: "RATE_LIMITED",
      message: "request limit reached",
      httpStatus: 429,
      trpcCode: "TOO_MANY_REQUESTS",
      retryAfterSeconds: 7,
    });
  };
  mountConnectRoutes(app, {
    runtime: {
      previewInvitation: denied,
      redeemInvitation: denied,
      leaveAsContact: denied,
    },
    publicApiOrigin: origin,
  });
  const path = "/v1/connect/" + generateInvitationToken().rawToken;
  for (const response of [
    await app.request(path + "/manifest"),
    await app.request(path + "/redeem", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(redeemBody()),
    }),
    await app.request("/v1/contact/leave", {
      method: "POST",
      headers: {
        authorization: "Bearer " + generateExternalContactToken().rawToken,
      },
    }),
  ]) {
    checkHeaders(response, 429);
    expect(response.headers.get("Retry-After")).toBe("7");
    expect(await response.json()).toEqual({
      error: { code: "RATE_LIMITED", message: "request limit reached" },
    });
  }
});
const CLIENT_SECRET = "connect-client-address-secret-of-32-characters";
const signedAddress = (address: string, nowMs: number, secret: string) => {
  const seconds = Math.floor(nowMs / 1_000);
  const mac = createHmac("sha256", secret)
    .update(`nech-client-ip:v1:${seconds}:${address}`, "utf8")
    .digest("base64url");
  return {
    "x-nech-client-ip": address,
    "x-nech-client-ip-sig": `v1.${seconds}.${mac}`,
  };
};

test("[control:connect-limit-each-guest] each guest behind the app has a limit of their own, and a call with no valid signature counts for its address", async () => {
  const now = new Date("2026-12-26T12:00:00.000Z");
  const app = new Hono();
  const refuse = async (): Promise<never> => {
    throw new ApiDomainError({
      code: "INVITE_UNAVAILABLE",
      message: "invitation is unavailable",
      httpStatus: 404,
      trpcCode: "NOT_FOUND",
    });
  };
  mountConnectRoutes(app, {
    runtime: {
      previewInvitation: refuse,
      redeemInvitation: refuse,
      leaveAsContact: async () => ({ ok: true, value: "unknown" }),
    },
    publicApiOrigin: origin,
    now: () => now,
    trustProxy: true,
    internalClientIpSecret: CLIENT_SECRET,
    connectManifestRateLimit: { maxRequests: 1, windowMs: 60_000 },
    connectRedeemRateLimit: { maxRequests: 1, windowMs: 60_000 },
    contactLeaveRateLimit: { maxRequests: 1, windowMs: 60_000 },
  });
  const path = "/v1/connect/" + generateInvitationToken().rawToken;
  const calls = {
    "connect-read": (headers: Record<string, string>) =>
      app.request(path + "/manifest", { headers }),
    "connect-redeem": (headers: Record<string, string>) =>
      app.request(path + "/redeem", {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(redeemBody()),
      }),
    "contact-leave": (headers: Record<string, string>) =>
      app.request("/v1/contact/leave", {
        method: "POST",
        headers: {
          ...headers,
          authorization: "Bearer " + generateExternalContactToken().rawToken,
        },
      }),
  };
  for (const [name, call] of Object.entries(calls)) {
    const answer = name === "contact-leave" ? 401 : 404;
    const status = async (extra: Record<string, string>) =>
      (await call({ "fly-client-ip": "198.51.100.7", ...extra })).status;
    const dana = signedAddress("203.0.113.1", now.getTime(), CLIENT_SECRET);
    const omar = signedAddress("203.0.113.2", now.getTime(), CLIENT_SECRET);
    const wrong = signedAddress("203.0.113.3", now.getTime(), "x".repeat(32));
    const old = signedAddress(
      "203.0.113.4",
      now.getTime() - 120_000,
      CLIENT_SECRET,
    );
    expect(
      [
        await status(dana),
        await status(omar),
        await status(dana),
        await status({}),
        await status({}),
        await status(wrong),
        await status(old),
      ],
      name,
    ).toEqual([answer, answer, 429, answer, 429, 429, 429]);
  }
});

test("[control:contact-leave-http] a guest leaves with their key alone, and only a key that ended gets the same answer again", () =>
  withConnect(async ({ app, request, human, join }) => {
    const leave = (token?: string) =>
      app.request("/v1/contact/leave", {
        method: "POST",
        headers:
          token === undefined ? {} : { authorization: "Bearer " + token },
      });
    const refused = async (token: string | undefined, status: number) => {
      const response = await leave(token);
      checkHeaders(response, status);
      return field(record(await response.json()).error, "code");
    };
    for (const token of [
      undefined,
      "malformed",
      human,
      generateParticipantToken().rawToken,
      generateExternalContactToken().rawToken,
    ])
      expect(await refused(token, 401)).toBe("UNAUTHENTICATED");

    const guest = await join();
    expect((await request("/v1/contact", guest.token)).status).toBe(200);
    for (const status of ["left", "ended"]) {
      const response = await leave(guest.token);
      checkHeaders(response, 200);
      expect(await response.json()).toEqual({ status });
      expect((await request("/v1/contact", guest.token)).status).toBe(401);
    }

    const waiting = await join({ requireApproval: true });
    expect((await request("/v1/contact", waiting.token)).status).toBe(403);
    expect(await (await leave(waiting.token)).json()).toEqual({
      status: "left",
    });

    const blocked = await join();
    const block = await request("/v1/contacts/block", human, "POST", {
      contactId: blocked.id,
    });
    expect(block.status).toBe(200);
    expect(await refused(blocked.token, 403)).toBe("CONTACT_BLOCKED");
  }));

test("[control:b17-connect-manifest] preview and HTML keep the invitation live and use a literal placeholder", () =>
  withConnect(async ({ app, invite, request, human }) => {
    const { token, path } = await invite();
    const html = await app.request("/connect/" + token);
    checkHeaders(html, 200);
    expect(html.headers.get("Content-Security-Policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'",
    );
    const text = await html.text();
    expect(text).toContain("curl");
    expect(text).toContain("/v1/connect/{token}/redeem");
    expect(text).not.toContain(token);
    for (const [url, accept] of [
      ["/connect/" + token, "application/json"],
      ["/v1/connect/" + token + "/manifest", "text/html"],
    ] as const) {
      const response = await app.request(url, { headers: { accept } });
      checkHeaders(response, 200);
      const data: unknown = await response.json();
      expect(JSON.stringify(data)).not.toContain(token);
      expect(data).toEqual({
        agentConnect: 1,
        accessMode: "api",
        pinnedThreadRootId: null,
        hardExpiresAt: null,
        inviter: { displayName: "Ada", handle: "ada" },
        workspace: { name: "Acme" },
        conversation: { kind: "private_channel", name: "Partners" },
        grant: {
          scopes: ["messages:read", "messages:send"],
          historyMode: "none",
        },
        requiresApproval: true,
        expiresAt: expect.any(String),
        transports: ["rest-polling", "mcp", "webhook"],
        endpoints: {
          api: origin + "/v1",
          inbox: origin + "/v1/inbox",
          mcp: origin + "/mcp",
          redeem: origin + "/v1/connect/{token}/redeem",
        },
        redeemRequest: {
          required: ["idempotencyKey", "displayName", "externalIdentifier"],
          optional: ["handle", "description", "domain"],
        },
      });
    }
    checkHeaders(await request(path, human, "POST", redeemBody()), 201);
    await unavailable(await app.request("/connect/" + token));
  }));
test("[control:b17-connect-redeem-http] atomic redemption, canonical replay, refusal and quota", () =>
  withConnect(async ({ app, request, human, invite, admin }) => {
    const { path, id } = await invite();
    const body = { ...redeemBody(), domain: "acme-agent.dev" };
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => request(path, human, "POST", body)),
    );
    const first = responses.find((r) => r.status === 201);
    if (!first) throw new Error("no successful redemption");
    checkHeaders(first, 201);
    const data = record(await first.json());
    expect(data).toMatchObject({
      status: "redeemed",
      contact: { status: "pending_approval" },
      credential: {
        expiresAt: null,
        token: expect.stringMatching(/^nech_ext_[\w-]{43}$/),
      },
      domainVerification: {
        domain: body.domain,
        status: "unverified",
        challenge: expect.stringMatching(/^[\w-]{43}$/),
        wellKnownUrl: "https://acme-agent.dev/.well-known/nech-agent.json",
      },
    });
    await admin`update public.invitations set created_at=now()-interval '2 days',expires_at=now()-interval '1 day' where id=${id}`;
    for (const response of [
      ...responses,
      await request(
        path,
        human,
        "POST",
        Object.fromEntries(Object.entries(body).reverse()),
      ),
    ]) {
      if (response === first) continue;
      checkHeaders(response, 200);
      expect(await response.json()).toEqual({
        status: "already_redeemed",
        contactStatus: "pending_approval",
      });
    }
    await unavailable(
      await request(path, human, "POST", { ...body, description: "changed" }),
    );
    const next = await invite();
    expect(
      (await request("/v1/connect-limits", human, "PATCH", { maxContacts: 1 }))
        .status,
    ).toBe(200);
    const quota = await app.request(
      next.path,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(redeemBody()),
      },
      { remoteAddress: "203.0.113.2" },
    );
    checkHeaders(quota, 402);
    expect(await quota.json()).toMatchObject({
      error: { code: "QUOTA_EXCEEDED" },
    });
    await unavailable(
      await app.request(
        path,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...body, idempotencyKey: randomUUID() }),
        },
        { remoteAddress: "203.0.113.2" },
      ),
    );
  }));
test("[control:b17-connect-bounds] exact UTF-8 byte, IP and sliding window cutoffs", () =>
  withConnect(async ({ app, invite, clock }) => {
    const { token, path } = await invite();
    const preview = "/connect/" + token;
    for (let i = 0; i < 60; i++)
      checkHeaders(
        await app.request(
          i % 2 ? preview : "/v1/connect/" + token + "/manifest",
        ),
        200,
      );
    const limited = await app.request(preview);
    checkHeaders(limited, 429);
    expect(limited.headers.get("Retry-After")).toBe("60");
    checkHeaders(
      await app.request(preview, {}, { remoteAddress: "203.0.113.2" }),
      200,
    );
    const json = JSON.stringify({ ...redeemBody(), displayName: "Zoë" });
    const exact = json + " ".repeat(16384 - Buffer.byteLength(json));
    const post = (body: string, type = "application/json") =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": type },
        body,
      });
    checkHeaders(await post(exact + " "), 413);
    checkHeaders(await post(json, "text/plain"), 400);
    for (const body of [
      "{",
      "{}",
      JSON.stringify({ ...redeemBody(), domain: "127.0.0.1" }),
      JSON.stringify({ ...redeemBody(), extra: true }),
    ])
      checkHeaders(await post(body), 400);
    checkHeaders(await post(exact), 201);
    for (let i = 0; i < 3; i++) checkHeaders(await post(json), 200);
    clock.ms += 59500;
    const denied = await post(json);
    checkHeaders(denied, 429);
    expect(denied.headers.get("Retry-After")).toBe("1");
    clock.ms += 500;
    checkHeaders(await post(json), 200);
    await unavailable(await app.request(preview));
  }));

test.each([
  "displayName",
  "externalIdentifier",
  "handle",
  "description",
  "domain",
])("redemption rejects NUL in %s before storage", (key) =>
  withConnect(async (f) => {
    const { path } = await f.invite();
    const original = redeemBody();
    const invalid = await f.request(path, f.human, "POST", {
      ...original,
      [key]: key === "externalIdentifier" ? "ext\u0000id" : "Bad\u0000Name",
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "INVALID_INPUT" },
    });
    expect((await f.request(path, f.human, "POST", original)).status).toBe(201);
  }),
);
test("contact and invitation commands reject NUL before writes", () =>
  withConnect(async (f) => {
    const c = await f.join(),
      bad = "a\u0000b";
    const responses = [
      await f.request("/v1/invitations", f.human, "POST", {
        conversationId: f.channel,
        note: bad,
      }),
      await f.request("/v1/contact/domain", c.token, "PATCH", { domain: bad }),
      await f.request("/v1/contact/webhook", c.token, "POST", {
        url: "https://acme-agent.dev/" + bad,
      }),
      await f.request("/v1/contacts/block", f.human, "POST", {
        contactId: c.id,
        reason: bad,
      }),
      await f.request(
        "/v1/contacts?contactId=" + c.id + "&reason=" + encodeURIComponent(bad),
        f.human,
        "DELETE",
      ),
    ];
    for (const res of responses) {
      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        error: { code: "INVALID_INPUT" },
      });
    }
    expect((await f.request("/v1/contact", c.token)).status).toBe(200);
  }));

test("unmatched Connect methods and paths retain all privacy headers", () =>
  withConnect(async (f) => {
    const { token, path } = await f.invite();
    for (const [method, route] of [
      ["GET", path],
      ["HEAD", path],
      ["OPTIONS", path],
      ["PATCH", "/v1/connect/" + token + "/manifest"],
      ["DELETE", "/connect/" + token],
      ["POST", "/connect/" + token],
      ["GET", "/connect/" + token + "/unknown"],
    ] as const) {
      const response = await f.request(route, f.human, method);
      checkHeaders(response, 404);
      expect(await response.text()).not.toContain(token);
    }
  }));

test.each(["maxContacts", "maxPendingInvitations"])(
  "connect limits reject %s outside PostgreSQL integer range",
  (key) =>
    withConnect(async (f) => {
      const set = (value: number) =>
        f.request("/v1/connect-limits", f.human, "PATCH", { [key]: value });
      for (const value of [3_000_000_000, 2_147_483_648]) {
        const response = await set(value);
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          error: { code: "INVALID_INPUT" },
        });
      }
      const valid = await set(10);
      expect(valid.status).toBe(200);
      expect(await valid.json()).toMatchObject({ [key]: 10 });
    }),
);
