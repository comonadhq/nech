import { describe, expect, test } from "bun:test";
import {
  getRedirectUrl,
  getRewrittenUrl,
  unstable_doesMiddlewareMatch,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import {
  NEXT_ROUTER_PREFETCH_HEADER,
  NEXT_ROUTER_SEGMENT_PREFETCH_HEADER,
  NEXT_ROUTER_STATE_TREE_HEADER,
  RSC_HEADER,
} from "next/dist/client/components/app-router-headers";
import { NextRequest } from "next/server";
import config from "../next.config";
import * as missing from "../src/app/md-404/route";
import * as copies from "../src/app/md/[...file]/route";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS } from "../src/content/registry";
import { publicPage } from "../src/lib/public-page/page";
import {
  fullMarkdownAddress,
  markdownPath,
  pageMarkdown,
} from "../src/lib/public-page/page-markdown";
import { config as proxyConfig, proxy } from "../src/proxy";

const SITE = "https://nech.ai";
const BROWSER =
  "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8";

const headersOf = (accept: string | null) =>
  accept === null ? {} : { accept };

const isSeenByProxy = (address: string, accept: string | null) =>
  unstable_doesMiddlewareMatch({
    config: proxyConfig,
    nextConfig: config,
    url: address,
    headers: headersOf(accept),
  });

const throughConfig = (address: string, accept: string | null = null) =>
  unstable_getResponseFromNextConfig({
    url: `${SITE}${address}`,
    nextConfig: config,
    headers: headersOf(accept),
  });

const pathnameOf = (url: string | null) =>
  url === null ? null : new URL(url).pathname;

const PRERENDERED = new Set(
  copies.generateStaticParams().map(({ file }) => `/md/${file.join("/")}`),
);

async function copyAt(internal: string): Promise<Response> {
  if (internal === "/md-404") return missing.GET();
  const name = decodeURIComponent(internal);
  if (PRERENDERED.has(name))
    return copies.GET(new Request(`${SITE}${internal}`), {
      params: Promise.resolve({ file: name.split("/").slice(2) }),
    });
  const fallback = pathnameOf(getRewrittenUrl(await throughConfig(internal)));
  if (fallback !== "/md-404") throw new Error(`No fallback for ${internal}`);
  return missing.GET();
}

type Method = "GET" | "HEAD";

async function targetOf(
  address: string,
  accept: string | null,
  method: Method,
): Promise<string> {
  const seen = isSeenByProxy(address, accept)
    ? pathnameOf(
        getRewrittenUrl(
          proxy(
            new NextRequest(`${SITE}${address}`, {
              method,
              headers: headersOf(accept),
            }),
          ),
        ),
      )
    : null;
  return (
    seen ??
    pathnameOf(getRewrittenUrl(await throughConfig(address, accept))) ??
    address
  );
}

async function answerOf(
  address: string,
  accept: string | null,
  method: Method = "GET",
) {
  const target = await targetOf(address, accept, method);
  if (!target.startsWith("/md")) return { format: "page", target } as const;
  const response = await copyAt(target);
  return {
    format: "markdown",
    status: response.status,
    type: response.headers.get("content-type"),
    link: response.headers.get("link"),
    vary: response.headers.get("vary"),
    robots: response.headers.get("x-robots-tag"),
    text: await response.text(),
  } as const;
}

const copyOf = (path: PublicPath, detail: "full" | null = null) => ({
  format: "markdown" as const,
  status: 200,
  type: "text/markdown; charset=utf-8",
  link: `<${SITE}${path}>; rel="canonical"`,
  vary: "Accept",
  robots: "noindex",
  text: pageMarkdown(publicPage(path), detail),
});

const MISSING_COPY = {
  format: "markdown",
  status: 404,
  type: "text/markdown; charset=utf-8",
  link: null,
  vary: "Accept",
  robots: "noindex",
} as const;

