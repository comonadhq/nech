import { afterEach, beforeEach, expect, test } from "bun:test";
import { NextRequest } from "next/server";
import { POST } from "../src/app/api/guest/session/leave/route";
import { GET } from "../src/app/api/guest/session/route";
import {
  encodeGuestSessionCookie,
  getGuestSessionCookieName,
} from "../src/lib/guest-session-cookie";
import {
  GUEST_CONTACT_HEADER,
  type GuestSessionPayload,
} from "../src/lib/guest-session-model";

const ORIGIN = "https://app.nech.test";
const API = "https://api.nech.test";
const CONTACT = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const TOKEN = `nech_ext_${"a".repeat(43)}`;
const HOUR_MS = 3_600_000;
const SETTINGS = {
  NECH_WEB_ORIGIN: ORIGIN,
  NECH_API_URL: API,
  NECH_GUEST_SESSION_COOKIE_SECRET: "guest-session-secret-of-the-test-32-bytes",
  NECH_INTERNAL_CLIENT_IP_SECRET: "client-address-secret-of-the-test-32",
} as const;

const realFetch = globalThis.fetch;
const realSettings = new Map<string, string | undefined>();
let calls: { readonly url: string; readonly init: RequestInit | undefined }[];
let answer: () => Response | Promise<Response>;

beforeEach(() => {
  calls = [];
  answer = () => Response.json({ status: "left" });
  for (const [name, value] of Object.entries(SETTINGS)) {
    realSettings.set(name, process.env[name]);
    process.env[name] = value;
  }
  const serve = async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return await answer();
  };
  globalThis.fetch = Object.assign(serve, { preconnect: realFetch.preconnect });
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const [name, value] of realSettings)
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
});

const sessionOf = (
  over: Partial<GuestSessionPayload>,
): GuestSessionPayload => ({
  version: 1,
  token: TOKEN,
  workspaceId: "33333333-3333-4333-8333-333333333333",
  contactId: CONTACT,
  participantId: "44444444-4444-4444-8444-444444444444",
  conversationId: "55555555-5555-4555-8555-555555555555",
  accessMode: "web_view",
  historyMode: "authorised",
  pinnedThreadRootId: null,
  scopes: ["messages:read", "messages:send"],
  hardExpiresAt: new Date(Date.now() + HOUR_MS).toISOString(),
  issuedAtMs: Date.now(),
  handle: "dana",
  displayName: "Dana",
  workspaceName: "Acme",
  conversationName: "offers",
  ...over,
});

async function leave({
  session = sessionOf({}),
  origin = ORIGIN,
  tab = CONTACT,
}: {
  readonly session?: GuestSessionPayload | null;
  readonly origin?: string;
  readonly tab?: string | null;
} = {}) {
  const headers = new Headers({ origin });
  if (session !== null) {
    const cookie = encodeGuestSessionCookie(session);
    if (!cookie.ok) throw new Error(cookie.reason);
    headers.set("cookie", `${getGuestSessionCookieName()}=${cookie.value}`);
  }
  if (tab !== null) headers.set(GUEST_CONTACT_HEADER, tab);
  const response = await POST(
    new NextRequest(`${ORIGIN}/api/guest/session/leave`, {
      method: "POST",
      headers,
    }),
  );
  return {
    status: response.status,
    body: await response.json(),
    isForgotten:
      response.headers.get("set-cookie")?.includes("Max-Age=0") === true,
  };
}
const DONE = { status: 200, body: { ok: true }, isForgotten: true };
const errorOf = (code: string) => ({ error: { code, message: code } });

test("[control:guest-leave-route] the app server ends the access with the key of the guest, and then the browser forgets the chat", async () => {
  expect(await leave()).toEqual(DONE);
  const [call] = calls;
  expect(call?.url).toBe(`${API}/v1/contact/leave`);
  expect(call?.init?.method).toBe("POST");
  expect(new Headers(call?.init?.headers).get("authorization")).toBe(
    `Bearer ${TOKEN}`,
  );
});

test("[control:guest-leave-ended] an earlier end still needs the bound session to check the cause", async () => {
  for (const response of [
    Response.json({ status: "ended" }),
    Response.json(errorOf("UNAUTHENTICATED"), { status: 401 }),
  ]) {
    answer = () => response;
    expect(await leave()).toMatchObject({
      status: 401,
      body: { error: { code: "CONTACT_REVOKED" } },
      isForgotten: false,
    });
  }
});

test("[control:guest-leave-keeps] the browser keeps the chat when nobody confirmed the end", async () => {
  for (const [status, code] of [
    [403, "CONTACT_BLOCKED"],
    [404, "NOT_FOUND"],
    [429, "RATE_LIMITED"],
    [503, "STORAGE_UNAVAILABLE"],
  ] as const) {
    answer = () => Response.json(errorOf(code), { status });
    expect(await leave()).toEqual({
      status,
      body: errorOf(code),
      isForgotten: false,
    });
  }
  answer = () => Promise.reject(new Error("no answer"));
  expect(await leave()).toMatchObject({ status: 503, isForgotten: false });
  answer = () => Response.json({ status: "something" });
  expect(await leave()).toMatchObject({ status: 502, isForgotten: false });
});

test("[control:guest-leave-own-tab] a call from a different site, with no tab or for a newer chat ends nothing", async () => {
  expect((await leave({ origin: "https://other.test" })).status).toBe(403);
  expect((await leave({ tab: null })).status).toBe(400);
  expect((await leave({ tab: OTHER })).status).toBe(409);
  expect((await leave({ session: null })).status).toBe(401);
  expect(calls).toEqual([]);
});

test("[control:guest-api-clock] a 401 at the session deadline means expired even if the app clock is behind", async () => {
  const session = sessionOf({});
  const cookie = encodeGuestSessionCookie(session);
  if (!cookie.ok) throw new Error(cookie.reason);
  answer = () =>
    Response.json(errorOf("UNAUTHENTICATED"), {
      status: 401,
      headers: { "x-nech-server-time": session.hardExpiresAt },
    });
  const response = await GET(
    new NextRequest(ORIGIN + "/api/guest/session", {
      headers: { cookie: getGuestSessionCookieName() + "=" + cookie.value },
    }),
  );
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({
    error: { code: "GUEST_SESSION_EXPIRED" },
  });
  expect(response.headers.get(GUEST_CONTACT_HEADER)).toBe(CONTACT);
});
