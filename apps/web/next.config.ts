import type { NextConfig } from "next";

const config: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  transpilePackages: ["@nech/ui", "@nech/design-tokens"],
};
export default config;
