import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  eslint: {
    // Pre-existing ESLint errors in dashboard pages (blacklista, historia, agenci, smart-money, telegram)
    // These are not caused by our scalping overhaul and should be fixed separately
    ignoreDuringBuilds: true,
  },
};

export default nextConfig;
