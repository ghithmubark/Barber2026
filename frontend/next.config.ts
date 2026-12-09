import type { NextConfig } from "next";

const isDevServer =
  process.env.NODE_ENV === "development" ||
  process.argv.includes("dev") ||
  process.env.NEXT_DIST_DIR === "dev";

const nextConfig: NextConfig = {
  output: "export",
  distDir: isDevServer ? ".next-dev" : "dist",
  allowedDevOrigins: ["localhost", "127.0.0.1"],
};

export default nextConfig;
