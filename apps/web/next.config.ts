import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  skipProxyUrlNormalize: true,
  transpilePackages: ["@nech/contracts", "@nech/ui", "@nech/design-tokens"],
  async headers() {
    return [
      {
        source: "/:path*.md",
        headers: [{ key: "X-Robots-Tag", value: "noindex" }],
      },
      {
        source:
          "/((?!_next/|api/|share/|waitlist/|start$|apple-icon$|.*\\.).*)",
        headers: [
          {
            key: "Vary",
            value:
              "rsc, next-router-state-tree, next-router-prefetch, next-router-segment-prefetch, Accept",
          },
        ],
      },
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [],
      afterFiles: [
        { source: "/index.md", destination: "/md/home" },
        { source: "/:path*/full.md", destination: "/md/full/:path*" },
        {
          source: "/:path((?!skill(?:/|\\.md$)).+).md",
          destination: "/md/page/:path*",
        },
      ],
      fallback: [{ source: "/md/:path*", destination: "/md-404" }],
    };
  },
  async redirects() {
    return [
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
      ...["/index.md", "/docs.md"].map((source) => ({
        source,
        has: [{ type: "host" as const, value: "docs.nech.ai" }],
        destination: "https://nech.ai/docs.md",
        statusCode: 301 as const,
      })),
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
      ...["/skill.md", "/skill/:path*"].map((source) => ({
        source,
        has: [{ type: "host" as const, value: "docs.nech.ai" }],
        destination: `https://nech.ai${source}`,
        statusCode: 301 as const,
      })),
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
      { source: "/updates/starting", destination: "/updates", statusCode: 301 },
      {
        source: "/updates/starting.md",
        destination: "/updates.md",
        statusCode: 301,
      },
      {
        source: "/status",
        destination: "https://status.nech.ai",
        statusCode: 301,
      },
      {
        source: "/status.md",
        destination: "https://status.nech.ai",
        statusCode: 301,
      },
      {
        source: "/status/:path*",
        destination: "https://status.nech.ai",
        statusCode: 301,
      },
    ];
  },
};
export default config;
