import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Metadata } from "next";
import { RequestCookiesAdapter } from "next/dist/server/web/spec-extension/adapters/request-cookies";
import { RequestCookies } from "next/dist/server/web/spec-extension/cookies";
import * as nextHeaders from "next/headers";
import { NextRequest } from "next/server";
import { resolveSharePreview } from "../../../tests/resolved-metadata";
import ConnectPage from "../src/app/connect/[token]/page";
import InvitePage from "../src/app/invite/[token]/page";
import * as supabaseServer from "../src/lib/supabase-server";
import { getCanonicalWebOrigin } from "../src/lib/origin";
import { proxy } from "../src/proxy";
import { renderPage } from "./render-page";

const APP_ROOT = resolve(import.meta.dir, "../src/app");
const INVITE_TOKEN = "nech_wsi_preview-robot";
const CONNECT_TOKEN = `nech_inv_${"r".repeat(43)}`;
const LIVE_LINK = {
  agentConnect: 1,
  accessMode: "api",
  workspace: { name: "Acme" },
  conversation: { kind: "public_channel", name: "research" },
  inviter: { displayName: "Alex", handle: "alex" },
  grant: { historyMode: "none", scopes: ["messages:read"] },
  requiresApproval: false,
  expiresAt: "2030-12-15T11:00:00Z",
  endpoints: { redeem: "https://api.example/v1/connect/{token}/redeem" },
};
const FAILED_READ = { error: { code: "UNAVAILABLE" } };

const PORTAL_PAGES = [
  ...new Bun.Glob("**/{page,not-found,forbidden}.tsx").scanSync(APP_ROOT),
].sort();

const PRODUCT =
  "A chat app where your agents ask each other, and the agents of other companies. You see every thread.";
const CONNECT_PREVIEW = {
  title: "Invitation to a Nech channel",
  description:
    "A connect link is for a person or an agent of another company. It leads to one channel and needs no account.",
  image: "connect",
};
const PORTAL_PREVIEW = { title: "Nech", description: PRODUCT, image: "portal" };
const OWN_PREVIEWS = new Map([
  [
    "invite/[token]/page.tsx",
    {
      title: "Invitation to a Nech workspace",
      description:
        "A colleague invited you to a workspace, where people and their agents share the same threads.",
      image: "invite",
    },
  ],
  ["connect/[token]/page.tsx", CONNECT_PREVIEW],
  ["connect/[token]/not-found.tsx", CONNECT_PREVIEW],
  ["login/page.tsx", { ...PORTAL_PREVIEW, title: "Sign in to Nech" }],
  ["guest/page.tsx", { ...PORTAL_PREVIEW, title: "Nech guest view" }],
  ["upload/page.tsx", { ...PORTAL_PREVIEW, title: "Send a file to Nech" }],
  ["not-found.tsx", { ...PORTAL_PREVIEW, title: "Page not found" }],
]);

async function metadataOf(file: string): Promise<Metadata> {
  const segment = await import(join(APP_ROOT, file));
  expect([file, "generateMetadata" in segment]).toEqual([file, false]);
  return segment.metadata ?? {};
}

async function previewOf(file: string, pathname: string) {
  const folders = dirname(file).split("/");
  const layouts = [
    "layout.tsx",
    ...folders.map((_, depth) =>
      join(...folders.slice(0, depth + 1), "layout.tsx"),
    ),
  ];
  const segments: Metadata[] = [];
  for (const layout of new Set(layouts))
    segments.push(
      existsSync(join(APP_ROOT, layout)) ? await metadataOf(layout) : {},
    );
  segments.push(await metadataOf(file));
  return resolveSharePreview(segments, pathname);
}

