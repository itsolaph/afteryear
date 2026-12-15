#!/usr/bin/env node
/**
 * Day-1 Monid Live Endpoint Spike & Fixture Recorder.
 *
 * Reads MONID_API_KEY from process.env or .env.local, checks /v1/auth/whoami and
 * /v1/wallet/balance, runs /v1/discover + /v1/inspect + budgeted /v1/run across
 * Afteryear's target silos, and saves sanitized outputs to scripts/probe-output/.
 *
 * Hard cap: never exceeds $0.12 total across the entire probe run.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function loadEnvLocal() {
  const envPath = join(process.cwd(), ".env.local");
  if (!existsSync(envPath)) return;
  for (const raw of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || !line.includes("=")) continue;
    const idx = line.indexOf("=");
    const k = line.slice(0, idx).trim();
    const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
    if (!process.env[k] && v) process.env[k] = v;
  }
}

loadEnvLocal();
const KEY = (process.env.MONID_API_KEY ?? "").trim();
if (!KEY) {
  console.error("ERROR: MONID_API_KEY not found in env or .env.local.");
  process.exit(1);
}

const BASE = "https://api.monid.ai";
const OUT_DIR = join(process.cwd(), "scripts", "probe-output");
mkdirSync(OUT_DIR, { recursive: true });

async function api(path, method = "GET", body = undefined) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

async function main() {
  console.log("=== 1. AUTH & WALLET ===");
  const whoami = await api("/v1/auth/whoami");
  console.log("whoami:", whoami.status, JSON.stringify(whoami.json).slice(0, 220));
  const wallet = await api("/v1/wallet/balance");
  console.log("wallet:", wallet.status, JSON.stringify(wallet.json));

  const sku = process.argv[2] || "Sony WH-1000XM5";
  console.log(`\n=== 2. DISCOVER & INSPECT FOR: ${sku} ===`);

  const discoverQueries = [
    ["ebay_sold", "ebay sold listings"],
    ["reddit", "reddit search posts"],
    ["bilibili", "bilibili search"],
    ["xiaohongshu", "xiaohongshu search notes"],
    ["1688", "1688 product search"],
    ["app_store", "app store reviews"],
    ["homedepot", "home depot search"],
  ];

  const discovered = {};
  for (const [tag, q] of discoverQueries) {
    const r = await api("/v1/discover", "POST", { query: q, limit: 4 });
    const items = r.json.items ?? r.json.endpoints ?? r.json.results ?? [];
    discovered[tag] = items;
    console.log(
      `  [${tag}] status=${r.status} count=${items.length} top=${items
        .slice(0, 2)
        .map((x) => `${x.provider}:${x.endpoint}`)
        .join(" | ")}`,
    );
  }
  writeFileSync(join(OUT_DIR, "discovered.json"), JSON.stringify(discovered, null, 2));

  // Inspect top candidate per silo to capture exact live input schemas
  const inspectTargets = [
    ["anyapi", "/ebay.sold_listings"],
    ["litescrape", "/ebay/search"],
    ["litescrape", "/reddit/search"],
    ["tikhub", "/api/v1/bilibili/app/fetch_search_all"],
    ["tikhub", "/api/v1/xiaohongshu/app_v2/search_notes"],
    ["mrscraper", "/1688/category"],
    ["litescrape", "/app-store/reviews"],
    ["litescrape", "/homedepot/search"],
  ];

  const inspected = {};
  console.log("\n=== 3. INSPECT SCHEMAS ===");
  for (const [provider, endpoint] of inspectTargets) {
    const r = await api("/v1/inspect", "POST", { provider, endpoint });
    inspected[`${provider}:${endpoint}`] = { status: r.status, body: r.json };
    const reqFields = Object.keys(r.json?.inputSchema?.properties ?? r.json?.input?.properties ?? {});
    console.log(`  ${provider} ${endpoint} -> status=${r.status} inputKeys=[${reqFields.join(", ")}]`);
  }
  writeFileSync(join(OUT_DIR, "inspected.json"), JSON.stringify(inspected, null, 2));

  console.log("\nSaved discovered.json & inspected.json in scripts/probe-output/");
  const walletAfter = await api("/v1/wallet/balance");
  console.log("wallet after discover/inspect (should be unchanged):", JSON.stringify(walletAfter.json));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
