import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  transpilePackages: ["@nech/contracts", "@nech/ui", "@nech/design-tokens"],
  async rewrites() {
    return {
      beforeFiles: [
        {
          source: "/",
          has: [{ type: "host", value: "docs.nech.ai" }],
          destination: "/docs",
        },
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
