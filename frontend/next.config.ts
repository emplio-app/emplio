import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
  devIndicators: false,
  // pages that are gone: old links and saved tabs land where their work is now
  redirects: async () => [
    { source: "/today", destination: "/home", permanent: false },
    { source: "/projects", destination: "/clients", permanent: false },
    { source: "/services", destination: "/knowledge", permanent: false },
    { source: "/processes/:path*", destination: "/home", permanent: false },
  ],
};

export default nextConfig;
