import { test, expect } from "bun:test";
import { createSecretCipher, parseUserId } from "@nech/auth";
import { NECH_WEBSITE_URL } from "@nech/contracts";
import { createRlsDb, createPgCredentialLookupStore } from "@nech/db";
import {
  createLocalRateLimiter,
  createProcessRuntime,
  createRlsProcessLayer,
  createUpstashRateLimiter,
  type SharedRateLimitPort,
} from "@nech/runtime";
import { createApiApp } from "../src/main";

test("[control:b24-route-limits] public routes use their shared budget and preserve the refusal format", async () => {
  const db = createRlsDb({ connectionString: "postgres://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const user = parseUserId(crypto.randomUUID());
  if (!user.ok) throw new Error("invalid test user");
  const seen: { key: string; max: number }[] = [];
  const deny: SharedRateLimitPort["hit"] = async (key, budget) => {
    seen.push({ key, max: budget.maxRequests });
    return { _tag: "limited", retryAfterSeconds: 7 };
  };
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => ({ ok: true, value: { userId: user.value } }),
    },
    sharedLimiter: { hit: deny, peek: deny },
    trustProxy: true,
    billingProvider: { kind: "offline", webhookSecrets: ["test"] },
    secretCipher: createSecretCipher({
      activeKeyId: "k1",
      keys: new Map([["k1", Buffer.alloc(32, 1)]]),
    }),
    waitlist: {
      from: "hello@example.test",
      destination: { segmentId: "segment", newsTopicId: "topic" },
      send: async () => ({ status: 500, body: null }),
    },
  });
  try {
    for (const [method, path, max, shape] of [
      ["POST", "/v1/me/workspaces", 20, "RATE_LIMITED"],
      ["POST", "/oauth/register", 20, "invalid_client_metadata"],
      ["GET", "/connect/test", 60, "RATE_LIMITED"],
      ["GET", "/v1/connect/test/manifest", 60, "RATE_LIMITED"],
      ["POST", "/v1/connect/test/redeem", 10, "RATE_LIMITED"],
      ["POST", "/v1/contact/leave", 10, "RATE_LIMITED"],
      ["POST", "/a2a", 60, "jsonrpc"],
      ["POST", "/adapters/email/id", 120, ""],
      ["POST", "/adapters/telegram/id", 120, ""],
      ["POST", "/webhooks/stripe", 120, "RATE_LIMITED"],
      ["POST", "/oauth/token", 60, "invalid_request"],
      ["POST", "/oauth/revoke", 60, "invalid_request"],
      ["POST", "/v1/invites/preview", 30, "RATE_LIMITED"],
      ["POST", "/v1/invites/redeem", 10, "RATE_LIMITED"],
      ["POST", "/webhooks/chatgpt/id", 600, "RATE_LIMITED"],
      ["POST", "/webhooks/grok/id", 600, "RATE_LIMITED"],
      ["POST", "/webhooks/id", 600, "RATE_LIMITED"],
      ["POST", "/v1/waitlist", 10, "rate_limited"],
      ["POST", "/v1/waitlist/confirm", 30, "rate_limited"],
    ] as const) {
      const response = await app.request(path, {
        method,
        headers: {
          origin: NECH_WEBSITE_URL,
          authorization: "Bearer a.b.c",
          "fly-client-ip": "203.0.113.10",
        },
      });
      expect([
        path,
        response.status,
        response.headers.get("retry-after"),
        seen.at(-1)?.max,
      ]).toEqual([path, 429, "7", max]);
      expect(seen.at(-1)?.key).toContain(
        [
          "/v1/me/workspaces",
          "/v1/invites/preview",
          "/v1/invites/redeem",
        ].includes(path)
          ? user.value
          : "203.0.113.10",
      );
      const body = await response.text();
      if (shape) expect(body).toContain(shape);
      else expect(body).toBe("");
    }
  } finally {
    await runtime.dispose();
    await db.close();
  }
});

test("invite preview and redeem limits key on the authenticated user so shared web egress IPs do not starve other users", async () => {
  const db = createRlsDb({ connectionString: "postgres://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const users = Array.from({ length: 11 }, () => {
    const parsed = parseUserId(crypto.randomUUID());
    if (!parsed.ok) throw new Error("invalid user");
    return parsed.value;
  });
  const sharedLimiter = createLocalRateLimiter({ maxEntries: 64 });
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async (token) => {
        const index = Number(token.split(".")[1]);
        const userId = users[index];
        return userId
          ? { ok: true, value: { userId } }
          : {
              ok: false,
              error: { _tag: "Unauthenticated", reason: "bad token" },
            };
      },
    },
    sharedLimiter,
    trustProxy: true,
    now: () => new Date(1000),
  });
  try {
    for (let i = 0; i < users.length; i++) {
      const response = await app.request("/v1/invites/redeem", {
        method: "POST",
        headers: {
          authorization: `Bearer u.${i}.sig`,
          "fly-client-ip": "203.0.113.50",
        },
        body: "{bad",
      });
      expect(response.status).toBe(400);
    }
    for (let i = 0; i < 9; i++) {
      const response = await app.request("/v1/invites/redeem", {
        method: "POST",
        headers: {
          authorization: "Bearer u.0.sig",
          "fly-client-ip": "203.0.113.50",
        },
        body: "{bad",
      });
      expect(response.status).toBe(400);
    }
    const limited = await app.request("/v1/invites/redeem", {
      method: "POST",
      headers: {
        authorization: "Bearer u.0.sig",
        "fly-client-ip": "203.0.113.50",
      },
      body: "{bad",
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  } finally {
    await runtime.dispose();
    await db.close();
  }
});

