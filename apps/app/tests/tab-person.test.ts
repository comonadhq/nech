import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { NextRequest } from "next/server";
import { redeemWorkspaceInvite } from "../src/components/auth/auth-api";
import { startRealtimeStreamLoop } from "../src/lib/realtime-client";
import {
  browserTabPage,
  createTabPerson,
  EXPECTED_PERSON_ID_HEADER,
  tabPerson,
} from "../src/lib/tab-person";
import { fetchWorkspaceApi } from "../src/lib/workspace-fetch";
import { config, proxy } from "../src/proxy";

const ORIGIN = "http://localhost:3700";
const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const RECORD = "33333333-3333-4333-8333-333333333333";
const API_ROOT = resolve(import.meta.dir, "..", "src", "app", "api");

const WRITES_WITHOUT_A_TAB_PERSON = [
  "POST /api/auth/google",
  "POST /api/auth/login",
  "POST /api/auth/logout",
  "POST /api/auth/signup",
  "POST /api/connect/[token]/redeem",
  "POST /api/guest/artefacts",
  "POST /api/guest/knowledge",
  "POST /api/guest/messages",
  "DELETE /api/guest/session",
  "POST /api/invites/pending",
  "POST /api/oauth/pending",
];

interface Endpoint {
  readonly name: string;
  readonly method: string;
  readonly pathname: string;
}

function listEndpoints(methods: readonly string[]): readonly Endpoint[] {
  const transpiler = new Bun.Transpiler({ loader: "ts" });
  return readdirSync(API_ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith("route.ts"))
    .sort()
    .flatMap((file) => {
      const route = "/api/" + file.replace(/\/route\.ts$/, "");
      const pathname = route
        .replace("[workspaceSlug]", "acme")
        .replace(/\[[^\]]+\]/g, RECORD);
      return transpiler
        .scan(readFileSync(join(API_ROOT, file), "utf8"))
        .exports.filter((name) => methods.includes(name))
        .map((method) => ({ name: `${method} ${route}`, method, pathname }));
    });
}

const WRITES = listEndpoints(["POST", "PUT", "PATCH", "DELETE"]);
const CHECKED_WRITES = WRITES.filter(
  ({ name }) => !WRITES_WITHOUT_A_TAB_PERSON.includes(name),
);
const CHECKED_READS = listEndpoints(["GET"]).filter(({ pathname }) =>
  pathname.startsWith("/api/workspaces/"),
);

const environment = {
  SUPABASE_URL: "http://127.0.0.1:59999",
  SUPABASE_ANON_KEY: "test-anon-key",
  NECH_WEB_ORIGIN: ORIGIN,
};
const savedEnvironment = Object.keys(environment).map(
  (name) => [name, process.env[name]] as const,
);
const savedFetch = globalThis.fetch;

beforeAll(() => {
  Object.assign(process.env, environment);
  globalThis.fetch = Object.assign(
    async () => Response.json({ id: BOB, aud: "authenticated" }),
    { preconnect: savedFetch.preconnect },
  );
});

afterAll(() => {
  globalThis.fetch = savedFetch;
  for (const [name, value] of savedEnvironment)
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
});

async function callAsBob(
  { method, pathname }: Endpoint,
  tabPerson: string | null,
) {
  const session = Buffer.from(
    JSON.stringify({
      access_token: "test-access-token",
      refresh_token: "test-refresh-token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: "bearer",
      user: { id: BOB },
    }),
  ).toString("base64url");
  const response = await proxy(
    new NextRequest(ORIGIN + pathname, {
      method,
      headers: {
        origin: ORIGIN,
        cookie: `sb-127-auth-token=base64-${session}`,
        ...(tabPerson === null
          ? {}
          : { [EXPECTED_PERSON_ID_HEADER]: tabPerson }),
      },
    }),
  );
  const reachesRoute = response.headers.get("x-middleware-next") === "1";
  const body: unknown = reachesRoute ? null : await response.json();
  return { reachesRoute, status: response.status, body };
}

