import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  images: {
    unoptimized: true,
  },
  transpilePackages: ["@nech/ui", "@nech/design-tokens", "@nech/contracts"],
};

export default nextConfig;