test("provider webhook rate limit caps one IP across random and space-padded connection IDs", async () => {
  const db = createRlsDb({ connectionString: "postgres://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const sharedLimiter = createLocalRateLimiter({ maxEntries: 64 });
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => ({
        ok: false,
        error: { _tag: "Unauthenticated", reason: "unused" },
      }),
    },
    sharedLimiter,
    trustProxy: true,
    now: () => new Date(1000),
  });
  try {
    for (let i = 0; i < 600; i++) {
      const response = await app.request(`/webhooks/${crypto.randomUUID()}`, {
        method: "POST",
        headers: { "fly-client-ip": "203.0.113.60" },
        body: "{}",
      });
      expect(response.status).toBe(404);
    }
    const limited = await app.request(
      `/webhooks/%20${crypto.randomUUID()}%20`,
      {
        method: "POST",
        headers: { "fly-client-ip": "203.0.113.60" },
        body: "{}",
      },
    );
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  } finally {
    await runtime.dispose();
    await db.close();
  }
});

test("IPv6 addresses in the same /64 prefix share one rate-limit budget", async () => {
  const db = createRlsDb({ connectionString: "postgres://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const sharedLimiter = createLocalRateLimiter({ maxEntries: 64 });
  const app = createApiApp({
    runtime,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: {
      verify: async () => ({
        ok: false,
        error: { _tag: "Unauthenticated", reason: "unused" },
      }),
    },
    sharedLimiter,
    trustProxy: true,
    now: () => new Date(1000),
  });
  try {
    for (let i = 1; i <= 20; i++) {
      const response = await app.request("/oauth/register", {
        method: "POST",
        headers: { "fly-client-ip": `2001:db8:abcd:0001::${i.toString(16)}` },
        body: "{}",
      });
      expect(response.status).toBe(400);
    }
    const limited = await app.request("/oauth/register", {
      method: "POST",
      headers: { "fly-client-ip": "2001:db8:abcd:1:ffff::99" },
      body: "{}",
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toBeTruthy();
  } finally {
    await runtime.dispose();
    await db.close();
  }
});

test("two machines sharing Redis admit at most 120 concurrent adapter webhook body reads", async () => {
  const db = createRlsDb({ connectionString: "postgres://localhost/test" });
  const runtime = createProcessRuntime(createRlsProcessLayer(db));
  const counts = new Map<string, number>();
  const redis = {
    eval: async (script: string, keys: string[]) => {
      const key = keys[0] ?? "";
      if (script.includes("DECR")) {
        const next = Math.max(0, (counts.get(key) ?? 0) - 1);
        counts.set(key, next);
        return next;
      }
      const next = (counts.get(key) ?? 0) + 1;
      counts.set(key, next);
      return [next, 60000];
    },
    get: async (key: string) => counts.get(key) ?? null,
  };
  const makeApp = () =>
    createApiApp({
      runtime,
      lookupStore: createPgCredentialLookupStore(db),
      jwtVerifier: {
        verify: async () => ({
          ok: false,
          error: { _tag: "Unauthenticated", reason: "unused" },
        }),
      },
      sharedLimiter: createUpstashRateLimiter(redis, { timeoutMs: 250 }),
      trustProxy: true,
      now: () => new Date(1000),
    });
  const appA = makeApp();
  const appB = makeApp();
  const adapterId = crypto.randomUUID();
  const gate = Promise.withResolvers<void>();
  let bodyReadsStarted = 0;
  const makeRequest = (app: typeof appA) =>
    app.request(`/adapters/telegram/${adapterId}`, {
      method: "POST",
      headers: { "fly-client-ip": "203.0.113.10" },
      body: new ReadableStream<Uint8Array>(
        {
          async pull(controller) {
            bodyReadsStarted++;
            await gate.promise;
            controller.enqueue(new TextEncoder().encode("{}"));
            controller.close();
          },
        },
        { highWaterMark: 0 },
      ),
    });
  try {
    const pending = [
      ...Array.from({ length: 150 }, () => makeRequest(appA)),
      ...Array.from({ length: 150 }, () => makeRequest(appB)),
    ];
    await Bun.sleep(40);
    expect(bodyReadsStarted).toBe(120);
    gate.resolve();
    const responses = await Promise.all(pending);
    expect(responses.filter((r) => r.status === 404)).toHaveLength(120);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(180);
  } finally {
    gate.resolve();
    await runtime.dispose();
    await db.close();
  }
});
