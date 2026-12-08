import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  poweredByHeader: false,
  experimental: {
    authInterrupts: true,
  },
  images: {
    unoptimized: true,
  },
  transpilePackages: ["@nech/ui", "@nech/design-tokens", "@nech/contracts"],
};

export default nextConfig;
