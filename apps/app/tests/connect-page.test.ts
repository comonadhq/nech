import { describe, expect, spyOn, test } from "bun:test";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { GET } from "../src/app/api/connect/[token]/manifest/route";
import { redeemConnectInvitation } from "../src/components/connect/connect-api";
import { LostLink } from "../src/components/connect/lost-link";
import { ConnectRedeemClient } from "../src/components/connect-redeem-client";
import { CONNECT_TOKEN_HEADER } from "../src/lib/connect-route";
import type { ConnectPageManifest } from "../src/lib/contacts-model";
import { findGuestChatHere } from "../src/lib/find-guest-chat-here";
import {
  encodeGuestSessionCookie,
  getGuestSessionCookieName,
} from "../src/lib/guest-session-cookie";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { renderPage } from "./render-page";

const token = "nech_inv_" + "a".repeat(43);
const LIVE: ConnectPageManifest = {
  accessMode: "web_view",
  webOrigin: "https://app.nech.ai",
  redeem: "https://api.nech.ai/v1/connect/{token}/redeem",
  workspace: { name: "Acme" },
  conversation: { name: "general", kind: "public_channel" },
  inviter: { displayName: "Alice Owner", handle: "alice" },
  grant: {
    scopes: ["messages:read", "messages:send"],
    historyMode: "thread_only",
  },
  requiresApproval: true,
  expiresAt: "2026-12-31T14:00:00.000Z",
  hardExpiresAt: "2026-12-31T14:00:00.000Z",
};
const API_MANIFEST = {
  agentConnect: 1,
  ...LIVE,
  endpoints: { redeem: LIVE.redeem },
};

function tabNames(html: string): readonly string[] {
  return [...html.matchAll(/<button[^>]*role="tab"[^>]*>(.*?)<\/button>/g)].map(
    ([, label]) => (label ?? "").replace(/<[^>]+>/g, ""),
  );
}

async function readGuide(
  answer: () => Response,
  method: "GET" | "HEAD" = "GET",
) {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async () => answer(), {
      preconnect: globalThis.fetch.preconnect,
    }),
  );
  try {
    const response = await GET(
      new NextRequest(getCanonicalWebOrigin() + "/api/connect/_/manifest", {
        method,
        headers: {
          accept: "text/plain",
          "x-real-ip": crypto.randomUUID(),
          [CONNECT_TOKEN_HEADER]: token,
        },
      }),
      { params: Promise.resolve({ token: "_" }) },
    );
    return {
      response,
      text: await response.text(),
      reads: fetchSpy.mock.calls.length,
    };
  } finally {
    fetchSpy.mockRestore();
  }
}

describe("[control:b13-client-choice] the guest page offers the clients that the link can serve", () => {
  test.each([
    ["a new link", LIVE, ["Browser", "Harness", "App", "Other"]],
    [
      "an old link without a browser session",
      { ...LIVE, accessMode: "api" },
      ["Harness", "Other"],
    ],
  ] as const)("%s", (_name, manifest, names) => {
    const html = renderPage(
      createElement(ConnectRedeemClient, { manifest, chatHere: null }),
    );
    expect(tabNames(html)).toEqual([...names]);
  });
});

test.each([
  [
    true,
    "thread_only",
    "Alice Owner or another manager lets you in by hand",
    "one thread, with its earlier messages",
  ],
  [
    false,
    "authorised",
    "you are in at once",
    "the full channel, with its earlier messages",
  ],
] as const)(
  "the facts say how the guest gets in and what the guest sees (approval %s, %s)",
  (requiresApproval, historyMode, entry, view) => {
    const html = renderPage(
      createElement(ConnectRedeemClient, {
        manifest: {
          ...LIVE,
          requiresApproval,
          grant: { ...LIVE.grant, historyMode },
        },
        chatHere: null,
      }),
    );
    const facts = new Map(
      [...html.matchAll(/<dt[^>]*>(.*?)<\/dt><dd[^>]*>(.*?)<\/dd>/g)].map(
        ([, name, value]) => [name, value],
      ),
    );
    expect([facts.get("Entry"), facts.get("You see")]).toEqual([entry, view]);
  },
);

test("the server page of an old link has no value that changes in the browser", () => {
  const render = () =>
    renderPage(
      createElement(ConnectRedeemClient, {
        manifest: { ...LIVE, accessMode: "api" },
        chatHere: null,
      }),
    ).replaceAll(/_R_\w+|«\w+»|base-ui-[^"]+/g, "id");
  expect(render()).toBe(render());
});

test("the page tells an AI how to get the steps and holds no token before the browser fills it in", () => {
  const html = renderPage(
    createElement(ConnectRedeemClient, { manifest: LIVE, chatHere: null }),
  );
  expect(html).toContain("request this same address with the header");
  expect(html).not.toContain("nech_inv_");
});

test("a guest who joins while the service is busy reads when to try again", async () => {
  const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      async () =>
        Response.json(
          { error: { code: "RATE_LIMITED", message: "too many requests" } },
          { status: 429, headers: { "Retry-After": "42" } },
        ),
      { preconnect: globalThis.fetch.preconnect },
    ),
  );
  try {
    expect(
      await redeemConnectInvitation(
        token,
        {
          idempotencyKey: "0f0e0d0c-0b0a-4908-8706-050403020100",
          displayName: "Maya",
          externalIdentifier: "guest-1",
        },
        true,
      ),
    ).toEqual({
      ok: false,
      error: "Too many people use this service now. Try again in 42 seconds.",
    });
  } finally {
    fetchSpy.mockRestore();
  }
});

