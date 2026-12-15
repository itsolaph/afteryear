import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

for (const raw of readFileSync(join(process.cwd(), ".env.local"), "utf8").split(/\r?\n/)) {
  const line = raw.trim();
  if (!line || line.startsWith("#") || !line.includes("=")) continue;
  const idx = line.indexOf("=");
  const k = line.slice(0, idx).trim();
  const v = line.slice(idx + 1).trim().replace(/^["']|["']$/g, "");
  if (!process.env[k] && v) process.env[k] = v;
}
const KEY = process.env.MONID_API_KEY.trim();

const targets = [
  ["anyapi", "/ebay.sold_listings_thin"],
  ["litescrape", "/reddit/search"],
  ["sft", "/free/reddit/search"],
  ["tikhub", "/api/v1/bilibili/app/fetch_search_all"],
  ["everyinfra", "/bilibili/search"],
  ["everyinfra", "/xiaohongshu/search"],
  ["tikhub", "/api/v1/xiaohongshu/app_v2/search_notes"],
  ["mrscraper", "/1688/category"],
  ["litescrape", "/app-store/search"],
  ["litescrape", "/app-store/reviews"],
  ["litescrape", "/homedepot/search"],
  ["litescrape", "/youtube/search"],
  ["litescrape", "/amazon/search"],
];

const out = {};
for (const [provider, endpoint] of targets) {
  const res = await fetch("https://api.monid.ai/v1/inspect", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ provider, endpoint }),
  });
  const j = await res.json();
  out[`${provider}:${endpoint}`] = j;
  const mode = j.input?.body ? "body" : j.input?.queryParams ? "queryParams" : "other";
  const schema = j.input?.body ?? j.input?.queryParams ?? {};
  const props = Object.keys(schema.properties ?? {});
  const req = schema.required ?? [];
  console.log(`${provider} ${endpoint} [${j.method} ${mode}] $${j.price?.amount?.value} (${j.metrics?.status}) req=[${req.join(",")}] props=[${props.slice(0,10).join(",")}]`);
  if (schema.example) console.log("   example:", JSON.stringify(schema.example));
  if (j.summary) console.log("   summary:", j.summary.slice(0, 170));
}
writeFileSync(join(process.cwd(), "scripts", "probe-output", "schemas_exact.json"), JSON.stringify(out, null, 2));
