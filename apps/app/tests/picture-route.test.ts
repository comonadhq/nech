import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { NextRequest } from "next/server";
import * as guestPictureRoute from "../src/app/api/guest/artefacts/[artefactId]/picture/route";
import * as pictureRoute from "../src/app/api/workspaces/[workspaceSlug]/artefacts/[artefactId]/picture/route";
import { fetchArtefactPicture } from "../src/lib/api-client";
import {
  encodeGuestSessionCookie,
  getGuestSessionCookieName,
} from "../src/lib/guest-session-cookie";
import { parsePictureQuery, pictureResponse } from "../src/lib/picture-route";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { config, proxy } from "../src/proxy";
import { doesMiddlewareMatch } from "./support/middleware-match";

const ORIGIN = "http://localhost:3700";
const BOB = "22222222-2222-4222-8222-222222222222";
const ALICE = "11111111-1111-4111-8111-111111111111";
const FILE_ID = "88888888-8888-4888-8888-888888888888";
const WORKSPACE_ID = "44444444-4444-4444-8444-444444444444";
const CONTACT_ID = "55555555-5555-4555-8555-555555555555";
const APP_ROOT = resolve(import.meta.dir, "..", "src", "app");
const PICTURE_ROUTES = [
  "/api/guest/artefacts/[artefactId]/picture",
  "/api/workspaces/[workspaceSlug]/artefacts/[artefactId]/picture",
];
const TAG = `"${"a".repeat(64)}-1024"`;
const WEBP = new Uint8Array([82, 73, 70, 70]);

const environment = {
  SUPABASE_URL: "http://127.0.0.1:59999",
  SUPABASE_ANON_KEY: "test-anon-key",
  NECH_WEB_ORIGIN: ORIGIN,
};
const savedEnvironment = Object.keys(environment).map(
  (name) => [name, process.env[name]] as const,
);
const savedFetch = globalThis.fetch;
const calls: Request[] = [];
let answer = (): Response => Response.json({ id: BOB, aud: "authenticated" });

beforeAll(() => {
  Object.assign(process.env, environment);
  globalThis.fetch = Object.assign(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(new Request(input, init));
      return answer();
    },
    { preconnect: savedFetch.preconnect },
  );
});

afterAll(() => {
  globalThis.fetch = savedFetch;
  for (const [name, value] of savedEnvironment)
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
});

function answerWith(respond: () => Response): void {
  calls.length = 0;
  answer = respond;
}

function answerAsAuth(): void {
  answerWith(() => Response.json({ id: BOB, aud: "authenticated" }));
}

function askProxyAsBob(pathname: string, headers: Record<string, string> = {}) {
  const session = Buffer.from(
    JSON.stringify({
      access_token: "test-access-token",
      refresh_token: "test-refresh-token",
      expires_at: Math.floor(Date.now() / 1000) + 3600,
      token_type: "bearer",
      user: { id: BOB },
    }),
  ).toString("base64url");
  return proxy(
    new NextRequest(ORIGIN + pathname, {
      headers: { cookie: `sb-127-auth-token=base64-${session}`, ...headers },
    }),
  );
}

const PATHS = readdirSync(APP_ROOT, { recursive: true, encoding: "utf8" })
  .filter((file) => /(?:^|\/)(?:route\.ts|page\.tsx)$/.test(file))
  .map((file) => `/${file.replace(/(?:^|\/)(?:route\.ts|page\.tsx)$/, "")}`)
  .sort()
  .map((route) => ({
    route,
    pathname: route
      .replace("[workspaceSlug]", "acme")
      .replace(/\[[^\]]+\]/g, FILE_ID),
  }))
  .filter(({ pathname }) => doesMiddlewareMatch({ config, url: pathname }));

