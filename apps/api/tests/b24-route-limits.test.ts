import { test, expect } from "bun:test";
import { parseUserId } from "@nech/auth";
import { createRlsDb, createPgCredentialLookupStore } from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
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
  });
  try {
    for (const [method, path, max, shape] of [
      ["POST", "/v1/me/workspaces", 20, "RATE_LIMITED"],
      ["POST", "/oauth/register", 20, "invalid_client_metadata"],
      ["GET", "/connect/test", 60, "RATE_LIMITED"],
      ["GET", "/v1/connect/test/manifest", 60, "RATE_LIMITED"],
      ["POST", "/v1/connect/test/redeem", 10, "RATE_LIMITED"],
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
    ] as const) {
      const response = await app.request(path, {
        method,
        headers: {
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
        path === "/v1/me/workspaces" ? user.value : "203.0.113.10",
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
