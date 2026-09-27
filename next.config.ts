import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native module — it must stay external to the server bundle.
  serverExternalPackages: ["better-sqlite3"],
  eslint: { ignoreDuringBuilds: true },
  typescript: { ignoreBuildErrors: false },

  /**
   * The migration SQL is read from disk at runtime, so Next's file tracing
   * cannot infer it from imports. Without this the schema silently fails to
   * create on a serverless host and every page 500s on first request.
   */
  outputFileTracingIncludes: {
    "/**": ["./drizzle/**/*"],
  },

  /**
   * The demo database lives in ./data, inside the project the dev watcher
   * watches. Every page that writes a row touches demo.db and its WAL, which
   * otherwise triggers a full dev rebuild — the app rebuilt continuously while
   * anyone used it, and a rebuild landing mid-navigation swallows the click.
   * The database is data, never a module: nothing here should ever watch it.
   */
  webpack: (config, { dev }) => {
    if (dev) {
      config.watchOptions = {
        ...config.watchOptions,
        ignored: ["**/node_modules/**", "**/.git/**", "**/data/**", "**/tests/.artifacts/**"],
      };
    }
    return config;
  },
};

export default nextConfig;
