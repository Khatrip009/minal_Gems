import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      { protocol: "http", hostname: "files.minalgem.com", pathname: "/**" },
      { protocol: "https", hostname: "files.minalgem.com", pathname: "/**" },
      { protocol: "http", hostname: "localhost", port: "4900", pathname: "/**" },
      { protocol: "https", hostname: "ssfyymkktkjbptyjeafz.supabase.co", pathname: "/storage/v1/object/public/**" },
    ],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  typescript: {
    ignoreBuildErrors: true,
  },
};

export default nextConfig;