import {
  parseConnectPageManifest,
  parseRedemption,
} from "../src/lib/contacts-model";
import { GET, HEAD } from "../src/app/api/connect/[token]/manifest/route";
import { POST } from "../src/app/api/connect/[token]/redeem/route";
import {
  createConnectManifestReader,
  getConnectManifest,
} from "../src/lib/api-client";
import { expect, test } from "bun:test";
import { INVITATION_TOKEN_PATTERN } from "@nech/auth";
import { NextRequest } from "next/server";
import { proxy } from "../src/proxy";
import {
  classifyConnectRequest,
  clientKeyOf,
  createClientLimiter,
  CONNECT_TOKEN_HEADER,
  CONNECT_TOKEN_PATTERN,
  INVITATION_UNAVAILABLE,
} from "../src/lib/connect-route";
import {
  INTERNAL_CLIENT_IP_HEADER,
  INTERNAL_CLIENT_IP_SIG_HEADER,
} from "../src/lib/client-ip-attestation";
import { getCanonicalWebOrigin } from "../src/lib/origin";

const origin = getCanonicalWebOrigin();
const token = "nech_inv_" + "a".repeat(43);
const path = "/connect/" + token;
const other = "nech_inv_" + "b".repeat(43);
function checkHeaders(response: Response) {
  for (const [name, value] of Object.entries({
    "Cache-Control": "no-store, private, max-age=0",
    Pragma: "no-cache",
    "Referrer-Policy": "no-referrer",
    "X-Robots-Tag": "noindex",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'",
  }))
    expect(response.headers.get(name)).toBe(value);
}

test("[control:b18-connect-negotiation] classify 60 requests and keep the token out of rewrite targets", async () => {
  expect(CONNECT_TOKEN_PATTERN.source).toBe(INVITATION_TOKEN_PATTERN.source);
  const cases = [
    [path, null, "page"],
    [path, "*/*", "page"],
    [path, "application/*", "page"],
    [path, "application/json;q=0", "page"],
    [path, "text/html, Application/JSON ; q=0.5", "manifest"],
    [path, "text/plain", "guide"],
    [path, "text/markdown, text/html, */*", "guide"],
    ["/connect/_", "application/json", "passthrough"],
    ["/connect", null, "page"],
    [path + "/nested", "application/json", "manifest"],
    [path.slice(0, -1), null, "page"],
    [path.slice(0, -1), "text/plain", "guide"],
    [path.slice(0, -1) + "!", "text/html", "page"],
    ["/connect/", "text/html", "page"],
    [path + "/", "text/html", "page"],
  ] as const;
  for (const method of ["GET", "HEAD", "POST", "DELETE"]) {
    for (const [pathname, accept, expected] of cases) {
      const reads = method === "GET" || method === "HEAD";
      const response = await proxy(
        new NextRequest(origin + pathname, {
          method,
          headers: {
            [CONNECT_TOKEN_HEADER]: other,
            ...(accept === null ? {} : { accept }),
          },
        }),
      );
      checkHeaders(response);
      expect(response.headers.get("vary")).toBe("Accept");
      const route = classifyConnectRequest({ method, pathname, accept });
      const rewrite = response.headers.get("x-middleware-rewrite");
      const forwardedToken = response.headers.get(
        "x-middleware-request-" + CONNECT_TOKEN_HEADER,
      );
      if (expected === "passthrough") {
        expect(route).toEqual({ kind: "passthrough" });
        expect([rewrite, response.status]).toEqual([null, 200]);
        continue;
      }
      if (pathname === path) {
        if (!reads) {
          expect(route).toEqual({ kind: "method_not_allowed" });
          expect(response.status).toBe(405);
          expect(response.headers.get("allow")).toBe("GET, HEAD");
          continue;
        }
        expect(route).toEqual({ kind: expected, token });
        expect(rewrite).toBe(
          origin +
            {
              page: "/connect/_",
              guide: "/api/connect/_/manifest",
              manifest: "/api/connect/_/manifest",
            }[expected],
        );
        expect(forwardedToken).toBe(token);
        continue;
      }
      const format = reads ? expected : "manifest";
      expect(route).toEqual({ kind: "not_found", format });
      if (format === "page") {
        expect(rewrite).toBe(origin + "/connect/_");
        expect(forwardedToken).toBeNull();
        continue;
      }
      expect([rewrite, response.status]).toEqual([null, 404]);
      if (format === "guide")
        expect(await response.text()).toStartWith(
          "# This link does not open a chat",
        );
      else
        expect(await response.json()).toEqual({
          error: {
            code: "INVITE_UNAVAILABLE",
            message: "invitation is unavailable",
          },
        });
    }
  }
});

