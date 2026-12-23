import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  transpilePackages: ["@nech/contracts", "@nech/ui", "@nech/design-tokens"],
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
    ];
  },
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/",
          has: [{ type: "host", value: "status.nech.ai" }],
          destination: "/status",
        },
      ],
      afterFiles: [],
      fallback: [],
    };
  },
};
export default config;
