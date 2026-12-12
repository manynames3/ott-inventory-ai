import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import { chromium } from "playwright";
import { verifyOnce } from "../../scripts/verify_live_frontend.mjs";

const root = resolve("out");
const headers = await readFile(join(root, "_headers"), "utf8");
const policy = headers.match(/Content-Security-Policy: (.+)/)[1];
const types = { ".webp": "image/webp", ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml", ".txt": "text/plain" };
const server = createServer(async (req, res) => {
  const path = new URL(req.url, "http://localhost").pathname;
  const file = resolve(root, "." + path, extname(path) ? "" : "index.html");
  try {
    if (!file.startsWith(root + sep)) throw new Error("Invalid path");
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] || "application/octet-stream", "Content-Security-Policy": policy });
    res.end(body);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const base = "http://127.0.0.1:" + server.address().port;
const api = process.env.EXPECTED_API_BASE_URL || "https://3eorxcthij.execute-api.us-west-2.amazonaws.com";
const upload = "https://ott-inventory-ai-mvp-636305658578-us-west-2-raw-imports.s3.us-west-2.amazonaws.com";
let browser;
try {
  console.log(await verifyOnce({
    FRONTEND_URL: base, EXPECTED_API_BASE_URL: api, EXPECTED_EXPORT_DIR: root,
    EXPECTED_AUTH_MODE: "cognito", EXPECTED_APP_ENV: "internal", EXPECTED_DEMO_LOGIN: "false"
  }));
  assert.equal((await fetch(base + "/sample_data/ottogi_demo/products.csv")).status, 404);
  browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", msg => {
    if (msg.type() === "error" && !msg.text().includes("Failed to load resource")) errors.push(msg.text());
  });
  let role = "approver";
  let saved;
  let uploaded = false;
  let committed = 0;
  let failReview = false;
  let empty = false;
  let failDashboard = false;
  const chart = {
    inventory_by_expiration_bucket: [
      { bucket: "expired", value: 10, quantity: 1 },
      { bucket: "0-30 days", value: 20, quantity: 2 },
      { bucket: "31-60 days", value: 30, quantity: 3 },
      { bucket: "61-90 days", value: 40, quantity: 4 }
    ],
    reorder_urgency: [],
    demand_trend_by_sku: [{ sku: "TEST-0", points: [{ label: "2026-05", value: 9 }, { label: "2026-06", value: 12 }] }]
  };
  const recommendations = Array.from({ length: 21 }, (_, i) => ({
    sku: "TEST-" + i, product_name: "Sample product " + i, status: "reorder now",
    recommended_order_qty: 12, estimated_order_value: 180, reorder_by_date: "2026-12-18"
  }));
  // Only the test browser receives fixtures. Never forward credentials or writes.
  await page.route("**/*", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.origin === base) return route.continue();
    const reply = (json, status = 200) => route.fulfill({ status, json, headers: { "Access-Control-Allow-Origin": base } });
    if (url.origin === upload && request.method() === "PUT") {
      uploaded = true;
      return reply({});
    }
    if (url.hostname.endsWith(".amazoncognito.com") && request.isNavigationRequest()) {
      return route.fulfill({ contentType: "text/html", body: "<p>Identity provider test</p>" });
    }
    if (url.origin !== api) return route.abort();
    switch (url.pathname) {
      case "/api/auth/me": return reply({ user: { username: "staff@example.com", role, can_approve_actions: role === "approver" } });
      case "/api/products": return reply({ rows: [{ sku: "TEST-0", name: "Sample product 0" }] });
      case "/api/customers": return reply({ rows: [] });
      case "/api/dashboard":
        if (failDashboard) return reply({ detail: "Dashboard unavailable" }, 503);
        return reply({
          kpis: { total_inventory_value: empty ? 0 : 100 },
          charts: empty ? { ...chart, inventory_by_expiration_bucket: [] } : chart,
          recommendations: empty ? [] : recommendations, fefo: [], waste_risk_alerts: []
        });
      case "/api/query": return reply({
        template: "reorder_queue", safe_query_mode: "approved", explanation: "Review pending orders.",
        columns: ["sku"], rows: [{ sku: "TEST-0" }]
      });
      case "/api/action-reviews":
        if (request.method() === "GET") {
          if (!url.searchParams.has("cursor")) return reply({ rows: [], next_cursor: "another::action+key" });
          if (url.searchParams.get("cursor") !== "another::action+key") return reply({}, 400);
          return reply({ rows: saved ? [saved] : [] });
        }
        if (failReview) return reply({ detail: "This review has changed." }, 409);
        saved = { ...request.postDataJSON(), revision: "saved", updated_by: "staff", updated_at_epoch: 1797000000 };
        return reply({ row: saved });
      case "/api/import/requirements": return reply({ upload_mode: "presigned_s3", csv_required_columns: { products: ["sku"] } });
      case "/api/import-history":
      case "/api/audit-events": return reply({ rows: [] });
      case "/api/uploads/presign": return reply({ bucket: "test", key: "test", upload_url: upload + "/test" });
      case "/api/import-preview": return reply({
        entity: "products", filename: "products.csv", key: "test", bucket: "test", row_count_estimate: 1,
        detected_columns: ["identifier"], required_columns: ["sku"], suggested_mapping: {}, sample_rows: [{ identifier: "A" }],
        validation: { missing_mappings: ["sku"], sample_errors: ["Missing SKU"] }
      });
      case "/api/imports/commit":
        if (!uploaded || request.postDataJSON().mapping.sku !== "identifier") return reply({}, 400);
        committed++;
        return reply({ bucket: "test", key: "queued" });
      case "/api/import-status": return reply({ status: "imported", rows_imported: 1, message: "Import complete." });
      default: return reply({}, 404);
    }
  });

  async function checkLayout(name, width) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.evaluate(() => document.fonts.ready);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    assert.ok(overflow < 2, name + " overflows by " + overflow + "px at " + width);
    if (process.env.SCREENSHOT_DIR) {
      await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name + "-" + width + ".png") });
    }
  }
  await page.goto(base + "/actions/?from=review");
  await page.waitForURL(url => url.pathname.startsWith("/login") && url.searchParams.get("next") === "/actions/?from=review");
  await page.getByLabel("Work email", { exact: true }).waitFor();
  assert.equal(await page.locator("form").getAttribute("method"), "post");
  assert.equal(await page.locator('form input[name]').count(), 0);
  for (const width of [320, 390, 768, 1440]) await checkLayout("login", width);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Enter your work email.").waitFor();
  assert.equal(await page.evaluate(() => document.activeElement.id), "username");
  await page.getByRole("button", { name: "Show password" }).click();
  assert.equal(await page.locator("#password").getAttribute("type"), "text");
  assert.ok(await page.locator('img[src$="harbor.webp"]').evaluate(el => el.naturalWidth > 0));
  for (const [name, path] of [["Forgot password?", "/forgotPassword"], ["Company sign-in", "/oauth2/authorize"]]) {
    await page.getByRole("button", { name }).click();
    await page.waitForURL(url => url.pathname === path);
    const url = new URL(page.url());
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    assert.ok(url.searchParams.get("state"));
    assert.ok(url.searchParams.get("code_challenge"));
    await page.goto(base + "/login/");
  }
  await page.evaluate(() => localStorage.setItem("stocksense_access_token", "test-session"));
  await page.goto(base);
  await page.getByRole("heading", { name: "Inventory overview" }).waitFor();
  await page.getByText("50% of inventory").waitFor();
  const detail = page.locator("#selected-action");
  await detail.getByText("Monthly demand").waitFor();
  await page.getByRole("button", { name: "Urgent 0" }).click();
  await page.getByText("No actions at this priority.").waitFor();
  assert.equal(await detail.count(), 0);
  await page.getByRole("button", { name: "High 21" }).click();
  for (const width of [1440, 1024, 768, 390, 320]) await checkLayout("overview", width);
  const second = page.locator('button[aria-controls="selected-action"]').nth(1);
  await second.click();
  await detail.getByText("Sample product 1").waitFor();
  await page.waitForFunction(() => document.activeElement.id === "selected-action");
  await detail.getByRole("button", { name: "Back to actions" }).click();
  assert.ok(await second.evaluate(el => el === document.activeElement));
  await detail.getByRole("link", { name: "Review recommendation" }).click();
  await page.locator(".planner-review-card.highlight").getByText("TEST-1", { exact: true }).waitFor();
  await page.waitForFunction(() => document.activeElement.matches(".planner-review-card.highlight"));
  await page.goto(base);
  const exportReport = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export report" }).click();
  assert.match(await readFile(await (await exportReport).path(), "utf8"), /21 priority actions/);
  await page.getByRole("button", { name: "Open account menu" }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".global-search-trigger").click();
  await page.getByRole("dialog").getByRole("textbox").fill("TEST-0");
  await page.getByRole("dialog").getByText("TEST-0").waitFor();
  await page.keyboard.press("Escape");
  await page.locator("main").getByRole("link", { name: "Ask StockSense", exact: true }).click();
  await page.getByRole("button", { name: /Which inventory expires/ }).click();
  await page.getByRole("button", { name: "Ask StockSense" }).click();
  await page.getByText("Review pending orders.").waitFor();
  failDashboard = true;
  empty = true;
  await page.goto(base);
  await page.getByRole("button", { name: "Try again" }).waitFor();
  failDashboard = false;
  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByText("No inventory actions to review.").waitFor();
  empty = false;
  await page.goto(base + "/actions/");
  const first = page.locator(".planner-review-card").first();
  await first.waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.locator(".sidebar nav a").last().focus();
  await page.keyboard.press("Tab");
  assert.ok(await page.locator(".global-search-trigger").evaluate(el => el === document.activeElement));
  for (const width of [1440, 768, 390]) await checkLayout("actions", width);
  const menu = page.getByRole("button", { name: "Open navigation" });
  assert.ok(await page.locator(".sidebar").isHidden());
  await menu.click();
  await page.locator(".sidebar").waitFor();
  await page.keyboard.press("Escape");
  await page.locator(".sidebar").waitFor({ state: "hidden" });
  assert.ok(await menu.evaluate(el => el === document.activeElement));
  await page.getByLabel("Search actions").fill("TEST-20");
  assert.equal(await page.locator(".planner-review-card").count(), 1);
  await page.getByLabel("Review status").selectOption("accepted");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.getByRole("button", { name: /Show more actions/ }).click();
  assert.equal(await page.locator(".planner-review-card").count(), 21);
  await first.getByText("Dismiss", { exact: true }).click();
  await first.getByRole("alert").waitFor();
  await first.locator("textarea").fill("=1+2");
  await first.getByRole("button", { name: "Approve" }).click();
  await first.getByText(/workspace review record is saved/).waitFor();
  assert.equal(saved.status, "accepted");
  assert.equal(saved.note, "=1+2");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export queue CSV" }).click();
  assert.match(await readFile(await (await download).path(), "utf8"), /approved,'=1\+2,/);
  failReview = true;
  await first.getByText("Reopen").click();
  await first.getByRole("alert").waitFor();
  assert.equal(saved.status, "accepted");
  role = "viewer";
  await page.reload();
  await page.getByText(/Current role: viewer/).waitFor();
  await first.getByText("approved", { exact: true }).waitFor();
  assert.ok(await first.locator("textarea").isDisabled());
  await page.goto(base + "/imports/");
  await page.getByText(/Read-only access/).waitFor();
  const file = page.locator("#import-file-products");
  assert.ok(await file.isDisabled());
  role = "planner";
  await page.reload();
  await page.waitForSelector("#import-file-products:enabled");
  await file.setInputFiles({ name: "products.csv", mimeType: "text/csv", buffer: Buffer.from("identifier\nA\n") });
  await page.getByRole("button", { name: "Preview file" }).click();
  await page.locator(".mapping-grid select").selectOption("identifier");
  await checkLayout("imports", 390);
  await page.getByRole("button", { name: "Approve import" }).click();
  await page.getByText(/Imported 1 row\./).first().waitFor();
  assert.equal(committed, 1);
  assert.ok(await page.getByRole("button", { name: "Preview file" }).isDisabled());
  assert.deepEqual(errors, []);
  console.log("Browser checks passed: session, recovery, keyboard, responsive layout, metrics, selection, reports, search, query, retry, queue, CSV, conflict, viewer, import.");
} finally {
  await browser?.close();
  server.close();
}