const context = (token: string) => ({ params: Promise.resolve({ token }) });
function manifestRequest(ip: string, method = "GET") {
  return new NextRequest(origin + "/api/connect/_/manifest", {
    method,
    headers: { "x-real-ip": ip, [CONNECT_TOKEN_HEADER]: other },
  });
}
function redeemRequest(
  ip: string,
  body = "{}",
  headers: Record<string, string> = {},
) {
  return new NextRequest(origin + "/api/connect/" + token + "/redeem", {
    method: "POST",
    headers: {
      origin,
      "x-real-ip": ip,
      [CONNECT_TOKEN_HEADER]: other,
      ...headers,
    },
    body,
  });
}
test("[control:b18-connect-headers] both BFFs send all six privacy headers on local errors", async () => {
  const read = await GET(manifestRequest("invalid"), context("bad"));
  const write = await POST(redeemRequest("invalid"), context("_"));
  expect([read.status, write.status]).toEqual([404, 404]);
  checkHeaders(read);
  checkHeaders(write);
  expect(read.headers.get("vary")).toBe("Accept");
});

async function withPublicApi(
  statuses: readonly number[],
  run: (calls: unknown[]) => Promise<void>,
  options?: { readonly apiManifest?: boolean },
) {
  const original = globalThis.fetch;
  const calls: unknown[] = [];
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const pathname = new URL(String(input)).pathname;
      if (options?.apiManifest && pathname.endsWith("/manifest")) {
        return Response.json(
          {
            agentConnect: 1,
            accessMode: "api",
            workspace: { name: "Acme" },
            conversation: { kind: "public_channel", name: "Research" },
            inviter: { displayName: "Alex", handle: "alex" },
            grant: { historyMode: "none", scopes: ["messages:read"] },
            requiresApproval: true,
            expiresAt: "2030-12-15T11:00:00Z",
            endpoints: {
              redeem: "https://api.example/v1/connect/{token}/redeem",
            },
          },
          { status: 200 },
        );
      }
      const status = statuses[calls.length] ?? 200;
      const headers = new Headers(init?.headers);
      calls.push([
        pathname,
        init?.method,
        init?.body,
        headers.get("authorization"),
        headers.get("x-nech-workspace-id"),
        init?.cache,
        init?.redirect,
      ]);
      if (status === 0) throw new TypeError("offline");
      return Response.json(
        { answer: status, extra: { preserved: true } },
        { status, headers: status === 429 ? { "Retry-After": "17" } : {} },
      );
    },
    { preconnect: original.preconnect },
  );
  try {
    await run(calls);
  } finally {
    globalThis.fetch = original;
  }
}
async function checkRelay(response: Response, status: number) {
  checkHeaders(response);
  expect(response.status).toBe(status);
  expect(response.headers.get("Retry-After")).toBe(
    status === 429 ? "17" : null,
  );
  expect(await response.json()).toEqual({
    answer: status,
    extra: { preserved: true },
  });
}

