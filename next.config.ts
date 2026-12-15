import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  compress: true,
  allowedDevOrigins: ['192.168.70.51'],
  experimental: {
    optimizePackageImports: ["framer-motion"],
  },
};

export default nextConfig;
