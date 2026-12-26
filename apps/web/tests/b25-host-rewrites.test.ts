import { expect, test } from "bun:test";
import config from "../next.config";

test("status.nech.ai is no longer rewritten onto the marketing app", async () => {
  const rewrites = config.rewrites ? await config.rewrites() : undefined;
  if (rewrites === undefined) return;
  expect(Array.isArray(rewrites)).toBe(false);
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error("expected object-form rewrites with beforeFiles");
  }
  expect(rewrites.beforeFiles ?? []).toEqual([]);
});

test("www.nech.ai, docs.nech.ai, /updates/starting and /status permanently redirect to the canonical host", async () => {
  expect(config.redirects).toBeDefined();
  const redirects = await config.redirects?.();
  expect(redirects).toEqual(
    expect.arrayContaining([
      {
        source: "/",
        has: [{ type: "host", value: "www.nech.ai" }],
        destination: "https://nech.ai/",
        statusCode: 301,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "www.nech.ai" }],
        destination: "https://nech.ai/:path*",
        statusCode: 301,
      },
      {
        source: "/",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/docs",
        statusCode: 301,
      },
      {
        source: "/docs",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/docs",
        statusCode: 301,
      },
      {
        source: "/docs/:path*",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/docs/:path*",
        statusCode: 301,
      },
      {
        source: "/start",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/start",
        statusCode: 301,
      },
      {
        source: "/robots.txt",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/robots.txt",
        statusCode: 301,
      },
      {
        source: "/sitemap.xml",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/sitemap.xml",
        statusCode: 301,
      },
      {
        source: "/:path*",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/docs/:path*",
        statusCode: 301,
      },
      {
        source: "/updates/starting",
        destination: "/updates",
        statusCode: 301,
      },
      {
        source: "/status",
        destination: "https://status.nech.ai",
        statusCode: 301,
      },
      {
        source: "/status/:path*",
        destination: "https://status.nech.ai",
        statusCode: 301,
      },
    ]),
  );
});
