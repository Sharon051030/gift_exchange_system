import type { NextConfig } from "next";

const scriptSource =
  process.env.NODE_ENV === "development"
    ? "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    : "script-src 'self' 'unsafe-inline'";

const nextConfig: NextConfig = {
  ...(process.env.BROWSER_TEST_BUILD_DIR
    ? { distDir: process.env.BROWSER_TEST_BUILD_DIR }
    : {}),
  // Public deployments always run the browser-only edition. A configured local
  // PostgreSQL installation can continue to run its existing server edition.
  env: {
    NEXT_PUBLIC_BROWSER_DATA_MODE:
      process.env.VERCEL ||
      process.env.DATA_MODE === "browser" ||
      !process.env.DATABASE_URL
        ? "true"
        : "false",
  },
  allowedDevOrigins: ["127.0.0.1"],
  poweredByHeader: false,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "X-Frame-Options", value: "DENY" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
          {
            key: "Content-Security-Policy",
            value: `default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; ${scriptSource}; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'`,
          },
        ],
      },
    ];
  },
};

export default nextConfig;
