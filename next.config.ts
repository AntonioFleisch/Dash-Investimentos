import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  agentRules: false,
  devIndicators: { position: "bottom-right" },
  experimental: { agentUpgrade: false },
};

export default nextConfig;