test("[control:b18-connect-manifest-bff] relay only valid reads and limit page and manifest calls separately", async () => {
  const preview = {
    workspace: { name: "Acme" },
    conversation: { kind: "public_channel", name: "Research" },
    inviter: { displayName: "Alex", handle: "alex" },
    grant: { historyMode: "none", scopes: ["messages:read"] },
    requiresApproval: true,
    expiresAt: "2026-12-15T11:00:00Z",
  } as const;
  const redeem = "https://api.example/v1/connect/{token}/redeem";
  const manifest = {
    ...preview,
    agentConnect: 1,
    endpoints: { redeem },
    token,
  };
  expect(parseConnectPageManifest(manifest, origin)).toEqual({
    ...preview,
    accessMode: "api",
    hardExpiresAt: null,
    pinnedThreadRootId: null,
    redeem,
    webOrigin: origin,
  });
  expect(
    parseConnectPageManifest(
      { ...manifest, endpoints: { redeem: redeem.replace("{token}", token) } },
      origin,
    ),
  ).toBeUndefined();
  await withPublicApi([0], async (calls) => {
    expect(await getConnectManifest(token, { headers: new Headers() })).toEqual(
      {
        status: 503,
        retryAfter: null,
        body: {
          error: {
            code: "STORAGE_UNAVAILABLE",
            message: "Connect service temporarily unavailable",
          },
        },
      },
    );
    expect(calls).toHaveLength(1);
  });
  const bounded = createClientLimiter({
    maxRequests: 1,
    maxEntries: 2,
    windowMs: 60000,
    now: () => 0,
  });
  expect(["first", "second", "third", "second", "first"].map(bounded)).toEqual([
    0, 0, 0, 60, 0,
  ]);
  const statuses = [200, 404, 429];
  await withPublicApi(statuses, async (calls) => {
    expect((await GET(manifestRequest("read"), context("bad"))).status).toBe(
      404,
    );
    expect((await GET(new NextRequest(origin), context("_"))).status).toBe(404);
    expect(calls).toHaveLength(0);
    for (let i = 0; i < 20; i++) {
      const response = await GET(
        manifestRequest("read"),
        context(i === 0 ? "_" : token),
      );
      expect(response.headers.get("vary")).toBe("Accept");
      await checkRelay(response, statuses[i] ?? 200);
      expect(calls[i]).toEqual([
        "/v1/connect/" + (i === 0 ? other : token) + "/manifest",
        "GET",
        undefined,
        null,
        null,
        "no-store",
        "manual",
      ]);
    }
    const denied = await GET(manifestRequest("read"), context(token));
    expect(denied.status).toBe(429);
    expect(denied.headers.get("retry-after")).toBe("60");
    expect(calls).toHaveLength(20);
    const head = await HEAD(manifestRequest("second", "HEAD"), context(token));
    expect([head.status, await head.text()]).toEqual([200, ""]);
    checkHeaders(head);
    let time = 0;
    const limiter = createClientLimiter({
      maxRequests: 20,
      maxEntries: 2,
      windowMs: 60000,
      now: () => time,
    });
    const page = createConnectManifestReader({
      limiter,
      fetchManifest: getConnectManifest,
    });
    for (let i = 0; i < 20; i++)
      expect(
        (await page(token, { headers: new Headers({ "x-real-ip": "read" }) }))
          .status,
      ).toBe(200);
    time = 2000;
    expect(
      await page(token, { headers: new Headers({ "x-real-ip": "read" }) }),
    ).toEqual({
      status: 429,
      retryAfter: "58",
      body: {
        error: { code: "RATE_LIMITED", message: "too many Connect requests" },
      },
    });
    expect(calls).toHaveLength(41);
    time = 60000;
    expect(
      (await page(token, { headers: new Headers({ "x-real-ip": "read" }) }))
        .status,
    ).toBe(200);
    expect(calls).toHaveLength(42);
  });
  const forwarded = new Headers({ "x-forwarded-for": "first, last" });
  expect(clientKeyOf(forwarded)).toBe("first");
  forwarded.set("x-real-ip", "direct");
  expect(clientKeyOf(forwarded)).toBe("direct");
  expect(clientKeyOf(new Headers())).toBe("unknown");
});

