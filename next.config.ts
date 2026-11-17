import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // better-sqlite3 is a native module — it must stay external to the server bundle.
  serverExternalPackages: ["better-sqlite3"],
  typescript: { ignoreBuildErrors: false },

  /**
   * `npm run dev:lan` serves the dev server to other devices on the network.
   * Next 16 refuses its dev-only requests (hot reload, dev assets) from any
   * host but localhost unless listed here. Private LAN ranges only; this has
   * no effect on `next start` (start:lan, demo:lan) or on Vercel.
   */
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],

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
  /**
   * Patient appointments were retired on 17 Nov 2026 (hospital feedback step
   * 2): the Appointments screens became the doctors' Calendar. An old link or
   * bookmark lands there instead of on a missing page.
   */
  async redirects() {
    return [
      { source: "/appointments", destination: "/calendar", permanent: false },
      { source: "/appointments/:path*", destination: "/calendar", permanent: false },
    ];
  },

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
};

export default nextConfig;
