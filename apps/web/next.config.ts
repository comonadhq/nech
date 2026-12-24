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
        source: "/start",
        has: [{ type: "host", value: "docs.nech.ai" }],
        destination: "https://nech.ai/start",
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
        source: "/status",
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
