import { readFileSync } from "node:fs";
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
  ["scrapecreators", "/reddit/search"],
  ["dataforseo", "/app-store/app-reviews"],
  ["everyinfra", "/app_store/reviews"],
  ["dataforseo", "/google-play/app-reviews"],
  ["anyapi", "/alibaba.search"],
  ["serpapi", "/home-depot/search"],
  ["serpapi", "/amazon/search"],
  ["everyinfra", "/alibaba1688/search"],
];

for (const [provider, endpoint] of targets) {
  const res = await fetch("https://api.monid.ai/v1/inspect", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ provider, endpoint }),
  });
  const j = await res.json();
  const mode = j.input?.body ? "body" : j.input?.queryParams ? "queryParams" : "other";
  const schema = j.input?.body ?? j.input?.queryParams ?? {};
  const props = Object.keys(schema.properties ?? {});
  const req = schema.required ?? [];
  console.log(`${provider} ${endpoint} [${j.method} ${mode}] $${j.price?.amount?.value} (${j.metrics?.status}) req=[${req.join(",")}] props=[${props.slice(0,8).join(",")}]`);
}
