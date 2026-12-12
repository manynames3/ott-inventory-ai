import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { syncDemoData } from "./sync-demo-data.mjs";

const appDir = dirname(fileURLToPath(import.meta.url));
syncDemoData(appDir, process.env);

/** @type {import('next').NextConfig} */
const nextConfig = {
  output: "export",
  outputFileTracingRoot: appDir,
  trailingSlash: true
};

export default nextConfig;