describe("[control:files-picture-cache] only a picture may stay in the browser", () => {
  test("each other page and route of the app keeps no-store", async () => {
    answerAsAuth();
    expect(PATHS.length).toBeGreaterThan(100);
    const withoutNoStore: string[] = [];
    for (const { route, pathname } of PATHS) {
      const response = await askProxyAsBob(pathname);
      const cache = response.headers.get("cache-control") ?? "";
      if (!cache.includes("no-store")) withoutNoStore.push(route);
    }
    expect(withoutNoStore).toEqual(PICTURE_ROUTES);
  });

  test("a path that only looks like a picture keeps no-store", async () => {
    answerAsAuth();
    for (const pathname of [
      `/api/workspaces/acme/artefacts/${FILE_ID}/picture/more`,
      `/api/workspaces/acme/artefacts/${FILE_ID}/pictures`,
      `/api/workspaces/acme/artefacts/picture`,
      `/api/workspaces/acme/oversight/artefacts/${FILE_ID}/picture`,
      `/api/workspaces/acme/messages/${FILE_ID}/picture`,
      `/api/guest/artefacts/${FILE_ID}/picture/more`,
      `/api/guest/picture`,
      `/w/acme/api/guest/artefacts/${FILE_ID}/picture`,
    ]) {
      const response = await askProxyAsBob(pathname);
      expect([pathname, response.headers.get("cache-control")]).toEqual([
        pathname,
        "no-store, private, max-age=0",
      ]);
    }
  });

  test("the proxy leaves the headers of a picture to its route", async () => {
    answerAsAuth();
    const member = await askProxyAsBob(
      `/api/workspaces/acme/artefacts/${FILE_ID}/picture`,
    );
    expect(member.headers.get("x-middleware-next")).toBe("1");
    const guest = await askProxyAsBob(
      `/api/guest/artefacts/${FILE_ID}/picture`,
    );
    for (const { headers } of [member, guest])
      expect([
        headers.get("cache-control"),
        headers.get("pragma"),
        headers.get("content-security-policy"),
      ]).toEqual([null, null, null]);
    expect([
      guest.headers.get("referrer-policy"),
      guest.headers.get("x-robots-tag"),
      guest.headers.get("x-frame-options"),
    ]).toEqual(["no-referrer", "noindex", "DENY"]);
  });

  test("a refusal of the proxy for a picture keeps no-store", async () => {
    answerAsAuth();
    const pathname = `/api/workspaces/acme/artefacts/${FILE_ID}/picture`;
    const replaced = await askProxyAsBob(pathname, {
      [EXPECTED_PERSON_ID_HEADER]: ALICE,
    });
    expect(replaced.status).toBe(409);
    const signedOut = await proxy(new NextRequest(ORIGIN + pathname));
    expect(signedOut.status).toBe(401);
    for (const { headers } of [replaced, signedOut])
      expect(headers.get("cache-control")).toContain("no-store");
  });
});

describe("[control:files-picture-query] the parameters of a picture", () => {
  const parse = (query: string, extraNames?: readonly string[]) =>
    parsePictureQuery(new URLSearchParams(query), extraNames);

  test("a version and a size are all that a member sends", () => {
    expect(parse("version=3&size=full")).toEqual({
      ok: true,
      versionNumber: 3,
      size: "full",
    });
    expect(parse("")).toEqual({
      ok: true,
      versionNumber: undefined,
      size: "chat",
    });
    expect(parse("version=2147483647")).toMatchObject({ ok: true });
    for (const query of [
      "version=0",
      "version=-1",
      "version=1.5",
      "version=01",
      "version=",
      "version=2147483648",
      "size=huge",
      "size=",
      "token=secret",
      "contactId=x",
    ])
      expect([query, parse(query).ok]).toEqual([query, false]);
    expect(parse("contactId=x", ["contactId"]).ok).toBe(true);
  });
});

describe("[control:files-picture-relay] a picture from the API to the browser", () => {
  const ask = (knownTag: string | null) =>
    fetchArtefactPicture("tok", WORKSPACE_ID, FILE_ID, {
      size: "chat",
      versionNumber: 2,
      knownTag,
    });
  const webp = (): Response =>
    new Response(WEBP, {
      headers: {
        "content-type": "image/webp",
        etag: TAG,
        "set-cookie": "upstream=1",
        "x-nech-internal": "1",
      },
    });

  test("the call names the file, its version, the size and the known tag", async () => {
    answerWith(webp);
    await ask(TAG);
    await ask(null);
    expect(calls.map(({ url }) => new URL(url).pathname)).toEqual([
      `/v1/artefacts/${FILE_ID}/picture`,
      `/v1/artefacts/${FILE_ID}/picture`,
    ]);
    expect(new URL(calls[0]?.url ?? "").search).toBe("?version=2&size=chat");
    expect(calls[0]?.headers.get("authorization")).toBe("Bearer tok");
    expect(calls[0]?.headers.get("x-nech-workspace-id")).toBe(WORKSPACE_ID);
    expect(calls.map(({ headers }) => headers.get("if-none-match"))).toEqual([
      TAG,
      null,
    ]);
  });

  test("the browser gets the bytes with exactly these headers", async () => {
    answerWith(webp);
    const picture = await ask(null);
    if (!picture.ok) throw new Error(picture.message);
    const response = pictureResponse(picture.data);
    expect(response.status).toBe(200);
    expect(Object.fromEntries(response.headers)).toEqual({
      "cache-control": "private, no-cache",
      "content-disposition": "inline",
      "content-security-policy": "default-src 'none'; sandbox",
      "content-type": "image/webp",
      "cross-origin-resource-policy": "same-origin",
      etag: TAG,
      "x-content-type-options": "nosniff",
    });
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(WEBP);
  });

  test("a known picture answers 304 with no bytes", async () => {
    answerWith(
      () => new Response(null, { status: 304, headers: { etag: TAG } }),
    );
    const picture = await ask(TAG);
    if (!picture.ok) throw new Error(picture.message);
    const response = pictureResponse(picture.data);
    expect([
      response.status,
      response.body,
      response.headers.get("etag"),
    ]).toEqual([304, null, TAG]);
    expect(response.headers.get("cache-control")).toBe("private, no-cache");
  });

  test("a redirect, an unasked 304 and a different type never reach the browser", async () => {
    for (const respond of [
      () => new Response(null, { status: 302, headers: { location: "/x" } }),
      () => new Response(null, { status: 304 }),
      () =>
        new Response("<script>", { headers: { "content-type": "text/html" } }),
    ]) {
      answerWith(respond);
      expect(await ask(null)).toMatchObject({ ok: false, status: 503 });
    }
  });

  test("an error of the API keeps its code", async () => {
    answerWith(() =>
      Response.json(
        { error: { code: "ARTEFACT_NOT_READY", message: "not ready" } },
        { status: 409 },
      ),
    );
    expect(await ask(null)).toMatchObject({
      ok: false,
      status: 409,
      code: "ARTEFACT_NOT_READY",
    });
  });
});

