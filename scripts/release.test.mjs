import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { syncDemoData } from "../frontend/sync-demo-data.mjs";
import { verifyOnce } from "./verify_live_frontend.mjs";

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), "release-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test("production never publishes the demo dataset or silently deletes unknown files", t => {
  const root = workspace(t);
  const app = join(root, "frontend");
  const source = join(root, "sample_data/ottogi_demo");
  const target = join(app, "public/sample_data/ottogi_demo");
  mkdirSync(source, { recursive: true });
  for (const name of ["customers", "inbound_shipments", "inventory_lots", "orders", "products", "unexpected"]) {
    writeFileSync(join(source, name + ".csv"), "id");
  }
  const demo = { NEXT_PUBLIC_DEMO_MODE: "true" };
  assert.throws(() => syncDemoData(app, { ...demo, NEXT_PUBLIC_APP_ENV: "internal" }));
  assert.throws(() => syncDemoData(app, { NEXT_PUBLIC_ENABLE_DEMO_LOGIN: "true" }));
  syncDemoData(app, demo);
  assert.equal(readdirSync(target).length, 5);
  syncDemoData(app, {});
  assert.deepEqual(readdirSync(target), []);
  writeFileSync(join(target, "other.csv"), "id");
  assert.throws(() => syncDemoData(app, {}));
  assert.deepEqual(readdirSync(target), ["other.csv"]);
});

test("all pages and all referenced bundles must pass verification", async t => {
  let mode = "valid";
  const server = createServer((req, res) => {
    if (req.url === "/ok.js") {
      res.writeHead(200, { "Content-Type": "text/javascript" }).end('console.log("Login required")');
    } else if (req.url === "/second.js?v=1") {
      if (mode === "missing") return res.writeHead(404).end();
      res.writeHead(200, { "Content-Type": "application/javascript" });
      res.end(mode === "html" ? "<html>Fallback</html>" : mode === "empty" ? "" : "void 0;");
    } else {
      const login = '<input value="" type="email"><input value="' + (mode === "prefill" ? "x" : "") + '" type="password">';
      const scripts = '<script src="/ok.js"></script>' +
        (req.url === "/users/" ? "<script src='/second.js?v=1'></script>" : "");
      res.writeHead(200, { "Content-Type": "text/html" }).end(
        '<meta name="stocksense-demo" content="false"/>' + login + scripts
      );
    }
  });
  await new Promise(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const env = { FRONTEND_URL: "http://127.0.0.1:" + server.address().port, EXPECTED_DEMO_LOGIN: "false" };
  assert.equal((await verifyOnce(env)).scriptsChecked, 2);
  for (mode of ["missing", "html", "empty"]) {
    await assert.rejects(verifyOnce(env), /JavaScript bundle .*second\.js\?v=1/);
  }
  mode = "prefill";
  await assert.rejects(verifyOnce(env), /empty workspace sign-in/);
  mode = "valid";
  const dir = workspace(t);
  for (const route of ["", "login", "users", "actions", "imports", "query", "reports"]) {
    mkdirSync(join(dir, route), { recursive: true });
    writeFileSync(join(dir, route, "index.html"), '<script src="/new.js"></script>');
  }
  await assert.rejects(verifyOnce({ ...env, EXPECTED_EXPORT_DIR: dir }), /Stale or mismatched/);
});
