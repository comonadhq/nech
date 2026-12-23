import { expect, test } from "bun:test";
import config from "../next.config";

test("docs.nech.ai and status.nech.ai root rewrites run in beforeFiles ahead of the homepage", async () => {
  expect(config.rewrites).toBeDefined();
  const rewrites = await config.rewrites?.();
  expect(Array.isArray(rewrites)).toBe(false);
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error("expected object-form rewrites with beforeFiles");
  }
  expect(rewrites.beforeFiles).toEqual([
    {
      source: "/",
      has: [{ type: "host", value: "status.nech.ai" }],
      destination: "/status",
    },
  ]);
});

test("www.nech.ai, docs.nech.ai and /updates permanently redirect to the canonical host", async () => {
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
        source: "/:path*",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/docs/:path*",
        statusCode: 301,
      },
      { source: "/updates", destination: "/", statusCode: 301 },
      { source: "/updates/:path*", destination: "/", statusCode: 301 },
    ]),
  );
});
