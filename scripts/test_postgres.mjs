import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../backend/", import.meta.url));
const python = process.env.TEST_PYTHON || ".venv/bin/python";
const secret = () => randomBytes(32).toString("hex");
const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();

// Generate all credentials in memory and never accept a caller-supplied database.
const password = secret();
const id = execFileSync("docker", [
  "run", "--rm", "-d", "-e", "POSTGRES_PASSWORD", "--tmpfs", "/var/lib/postgresql/data",
  "-p", "127.0.0.1::5432", "postgres:16-alpine"
], { env: { ...process.env, POSTGRES_PASSWORD: password }, encoding: "utf8" }).trim();
let server;
try {
  const pgPort = docker("port", id, "5432/tcp").split(":").at(-1);
  assert.match(pgPort, /^\d+$/);
  const env = {
    PATH: process.env.PATH, HOME: process.env.HOME, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH,
    DATABASE_URL: "postgresql+psycopg://postgres:" + password + "@127.0.0.1:" + pgPort + "/postgres",
    AUTH_ENABLED: "true", AUTH_SECRET_KEY: secret(), AUTH_USERNAME: "staff@example.com",
    AUTH_PASSWORD: secret(), AUTH_ROLE: "approver"
  };
  for (let i = 0; i < 60; i++) {
    try {
      docker("exec", id, "pg_isready", "-U", "postgres", "-h", "127.0.0.1");
      break;
    } catch {
      await sleep(500);
    }
  }
  execFileSync("docker", ["exec", "-i", id, "psql", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], {
    input: readFileSync(new URL("../backend/migrations/001_init.sql", import.meta.url))
  });
  const socket = createServer().listen(0, "127.0.0.1");
  await once(socket, "listening");
  const port = socket.address().port;
  socket.close();
  const base = "http://127.0.0.1:" + port;
  server = spawn(python, ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(port)], {
    cwd, env, stdio: ["ignore", "ignore", "inherit"]
  });
  for (let i = 0; i < 120; i++) {
    if (server.exitCode !== null) throw new Error("Local API exited before startup");
    if (await fetch(base + "/health").catch(() => null)) break;
    await sleep(500);
  }
  assert.equal((await fetch(base + "/api/dashboard")).status, 401);
  const login = await fetch(base + "/api/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: env.AUTH_USERNAME, password: env.AUTH_PASSWORD })
  });
  assert.equal(login.status, 200);
  const headers = { Authorization: "Bearer " + (await login.json()).access_token };
  const request = async (path, init = {}, expected = 200) => {
    const result = await fetch(base + "/api/" + path, { ...init, headers: { ...headers, ...init.headers } });
    assert.equal(result.status, expected, path + ": HTTP " + result.status);
    return result;
  };
  assert.equal((await (await request("auth/me")).json()).user.role, "approver");
  await request("dashboard");
  const upload = new FormData();
  upload.set("file", new Blob(["sku,name,category,case_size,shelf_life_days\nA,Noodles,Food,12,30\n"]), "products.csv");
  await request("import/products", { method: "POST", body: upload });
  assert.equal((await (await request("import-history")).json()).rows[0].rows_imported, 1);
  assert.match(await (await request("exports/products.csv")).text(), /A,Noodles/);
  const decision = {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action_key: "A", status: "accepted", note: "Reviewed", expected_revision: null })
  };
  await request("action-reviews", decision);
  await request("action-reviews", decision, 409);
  assert.equal((await (await request("action-reviews")).json()).rows[0].status, "accepted");
  await request("dashboard");
  console.log("Local PostgreSQL smoke test passed: migrations, sign-in, dashboard, upload, history, export, approval, conflict.");
} finally {
  if (server && server.exitCode === null) server.kill("SIGTERM");
  docker("stop", "-t", "3", id);
}
