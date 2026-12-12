import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

export const routes = ["/", "/login/", "/users/", "/actions/", "/imports/", "/query/", "/reports/",
  "/admin/", "/audit/", "/customers/", "/landing/", "/onboarding/", "/sales/", "/security/", "/sku/", "/status/", "/validation/"];

async function fetchText(url, script = false) {
  try {
    const response = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(15000), redirect: "error" });
    if (!response.ok) throw new Error("HTTP " + response.status);
    const mime = response.headers.get("content-type") || "";
    const text = await response.text();
    if (!text.trim()) throw new Error("empty response");
    if (script && (!/^(application|text)\/(java|ecma)script\b/i.test(mime) || /^\s*</.test(text))) {
      throw new Error("expected JavaScript, received " + mime);
    }
    if (!script && !/^text\/html\b/i.test(mime)) throw new Error("expected HTML");
    return text;
  } catch (error) {
    throw new Error("Failed to fetch " + (script ? "JavaScript bundle " : "page ") + url + ": " + error.message);
  }
}

function scripts(html, url) {
  const urls = [...html.matchAll(/<script\b[^>]*?\ssrc\s*=\s*["']([^"']+)["']/gi)].map(match => {
    const src = new URL(match[1].replaceAll("&amp;", "&"), url);
    if (src.origin !== url.origin) throw new Error("Unexpected script origin at " + url);
    return src.href;
  });
  if (!urls.length) throw new Error("No JavaScript bundles found at " + url);
  return [...new Set(urls)].sort();
}

export async function verifyOnce(env) {
  const base = new URL(env.FRONTEND_URL || "https://otokistocksense.pages.dev");
  const pages = await Promise.all(routes.map(async route => {
    const url = new URL(route, base);
    const html = await fetchText(url);
    const urls = scripts(html, url);
    if (env.EXPECTED_EXPORT_DIR) {
      const local = await readFile(join(env.EXPECTED_EXPORT_DIR, route, "index.html"), "utf8");
      if (urls.join("\n") !== scripts(local, url).join("\n")) throw new Error("Stale or mismatched build at " + url);
    }
    for (const [key, value] of [["auth", env.EXPECTED_AUTH_MODE], ["env", env.EXPECTED_APP_ENV], ["demo", env.EXPECTED_DEMO_LOGIN]]) {
      if (value && !html.includes('<meta name="stocksense-' + key + '" content="' + value + '"')) {
        throw new Error("Unexpected " + key + " configuration at " + url);
      }
    }
    if (route === "/login/" && env.EXPECTED_DEMO_LOGIN === "false") {
      const fields = (html.match(/<input\b[^>]*>/gi) || []).filter(tag => /\stype=["'](?:email|password)["']/i.test(tag));
      if (fields.length !== 2 || fields.some(tag => /\svalue\s*=\s*(?:"[^"]+"|'[^']+'|[^\s"'>]+)/i.test(tag)) ||
          /Use demo login|Demo credentials are prefilled/i.test(html)) {
        throw new Error("Expected empty workspace sign-in fields at " + url);
      }
    }
    return urls;
  }));
  const urls = [...new Set(pages.flat())];
  const bundles = await Promise.all(urls.map(url => fetchText(url, true)));
  if (env.EXPECTED_API_BASE_URL && !bundles.some(text => text.includes(env.EXPECTED_API_BASE_URL))) {
    throw new Error("Expected API base URL missing from frontend scripts");
  }
  if (!bundles.some(text => text.includes("Login required") || text.includes('startsWith("/login")'))) {
    throw new Error("Client login guard missing");
  }
  return { frontendUrl: base.origin, pagesChecked: pages.length, scriptsChecked: urls.length, ok: true };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const attempts = Number(process.env.VERIFY_RETRIES || 6);
  if (!Number.isSafeInteger(attempts) || attempts < 1) throw new Error("Invalid VERIFY_RETRIES");
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      console.log(JSON.stringify({ ...await verifyOnce(process.env), attempts: attempt }));
      break;
    } catch (error) {
      if (attempt === attempts) throw error;
      console.warn("Verification attempt " + attempt + ": " + error.message);
      await sleep(Number(process.env.VERIFY_RETRY_DELAY_MS || 5000));
    }
  }
}
