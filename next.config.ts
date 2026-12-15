import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Build-time artifacts are read from disk by server components and API routes.
  outputFileTracingIncludes: { "/**": ["./data/artifacts/**"] },
  poweredByHeader: false,
};

export default nextConfig;