const ACCEPT_HEADERS = [
  [null, "page"],
  ["*/*", "page"],
  [BROWSER, "page"],
  ["application/json", "page"],
  ["text/plain, application/json", "page"],
  ["text/plain", "markdown"],
  ["text/markdown, text/html, */*", "markdown"],
  ["text/html, text/plain", "page"],
  ["text/html;q=0.5, text/plain", "markdown"],
  ["text/plain;q=0, */*", "page"],
  ["application/json;q=0, text/plain", "markdown"],
  ["text/markdown", "markdown"],
  ["text/html, text/markdown", "page"],
  ["text/html, text/markdown;q=0.5", "page"],
  ["text/html, text/markdown;q=0", "page"],
  ["text/markdown;q=0.9, text/html;q=0.8", "markdown"],
  [
    "text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1",
    "markdown",
  ],
  ["text/markdown;q=0.9", "markdown"],
  ["text/markdown;q=0.5, text/html;q=0.9", "page"],
  ["TEXT/MARKDOWN", "markdown"],
  ["text/markdown, application/json", "page"],
] as const;

describe("[control:public-accept] one address in two formats", () => {
  test.each(ACCEPT_HEADERS)(
    "Accept %p gets the %s, for GET and for HEAD",
    async (accept, format) => {
      for (const address of ["/terms", "/"])
        for (const method of ["GET", "HEAD"] as const)
          expect((await answerOf(address, accept, method)).format).toBe(format);
    },
  );

  test("[control:public-md-address] the .md address and the Accept header give the text of the record for each page", async () => {
    for (const path of PUBLIC_PATHS) {
      expect(await answerOf(markdownPath(path), BROWSER)).toEqual(copyOf(path));
      expect(await answerOf(path, "text/markdown")).toEqual(copyOf(path));
      expect((await answerOf(path, BROWSER)).format).toBe("page");
    }
  });

  test("the MCP and CLI references also have a file with each schema", async () => {
    for (const path of ["/docs/mcp", "/docs/cli"] as const) {
      const { pathname } = new URL(fullMarkdownAddress(path));
      expect(await answerOf(pathname, null)).toEqual(copyOf(path, "full"));
    }
    expect(PRERENDERED.size).toBe(PUBLIC_PATHS.length + 2);
  });

  test("[control:public-vary] the site config asks for a Vary header with Accept and the headers of the router on each page", async () => {
    const varyOf = async (address: string) =>
      (await throughConfig(address)).headers.get("vary");
    for (const path of PUBLIC_PATHS)
      expect((await varyOf(path))?.split(", "), path).toEqual([
        RSC_HEADER,
        NEXT_ROUTER_STATE_TREE_HEADER,
        NEXT_ROUTER_PREFETCH_HEADER,
        NEXT_ROUTER_SEGMENT_PREFETCH_HEADER,
        "Accept",
      ]);
    expect(await varyOf("/start")).toBeNull();
    expect(await varyOf("/llms.txt")).toBeNull();
  });

  test("only the .md address asks search engines to leave the copy out", async () => {
    const robotsOf = async (address: string) =>
      (await throughConfig(address)).headers.get("x-robots-tag");
    expect(await robotsOf("/index.md")).toBe("noindex");
    expect(await robotsOf("/docs/mcp/full.md")).toBe("noindex");
    expect(await robotsOf("/terms")).toBeNull();
  });
});

describe("[control:public-escaped-address] a page address with an escaped letter", () => {
  test.each([
    ["/%74erms", "/terms"],
    ["/docs/%6Dcp", "/docs/mcp"],
    ["/docs/agents/claude%2Dcode", "/docs/agents/claude-code"],
  ] as const)(
    "%s gives an agent the copy of %s, because Vercel gives a browser that page. The local server gives a browser 404",
    async (address, path) => {
      expect(await answerOf(address, "text/markdown")).toEqual(copyOf(path));
      expect(await answerOf(address, BROWSER)).toEqual({
        format: "page",
        target: address,
      });
    },
  );
});