const LIVE_TICKET = "POST /api/workspaces/[workspaceSlug]/realtime/ticket";
const UNNAMED = {
  reachesRoute: false,
  status: 428,
  body: {
    error: {
      code: "INVALID_INPUT",
      message:
        "Nech changed after you opened this page, so it saved nothing. Copy each text that you did not send, load the page again, and then repeat the step.",
    },
  },
};
const REPLACED = {
  reachesRoute: false,
  status: 409,
  body: {
    error: {
      code: "SESSION_REPLACED",
      message:
        "A different person is signed in to this browser now. Nech saved nothing. Load the page again.",
    },
  },
};

describe("the person of a tab", () => {
  test("the list of writes with no person names only routes that exist", () => {
    expect(
      WRITES.map(({ name }) => name).filter((name) =>
        WRITES_WITHOUT_A_TAB_PERSON.includes(name),
      ),
    ).toEqual(WRITES_WITHOUT_A_TAB_PERSON);
  });

  test("[control:person-each-write] no other write reaches its route for a tab of a different person", async () => {
    expect(CHECKED_WRITES.length).toBeGreaterThan(70);
    for (const write of CHECKED_WRITES) {
      expect([
        write.name,
        unstable_doesMiddlewareMatch({ config, url: write.pathname }),
      ]).toEqual([write.name, true]);
      expect([write.name, await callAsBob(write, ALICE)]).toEqual([
        write.name,
        REPLACED,
      ]);
    }
  });

  test("[control:person-unnamed-write] a write that names no person does not reach its route, except the ticket for live data", async () => {
    for (const write of CHECKED_WRITES)
      expect([write.name, await callAsBob(write, null)]).toEqual([
        write.name,
        write.name === LIVE_TICKET
          ? { reachesRoute: true, status: 200, body: null }
          : UNNAMED,
      ]);
  });

  test("a read that names no person reaches its route, because a download link cannot name one", async () => {
    for (const read of CHECKED_READS)
      expect([read.name, (await callAsBob(read, null)).reachesRoute]).toEqual([
        read.name,
        true,
      ]);
  });

  test("[control:person-each-read] no read of a Workspace reaches its route for a tab of a different person", async () => {
    expect(CHECKED_READS.length).toBeGreaterThan(50);
    for (const read of CHECKED_READS)
      expect([read.name, await callAsBob(read, ALICE)]).toEqual([
        read.name,
        REPLACED,
      ]);
  });

  test("[control:person-same] each read and write reaches its route for the person who is signed in", async () => {
    for (const endpoint of [...CHECKED_WRITES, ...CHECKED_READS])
      for (const samePerson of [BOB, ` ${BOB.toUpperCase()} `])
        expect([
          endpoint.name,
          (await callAsBob(endpoint, samePerson)).reachesRoute,
        ]).toEqual([endpoint.name, true]);
  });

  function createBrowserTab({ hasStorage = true } = {}) {
    let isMarked = false;
    let loads = 0;
    return {
      countLoads: () => loads,
      openPage: () =>
        createTabPerson({
          markReload: () => {
            isMarked = hasStorage;
            return hasStorage;
          },
          takeReloadMark: () => {
            const wasMarked = isMarked;
            isMarked = false;
            return wasMarked;
          },
          load: () => {
            loads += 1;
          },
        }),
    };
  }

  test("[control:person-one-reload] a refused tab loads again one time, and again only after the server accepted a call", () => {
    const { openPage, countLoads } = createBrowserTab();
    const first = openPage();
    expect(first.enter(ALICE)).toBe("stays");
    expect(first.enter(ALICE)).toBe("stays");
    expect(first.isLeaving()).toBe(false);
    first.leave();
    expect(first.isLeaving()).toBe(true);
    expect(countLoads()).toBe(1);

    const refusedAgain = openPage();
    expect(refusedAgain.enter(BOB)).toBe("loaded-again");
    refusedAgain.leave();
    refusedAgain.leave();
    expect(countLoads()).toBe(1);

    refusedAgain.confirm();
    refusedAgain.leave();
    expect(countLoads()).toBe(2);
  });

  test("[control:person-new-layout] a page of a different person always loads the tab again, also just after a reload", () => {
    const { openPage, countLoads } = createBrowserTab();
    openPage().leave();
    const page = openPage();
    expect(page.enter(BOB)).toBe("loaded-again");
    expect(page.enter(ALICE)).toBe("leaves");
    expect([page.getId(), countLoads()]).toEqual([BOB, 2]);
  });

  test("[control:person-no-storage] without storage a page opens, a new person loads it again, and a refused call cannot start an endless reload", () => {
    const { openPage, countLoads } = createBrowserTab({ hasStorage: false });
    const page = openPage();
    expect(page.enter(ALICE)).toBe("stays");
    page.leave();
    expect(countLoads()).toBe(0);
    expect(page.enter(BOB)).toBe("leaves");
    expect(countLoads()).toBe(1);
  });

  test("[control:person-blocked-storage] a browser that gives no storage does not break the page", () => {
    const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { sessionStorage: null },
    });
    try {
      expect(browserTabPage.takeReloadMark()).toBe(false);
      expect(browserTabPage.markReload()).toBe(false);
    } finally {
      if (windowBefore === undefined)
        Reflect.deleteProperty(globalThis, "window");
      else Object.defineProperty(globalThis, "window", windowBefore);
    }
  });

  test("[control:person-refused-join] a refused join does not say that the person is a member", async () => {
    const authFetch = globalThis.fetch;
    const join = async (code: string, status = 409) => {
      globalThis.fetch = Object.assign(
        async () =>
          Response.json({ error: { code, message: code } }, { status }),
        { preconnect: savedFetch.preconnect },
      );
      return redeemWorkspaceInvite({ displayName: "", fallbackSlug: "acme" });
    };
    const leave = spyOn(tabPerson, "leave").mockReturnValue(undefined);
    try {
      expect(await join("SESSION_REPLACED")).toEqual({
        kind: "refused",
        message: "SESSION_REPLACED",
      });
      expect(await join("CONFLICT")).toEqual({
        kind: "already-member",
        message: "CONFLICT",
      });
      for (const status of [403, 404, 428])
        expect(await join("INVALID_INPUT", status)).toEqual({
          kind: "refused",
          message: "INVALID_INPUT",
        });
      for (const status of [429, 503])
        expect(await join("RATE_LIMITED", status)).toEqual({
          kind: "error",
          message: "RATE_LIMITED",
        });
    } finally {
      globalThis.fetch = authFetch;
      leave.mockRestore();
    }
  });

  test("[control:person-live-ticket] the ticket for live data names the person, and the stream of the API does not", async () => {
    const getId = spyOn(tabPerson, "getId").mockReturnValue(ALICE);
    const authFetch = globalThis.fetch;
    const calls: (readonly [string, string | null])[] = [];
    const streamAsked = Promise.withResolvers<void>();
    globalThis.fetch = Object.assign(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push([
          url,
          new Headers(init?.headers).get(EXPECTED_PERSON_ID_HEADER),
        ]);
        if (url.startsWith("/api/"))
          return Response.json(
            {
              ticket: "nech_rt_test",
              streamUrl: "https://api.nech.test/v1/realtime/events",
              workspaceId: RECORD,
              expiresAt: "2026-12-24T18:00:00.000Z",
              streamExpiresAt: "2026-12-24T18:15:00.000Z",
              conversationId: null,
            },
            { status: 201 },
          );
        streamAsked.resolve();
        return new Response(null, { status: 403 });
      },
      { preconnect: savedFetch.preconnect },
    );
    const stream = startRealtimeStreamLoop({
      ticketUrl: "/api/workspaces/acme/realtime/ticket",
      expectedWorkspaceId: RECORD,
      onEvent: () => undefined,
    });
    try {
      await streamAsked.promise;
      expect(calls).toEqual([
        ["/api/workspaces/acme/realtime/ticket", ALICE],
        ["https://api.nech.test/v1/realtime/events", null],
      ]);
    } finally {
      stream.stop();
      globalThis.fetch = authFetch;
      getId.mockRestore();
    }
  });

  test("[control:person-own-server] a call names its person only to the server of the app, and only a replaced session makes the tab leave", async () => {
    const getId = spyOn(tabPerson, "getId").mockReturnValue(ALICE);
    const leave = spyOn(tabPerson, "leave").mockReturnValue(undefined);
    const confirm = spyOn(tabPerson, "confirm").mockReturnValue(undefined);
    const authFetch = globalThis.fetch;
    const windowBefore = Object.getOwnPropertyDescriptor(globalThis, "window");
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { location: new URL(ORIGIN) },
    });
    const named: (string | null)[] = [];
    let answer = () => Response.json({ ok: true });
    globalThis.fetch = Object.assign(
      async (_input: RequestInfo | URL, init?: RequestInit) => {
        named.push(new Headers(init?.headers).get(EXPECTED_PERSON_ID_HEADER));
        return answer();
      },
      { preconnect: savedFetch.preconnect },
    );
    try {
      for (const input of [
        "/api/workspaces",
        `${ORIGIN}/api/workspaces/acme/messages`,
        "https://api.nech.test/v1/stream",
        "//evil.example/api/workspaces/acme/messages",
      ])
        await fetchWorkspaceApi(input, { method: "POST" });
      expect(named).toEqual([ALICE, ALICE, null, null]);
      expect([confirm.mock.calls.length, leave.mock.calls.length]).toEqual([
        4, 0,
      ]);

      answer = () =>
        Response.json(
          { error: { code: "CONFLICT", message: "stale" } },
          { status: 409 },
        );
      await fetchWorkspaceApi("/api/workspaces/acme/messages");
      expect(leave).not.toHaveBeenCalled();

      answer = () => Response.json(REPLACED.body, { status: 409 });
      const refused = await fetchWorkspaceApi("/api/workspaces/acme/messages");
      expect(leave).toHaveBeenCalledTimes(1);
      expect(await refused.json()).toEqual(REPLACED.body);
    } finally {
      globalThis.fetch = authFetch;
      if (windowBefore === undefined)
        Reflect.deleteProperty(globalThis, "window");
      else Object.defineProperty(globalThis, "window", windowBefore);
      for (const spy of [getId, leave, confirm]) spy.mockRestore();
    }
  });
});

