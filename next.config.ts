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
   * Defence-in-depth headers on every response. The app never frames itself,
   * so no other site may frame it (clickjacking); links out do not carry the
   * full URL; browsers do not guess content types. A full Content-Security-
   * Policy is left out on purpose: Next's inline scripts would need nonces.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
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