describe("[control:b13-app-guide] the guide of the app link", () => {
  test("a live link answers in text with its own token after one read", async () => {
    const { response, text, reads } = await readGuide(() =>
      Response.json(API_MANIFEST),
    );
    expect([response.status, response.headers.get("content-type")]).toEqual([
      200,
      "text/plain; charset=utf-8",
    ]);
    expect(response.headers.get("cache-control")).toBe(
      "no-store, private, max-age=0",
    );
    expect(text).toContain(
      `curl -sS -X POST 'https://api.nech.ai/v1/connect/${token}/redeem'`,
    );
    expect(reads).toBe(1);
  });

  test("HEAD has the same status and no body", async () => {
    const { response, text } = await readGuide(
      () => Response.json(API_MANIFEST),
      "HEAD",
    );
    expect([response.status, text]).toEqual([200, ""]);
  });

  test("a link that does not open answers in text without a cause", async () => {
    const { response, text } = await readGuide(() =>
      Response.json(
        { error: { code: "INVITE_UNAVAILABLE", message: "gone" } },
        { status: 404 },
      ),
    );
    expect(response.status).toBe(404);
    expect(text).toStartWith("# This link does not open a chat");
  });

  test("a busy service keeps its status and the time to wait", async () => {
    const { response } = await readGuide(() =>
      Response.json(
        { error: { code: "RATE_LIMITED", message: "slow down" } },
        { status: 429, headers: { "Retry-After": "7" } },
      ),
    );
    expect([response.status, response.headers.get("retry-after")]).toEqual([
      429,
      "7",
    ]);
  });
});

test("[control:b13-lost-page] the page for a link that does not open names each possible cause and shows the brand", () => {
  const html = renderPage(createElement(LostLink, { chatHere: null }));
  expect(html).toContain("This link does not open a chat");
  expect(html).toContain("The link can be cut short, used, ended or stopped.");
  expect(html).toContain('src="/icon.svg"');
  expect(html).not.toContain("<a ");
});

const HERE = { conversationName: "office", workspaceName: "Northwind Studio" };
const textOf = (html: string): string =>
  html
    .replaceAll(/<style.*?<\/style>/gs, "")
    .replaceAll(/<[^>]+>/g, " ")
    .replaceAll(/\s+/g, " ");

test("[control:guest-chat-here-lost] a dead link leads to the chat of this browser and names no cause", () => {
  const html = renderPage(createElement(LostLink, { chatHere: HERE }));
  expect(textOf(html)).toContain(
    "Your chat is in this browser You joined #office of Northwind Studio here. Open the chat",
  );
  expect(html).toContain('href="/guest"');
  expect(html).not.toContain("used, ended or stopped");
});

test("[control:guest-chat-here-second] a second link says what this browser loses, and only when a join in the browser is possible", () => {
  const show = (
    over: Partial<ConnectPageManifest>,
    chatHere: typeof HERE | null,
  ) =>
    textOf(
      renderPage(
        createElement(ConnectRedeemClient, {
          manifest: { ...LIVE, ...over },
          chatHere,
        }),
      ),
    );
  const words = "This browser has a guest chat already";
  expect(show({}, HERE)).toContain(
    `${words} It is #office of Northwind Studio.`,
  );
  expect(show({}, null)).not.toContain(words);
  expect(show({ accessMode: "api" }, HERE)).not.toContain(words);
});

test("[control:guest-chat-here-cookie] only a cookie of this server that is not over names a chat", () => {
  const seal = (hardExpiresAt: string, nowMs: number): string => {
    const sealed = encodeGuestSessionCookie(
      {
        version: 1,
        accessMode: "web_view",
        contactId: "60000000-0000-4000-8000-000000000001",
        participantId: "60000000-0000-4000-8000-000000000002",
        workspaceId: "60000000-0000-4000-8000-000000000003",
        conversationId: "60000000-0000-4000-8000-000000000004",
        token: `nech_ext_${"a".repeat(43)}`,
        handle: "dana",
        displayName: "Dana Reed",
        ...HERE,
        historyMode: "authorised",
        pinnedThreadRootId: null,
        scopes: ["messages:read"],
        hardExpiresAt,
        issuedAtMs: nowMs,
      },
      nowMs,
    );
    if (!sealed.ok) throw new Error(sealed.reason);
    return sealed.value;
  };
  const read = (value: string | undefined) =>
    findGuestChatHere({
      get: (name) =>
        name === getGuestSessionCookieName() && value !== undefined
          ? { value }
          : undefined,
    });
  const nowMs = Date.now();
  const hour = 3_600_000;
  const good = seal(new Date(nowMs + hour).toISOString(), nowMs);
  expect(read(good)).toEqual(HERE);
  expect(read(`${good.slice(0, -4)}AAAA`)).toBeNull();
  expect(
    read(seal(new Date(nowMs - hour).toISOString(), nowMs - 2 * hour)),
  ).toBeNull();
  expect(read(undefined)).toBeNull();
});