test("[control:sign-out-unclear-tab] after a sign-out with no answer, the tab counts as signed out until the server accepts a call", async () => {
  const tab = createTabPerson({
    markReload: () => true,
    takeReloadMark: () => false,
    load: () => undefined,
  });
  tab.enter(ALICE);
  expect(tab.mayBeSignedOut()).toBe(false);
  tab.startSignOut(Promise.resolve(false));
  await tab.hasSignedOut();
  expect(tab.mayBeSignedOut()).toBe(true);
  tab.confirm();
  expect(tab.mayBeSignedOut()).toBe(false);
});

describe("[control:late-refusal-after-sign-out] a refused call beside a sign-out", () => {
  test.each([
    ["no sign-out runs", null, 401],
    ["the sign-out fails", false, 401],
    ["the sign-out succeeds", true, "says nothing"],
  ] as const)("when %s", async (_name, isOut, expected) => {
    const fetchBefore = globalThis.fetch;
    const answer = Promise.withResolvers<boolean>();
    globalThis.fetch = Object.assign(
      async () => new Response(null, { status: 401 }),
      { preconnect: fetchBefore.preconnect },
    );
    try {
      if (isOut !== null) tabPerson.startSignOut(answer.promise);
      const call = fetchWorkspaceApi("/api/workspaces");
      const listen = () =>
        Promise.race([
          call.then(({ status }) => status),
          Bun.sleep(20).then(() => "says nothing" as const),
        ]);
      if (isOut !== null) {
        expect(await listen()).toBe("says nothing");
        answer.resolve(isOut);
      }
      expect(await listen()).toBe(expected);
    } finally {
      tabPerson.startSignOut(Promise.resolve(false));
      globalThis.fetch = fetchBefore;
    }
  });
});
