import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, unlinkSync } from "node:fs";
import { join } from "node:path";

const files = ["customers.csv", "inbound_shipments.csv", "inventory_lots.csv", "orders.csv", "products.csv"];

// Next loads .env files before evaluating next.config. npm prebuild does not.
export function syncDemoData(appDir, env) {
  const demo = env.NEXT_PUBLIC_DEMO_MODE === "true";
  if (demo && (env.NEXT_PUBLIC_APP_ENV || "demo").toLowerCase() !== "demo") {
    throw new Error("Demo data requires a demo environment.");
  }
  if (env.NEXT_PUBLIC_ENABLE_DEMO_LOGIN === "true" || env.NEXT_PUBLIC_DEMO_LOGIN_PASSWORD ||
      env.NEXT_PUBLIC_DEMO_LOGIN_USERNAME) {
    throw new Error("Public sign-in credentials are not supported. Use the isolated demo instead.");
  }
  const parent = join(appDir, "public", "sample_data");
  const target = join(parent, "ottogi_demo");
  const source = join(appDir, "..", "sample_data", "ottogi_demo");
  if (existsSync(parent) && (!lstatSync(parent).isDirectory() ||
      readdirSync(parent).some(name => name !== "ottogi_demo"))) {
    throw new Error("Unexpected content in public/sample_data. Review it before building.");
  }
  if (existsSync(target)) {
    if (!lstatSync(target).isDirectory()) throw new Error("Expected a generated demo directory.");
    const existing = readdirSync(target, { withFileTypes: true });
    if (existing.some(file => !file.isFile() || !files.includes(file.name))) {
      throw new Error("Unexpected files in the generated demo directory. Review them before building.");
    }
    if (!demo) for (const file of existing) unlinkSync(join(target, file.name));
  }
  if (!demo) return;
  mkdirSync(target, { recursive: true });
  for (const name of files) {
    if (!lstatSync(join(source, name)).isFile()) throw new Error(`Invalid demo file: ${name}`);
    copyFileSync(join(source, name), join(target, name));
  }
}