describe("[control:public-missing-address] an address that does not exist", () => {
  const NOT_PAGES = [
    "/no-such-page",
    "/docs/agents/no-such-agent",
    "/home",
    "/page/terms",
    "/md",
    "/md/home",
    "/md/page/terms",
    "/md-404",
  ];

  test.each(NOT_PAGES)(
    "%s is a short Markdown 404 for an agent, also with .md",
    async (address) => {
      for (const answer of [
        await answerOf(address, "text/markdown"),
        await answerOf(`${address}.md`, null),
      ]) {
        expect(answer).toMatchObject(MISSING_COPY);
        if (answer.format !== "markdown") throw new Error("Expected Markdown");
        expect(answer.text).toContain("(https://nech.ai/llms.txt)");
      }
    },
  );

  test.each(["/docs/mcp/full", "/docs/cli/full"])(
    "%s is no page, and only its .md address has a file",
    async (address) => {
      expect(await answerOf(address, "text/markdown")).toMatchObject(
        MISSING_COPY,
      );
      expect(await answerOf(`${address}.md`, null)).toMatchObject({
        status: 200,
      });
    },
  );

  test.each([
    "/%6Eo-such-page",
    "/docs%2Fmcp",
    "/%5Cterms",
    "/%2574erms",
    "/terms%20",
    "/%6Dd/home",
    "/%E0%A4%A",
    "/docs/%zz",
    "/100%",
  ])("%s has an escape and is no page for an agent", async (address) => {
    expect(await answerOf(address, "text/markdown")).toMatchObject(
      MISSING_COPY,
    );
  });

  test("[control:public-internal-address] a browser cannot open the internal address of a copy", async () => {
    for (const address of [
      ...PRERENDERED,
      "/md",
      "/md-404",
      "/MD/home",
      "/Md/page/terms",
      "/%6Dd/home",
      "/m%64/page/terms",
      "/%4D%44",
    ])
      expect(await answerOf(address, BROWSER), address).toEqual({
        format: "page",
        target: "/_not-found",
      });
  });
});

describe("the proxy", () => {
  test.each([
    "/start",
    "/waitlist/confirm",
    "/llms.txt",
    "/llms-full.txt",
    "/feed.xml",
    "/robots.txt",
    "/sitemap.xml",
    "/favicon.ico",
    "/apple-icon",
    "/share/home",
    "/api/health",
    "/.well-known/security.txt",
    "/_next/static/chunks/a.js",
    "/_next/static/chunks/%5Bslug%5D.js",
    "/terms.md",
    "/%74erms.md",
  ])("does not run for %s", (address) => {
    expect(isSeenByProxy(address, "text/markdown")).toBe(false);
  });

  test.each([null, "*/*", BROWSER, "application/json"])(
    "does not run on a page view with Accept %p",
    (accept) => {
      expect(isSeenByProxy("/terms", accept)).toBe(false);
      expect(isSeenByProxy("/%74erms", accept)).toBe(false);
    },
  );
});

describe("[control:public-old-addresses] old addresses", () => {
  test.each([
    ["https://nech.ai/updates/starting", "https://nech.ai/updates"],
    ["https://nech.ai/updates/starting.md", "https://nech.ai/updates.md"],
    ["https://nech.ai/status", "https://status.nech.ai/"],
    ["https://nech.ai/status.md", "https://status.nech.ai/"],
    ["https://www.nech.ai/terms.md", "https://nech.ai/terms.md"],
    ["https://www.nech.ai/index.md", "https://nech.ai/index.md"],
    ["https://docs.nech.ai/index.md", "https://nech.ai/docs.md"],
    ["https://docs.nech.ai/docs.md", "https://nech.ai/docs.md"],
    ["https://docs.nech.ai/docs/mcp.md", "https://nech.ai/docs/mcp.md"],
    ["https://docs.nech.ai/mcp.md", "https://nech.ai/docs/mcp.md"],
  ])("%s leads to %s", async (url, target) => {
    const { hostname } = new URL(url);
    const response = await unstable_getResponseFromNextConfig({
      url,
      nextConfig: config,
      headers: { host: hostname, accept: "text/markdown" },
    });
    expect([response.status, getRedirectUrl(response)]).toEqual([301, target]);
  });
});

test.each(["/skill.md", "/skill/personal-agents.md"])(
  "%s reaches its own static handler before the rewrite for page copies",
  async (address) => {
    expect(await targetOf(address, "text/markdown", "GET")).toBe(address);
    expect((await throughConfig(address)).headers.get("x-robots-tag")).toBe(
      "noindex",
    );
  },
);
