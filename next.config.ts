import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Node-only libraries used by the API routes: load them from node_modules as they are
  serverExternalPackages: ["exceljs", "yazl"],
};

export default nextConfig;