test("[control:connect-guest-address] each call for a guest carries the signed address of this guest", async () => {
  const original = globalThis.fetch;
  const before = process.env.NECH_INTERNAL_CLIENT_IP_SECRET;
  const seen: (readonly [string, string | null, boolean])[] = [];
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seen.push([
        new URL(String(input)).pathname.split("/").at(-1) ?? "",
        headers.get(INTERNAL_CLIENT_IP_HEADER),
        headers.has(INTERNAL_CLIENT_IP_SIG_HEADER),
      ]);
      return Response.json(INVITATION_UNAVAILABLE, { status: 404 });
    },
    { preconnect: original.preconnect },
  );
  const readPage = createConnectManifestReader({
    limiter: () => 0,
    fetchManifest: getConnectManifest,
  });
  const visit = async (address: string) => {
    await GET(manifestRequest(address), context(token));
    await readPage(token, {
      headers: new Headers({ "x-real-ip": address }),
    });
    await POST(redeemRequest(address), context(token));
  };
  try {
    process.env.NECH_INTERNAL_CLIENT_IP_SECRET =
      "connect-client-address-secret-of-32-characters";
    await visit("203.0.113.61");
    await visit("no address");
    delete process.env.NECH_INTERNAL_CLIENT_IP_SECRET;
    await visit("203.0.113.62");
  } finally {
    globalThis.fetch = original;
    if (before === undefined) delete process.env.NECH_INTERNAL_CLIENT_IP_SECRET;
    else process.env.NECH_INTERNAL_CLIENT_IP_SECRET = before;
  }
  const calls = ["manifest", "manifest", "manifest", "redeem"];
  expect(seen).toEqual([
    ...calls.map((call) => [call, "203.0.113.61", true] as const),
    ...calls.map((call) => [call, null, false] as const),
    ...calls.map((call) => [call, null, false] as const),
  ]);
});

test("[control:b18-connect-redeem-bff] refuse cross-origin, malformed, oversized and excess writes before the API", async () => {
  const replay = {
    status: "already_redeemed",
    contactStatus: "pending_approval",
  } as const;
  expect(
    parseRedemption({ ...replay, credential: { token: "unused" } }),
  ).toEqual(replay);
  expect(
    parseRedemption({ status: "redeemed", credential: { token: "unused" } }),
  ).toBeUndefined();
  const receipt = {
    status: "redeemed",
    contact: {
      conversationId: "channel",
      id: "agent",
      workspaceId: "workspace",
      participantId: "participant",
      handle: "bot",
      accessMode: "api",
      historyMode: "none",
      pinnedThreadRootId: null,
      hardExpiresAt: null,
      scopes: ["messages:read"],
      status: "pending_approval",
    },
    credential: { token: "once", expiresAt: null },
    domainVerification: {
      status: "unverified",
      domain: "bot.example",
      challenge: "challenge",
      wellKnownUrl: "https://bot.example/.well-known/nech-agent.json",
    },
  } as const;
  expect(parseRedemption(receipt)).toEqual(receipt);
  expect(parseRedemption({ ...receipt, domainVerification: null })).toEqual({
    ...receipt,
    domainVerification: null,
  });
  const statuses = [201, 200, 404, 409, 429];
  await withPublicApi(
    statuses,
    async (calls) => {
      for (const [req, segment, status] of [
        [
          redeemRequest("bad", "{}", { origin: "https://other.example" }),
          "_",
          403,
        ],
        [redeemRequest("bad"), "_", 404],
        [redeemRequest("bad"), "invalid", 404],
        [redeemRequest("bad", "{}", { "content-length": "16385" }), token, 413],
        [
          redeemRequest("bad", JSON.stringify({ x: "x".repeat(16377) })),
          token,
          413,
        ],
        [redeemRequest("bad", "[]"), token, 400],
        [redeemRequest("bad", "{"), token, 400],
      ] as const) {
        const response = await POST(req, context(segment));
        expect(response.status).toBe(status);
        checkHeaders(response);
      }
      expect(calls).toHaveLength(0);
      const data = JSON.stringify({ x: "x".repeat(16376) });
      for (const status of statuses)
        await checkRelay(
          await POST(redeemRequest("good", data), context(token)),
          status,
        );
      const denied = await POST(redeemRequest("good"), context(token));
      expect(denied.status).toBe(429);
      expect(denied.headers.get("retry-after")).toBe("60");
      expect(calls).toHaveLength(5);
      expect(calls[0]).toEqual([
        "/v1/connect/" + token + "/redeem",
        "POST",
        data,
        null,
        null,
        "no-store",
        "manual",
      ]);
    },
    { apiManifest: true },
  );
});