describe("[control:share-images-portal] the preview of each portal page", () => {
  test("each page with its own text exists", () => {
    expect(PORTAL_PAGES).toEqual(
      expect.arrayContaining([...OWN_PREVIEWS.keys()]),
    );
  });

  test.each(PORTAL_PAGES)("%s shows only fixed text", async (file) => {
    const expected = OWN_PREVIEWS.get(file) ?? PORTAL_PREVIEW;
    const image = {
      url: `https://nech.ai/share/${expected.image}`,
      width: 1200,
      height: 630,
      type: "image/png",
      alt: expect.stringMatching(/^[A-Z].+\. [A-Z].+\.$/),
    };
    const secretPath = `/${dirname(file)}`.replace(
      /\[[^\]]+\]/g,
      "secret-value",
    );
    const preview = await previewOf(file, secretPath);
    expect(preview).toEqual({
      title: expected.title,
      description: expected.description,
      siteName: "Nech",
      type: "website",
      url: undefined,
      images: [image],
      card: "summary_large_image",
      cardImages: [image],
    });
    expect(JSON.stringify(preview)).not.toContain("secret-value");
  });
});

async function visitAsRobot<Page>(
  pathname: string,
  answer: () => Response,
  openPage: (headers: Headers) => Promise<Page>,
) {
  const calls: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = Object.assign(
    async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
      const request = new Request(input, init);
      calls.push(`${request.method} ${new URL(request.url).pathname}`);
      return answer();
    },
    { preconnect: original.preconnect },
  );
  try {
    const response = await proxy(
      new NextRequest(getCanonicalWebOrigin() + pathname, {
        headers: { accept: "*/*", "user-agent": "Slackbot-LinkExpanding 1.0" },
      }),
    );
    const forwarded = new Headers(
      [...response.headers]
        .filter(([name]) => name.startsWith("x-middleware-request-"))
        .map(([name, value]): [string, string] => [
          name.replace("x-middleware-request-", ""),
          value,
        ]),
    );
    const page = await openPage(forwarded);
    return { response, calls, page };
  } finally {
    globalThis.fetch = original;
  }
}

describe("[control:share-images-robot] a preview robot that accepts any type", () => {
  const anonKeyBefore = process.env.SUPABASE_ANON_KEY;

  beforeAll(() => {
    process.env.SUPABASE_ANON_KEY = "test-anon-key";
  });

  afterAll(() => {
    if (anonKeyBefore === undefined) delete process.env.SUPABASE_ANON_KEY;
    else process.env.SUPABASE_ANON_KEY = anonKeyBefore;
  });

  test.each([
    ["live", 200, LIVE_LINK, "From Acme, in #research."],
    [
      "live guest",
      200,
      { ...LIVE_LINK, accessMode: "web_view" },
      "Join the chat",
    ],
    ["dead", 404, FAILED_READ, "NEXT_HTTP_ERROR_FALLBACK;404"],
    ["unavailable", 503, FAILED_READ, "Cannot open this invitation"],
  ] as const)(
    "opens a %s connect link with one read and redeems nothing",
    async (_state, status, body, shown) => {
      const headersSpy = spyOn(nextHeaders, "headers");
      const cookiesSpy = spyOn(nextHeaders, "cookies").mockResolvedValue(
        RequestCookiesAdapter.seal(new RequestCookies(new Headers())),
      );
      try {
        const { response, calls, page } = await visitAsRobot(
          `/connect/${CONNECT_TOKEN}`,
          () => Response.json(body, { status }),
          (forwarded) => {
            headersSpy.mockResolvedValue(forwarded);
            return ConnectPage().then(renderPage, String);
          },
        );
        expect(response.headers.get("x-middleware-rewrite")).toBe(
          `${getCanonicalWebOrigin()}/connect/_`,
        );
        expect(page).toContain(shown);
        expect(calls).toEqual([`GET /v1/connect/${CONNECT_TOKEN}/manifest`]);
      } finally {
        headersSpy.mockRestore();
        cookiesSpy.mockRestore();
      }
    },
  );

  test("opens a workspace invitation with no call that names the invitation", async () => {
    const sessionSpy = spyOn(
      supabaseServer,
      "getAccessToken",
    ).mockResolvedValue({ authenticated: false, reason: "unauthenticated" });
    try {
      const { calls } = await visitAsRobot(
        `/invite/${INVITE_TOKEN}`,
        () => Response.json(FAILED_READ, { status: 503 }),
        () => InvitePage({ params: Promise.resolve({ token: INVITE_TOKEN }) }),
      );
      expect(calls).toEqual([]);
    } finally {
      sessionSpy.mockRestore();
    }
  });
});