describe("[control:files-picture-doors] the two doors of a picture", () => {
  const member = (query: string, artefactId = FILE_ID) =>
    pictureRoute.GET(
      new NextRequest(
        `${ORIGIN}/api/workspaces/acme/artefacts/${artefactId}/picture${query}`,
      ),
      { params: Promise.resolve({ workspaceSlug: "acme", artefactId }) },
    );
  const guest = (
    query: string,
    headers: Record<string, string> = {},
    artefactId = FILE_ID,
  ) =>
    guestPictureRoute.GET(
      new NextRequest(
        `${ORIGIN}/api/guest/artefacts/${artefactId}/picture${query}`,
        { headers },
      ),
      { params: Promise.resolve({ artefactId }) },
    );

  function guestCookie(): string {
    const sealed = encodeGuestSessionCookie(
      {
        version: 1,
        contactId: CONTACT_ID,
        participantId: ALICE,
        workspaceId: WORKSPACE_ID,
        conversationId: BOB,
        token: `nech_ext_${"x".repeat(48)}`,
        handle: "ravi",
        displayName: "Ravi Nair",
        workspaceName: "Northwind Studio",
        conversationName: "window-film",
        accessMode: "web_view",
        historyMode: "authorised",
        pinnedThreadRootId: null,
        scopes: ["messages:read", "artefacts:read"],
        hardExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
        issuedAtMs: Date.now(),
      },
      Date.now(),
    );
    if (!sealed.ok) throw new Error(sealed.reason);
    return `${getGuestSessionCookieName()}=${sealed.value}`;
  }

  test("a wrong address asks the API nothing, and nobody keeps the refusal", async () => {
    answerAsAuth();
    for (const response of [
      await member("", "not-a-uuid"),
      await member("?size=huge"),
      await member("?size=chat&size=full"),
      await member(`?contactId=${CONTACT_ID}`),
      await guest("", {}, "not-a-uuid"),
      await guest("?version=0"),
      await guest("?token=secret"),
    ]) {
      expect(response.status).toBe(400);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
    expect(calls).toHaveLength(0);
  });

  test("a guest gets a picture with the guest token, and not with a different contact", async () => {
    answerWith(
      () =>
        new Response(WEBP, {
          headers: { "content-type": "image/webp", etag: TAG },
        }),
    );
    const headers = { cookie: guestCookie(), "if-none-match": TAG };
    const shown = await guest(
      `?version=1&size=chat&contactId=${CONTACT_ID}`,
      headers,
    );
    expect(shown.status).toBe(200);
    expect(shown.headers.get("cache-control")).toBe("private, no-cache");
    expect(calls[0]?.headers.get("authorization")).toStartWith(
      "Bearer nech_ext_",
    );
    expect(calls[0]?.headers.get("if-none-match")).toBe(TAG);

    const replaced = await guest(`?contactId=${ALICE}`, headers);
    expect(replaced.status).toBe(409);
    expect(calls).toHaveLength(1);

    const signedOut = await guest("");
    expect(signedOut.status).toBe(401);
    expect(calls).toHaveLength(1);
  });

  test("only GET reads a picture", async () => {
    for (const { HEAD } of [pictureRoute, guestPictureRoute]) {
      const response = await HEAD();
      expect([response.status, response.headers.get("allow")]).toEqual([
        405,
        "GET",
      ]);
      expect(response.headers.get("cache-control")).toContain("no-store");
    }
  });
});

test("[control:small-file-auth-down] while the auth service is down, an upload gets a time for the next try, because nothing was saved", async () => {
  answerWith(() => Response.json({ message: "down" }, { status: 500 }));
  const refused = await askProxyAsBob("/api/workspaces/northwind/artefacts");
  expect([refused.status, refused.headers.get("Retry-After")]).toEqual([
    503,
    "5",
  ]);
});
