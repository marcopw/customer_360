import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // DuckDB is a native module: keep it out of the bundle and ship its binary with the server functions.
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // Build-time artifacts (JSON and the DuckDB file) are read from disk by server components and API routes.
  outputFileTracingIncludes: {
    "/**": ["./data/artifacts/**"],
    "/api/**": ["./node_modules/@duckdb/node-bindings*/**"],
    "/models": ["./node_modules/@duckdb/node-bindings*/**"],
    "/sql": ["./node_modules/@duckdb/node-bindings*/**"],
  },
  poweredByHeader: false,
};

export default nextConfig;
