import { readFileSync, writeFileSync } from "node:fs";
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

async function runCall(provider, endpoint, input, maxCost) {
  const t0 = Date.now();
  const res = await fetch("https://api.monid.ai/v1/run", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ provider, endpoint, input, maxCost }),
  });
  let j = await res.json().catch(() => ({}));
  const runId = j.runId ?? j.id ?? "";
  if ((res.status === 202 || j.status === "QUEUED" || j.status === "RUNNING") && runId) {
    const deadline = Date.now() + 40_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1500));
      const p = await fetch(`https://api.monid.ai/v1/runs/${encodeURIComponent(runId)}`, {
        headers: { Authorization: `Bearer ${KEY}` },
      });
      j = await p.json().catch(() => ({}));
      if (["COMPLETED", "FAILED", "TIMED_OUT", "STOPPED"].includes(j.status)) break;
    }
  }
  const ms = Date.now() - t0;
  const provHttp = j.providerResponse?.httpStatus ?? res.status;
  const ok = res.ok && provHttp < 400 && j.status === "COMPLETED" && j.output != null;
  let costMicro = 0;
  if (j.cost?.value !== undefined) {
    costMicro = j.cost.unit === "MICRO_DOLLAR" ? Math.round(j.cost.value) : Math.round(j.cost.value * 1_000_000);
  } else if (j.billing?.reportedCost?.value !== undefined) {
    const rc = j.billing.reportedCost;
    costMicro = rc.unit === "MICRO_DOLLAR" ? Math.round(rc.value) : Math.round(rc.value * 1_000_000);
  }
  return { ok, provider, endpoint, runId: j.runId ?? runId, status: j.status, httpStatus: provHttp, costMicroUsd: costMicro, latencyMs: ms, output: j.output, error: ok ? undefined : (j.message ?? j.providerResponse?.error ?? j.status) };
}

const skus = [
  {
    key: "xm5",
    sku: "Sony WH-1000XM5",
    calls: [
      ["ebay_parts", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Sony WH-1000XM5 parts broken", maxPrice: 130, limit: 25, sort: "ended_recently", route: "badger" } }, 0.005],
      ["ebay_working", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Sony WH-1000XM5 headphones", condition: "used", minPrice: 110, maxPrice: 320, limit: 25, sort: "ended_recently", route: "badger" } }, 0.005],
      ["reddit", "scrapecreators", "/reddit/search", { queryParams: { query: "WH-1000XM5 hinge broken", sort: "relevance", timeframe: "all" } }, 0.003],
      ["bilibili", "everyinfra", "/bilibili/search", { body: { keyword: "WH-1000XM5 拆解 转轴 断", limit: 6 } }, 0.003],
      ["xiaohongshu", "everyinfra", "/xiaohongshu/search", { body: { keyword: "WH-1000XM5 断轴 维修" } }, 0.008],
      ["spare_alibaba", "anyapi", "/alibaba.search", { body: { query: "Sony WH-1000XM5 replacement hinge headband", limit: 8 } }, 0.002],
      ["spare_ebay", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Sony WH-1000XM5 replacement hinge slider", maxPrice: 45, limit: 12, sort: "ended_recently", route: "badger" } }, 0.005],
      ["app_store", "dataforseo", "/app-store/app-reviews", { body: { app_id: "1168502924", location_code: 2840, language_code: "en", depth: 20, sort_by: "most_recent" } }, 0.003],
    ],
  },
  {
    key: "qc_ultra",
    sku: "Bose QuietComfort Ultra",
    calls: [
      ["ebay_parts", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Bose QuietComfort Ultra headphones parts broken", maxPrice: 160, limit: 20, sort: "ended_recently", route: "badger" } }, 0.005],
      ["ebay_working", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Bose QuietComfort Ultra headphones", condition: "used", minPrice: 140, maxPrice: 380, limit: 20, sort: "ended_recently", route: "badger" } }, 0.005],
      ["reddit", "scrapecreators", "/reddit/search", { queryParams: { query: "Bose QuietComfort Ultra broken OR issue OR earpads", sort: "relevance", timeframe: "all" } }, 0.003],
      ["bilibili", "everyinfra", "/bilibili/search", { body: { keyword: "Bose QC Ultra 拆解 维修", limit: 6 } }, 0.003],
      ["spare_ebay", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Bose QuietComfort Ultra replacement ear pads cushion", maxPrice: 40, limit: 12, sort: "ended_recently", route: "badger" } }, 0.005],
      ["app_store", "dataforseo", "/app-store/app-reviews", { body: { app_id: "1364986984", location_code: 2840, language_code: "en", depth: 20, sort_by: "most_recent" } }, 0.003],
    ],
  },
  {
    key: "qrevo_s",
    sku: "Roborock Qrevo S",
    calls: [
      ["ebay_parts", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Roborock Qrevo parts broken", maxPrice: 280, limit: 20, sort: "ended_recently", route: "badger" } }, 0.005],
      ["ebay_working", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Roborock Qrevo", condition: "used", minPrice: 200, maxPrice: 700, limit: 20, sort: "ended_recently", route: "badger" } }, 0.005],
      ["reddit", "scrapecreators", "/reddit/search", { queryParams: { query: "Roborock Qrevo error OR pump OR lidar OR broken", sort: "relevance", timeframe: "all" } }, 0.003],
      ["bilibili", "everyinfra", "/bilibili/search", { body: { keyword: "石头 P10 Qrevo 拆解 维修 激光雷达", limit: 6 } }, 0.003],
      ["xiaohongshu", "everyinfra", "/xiaohongshu/search", { body: { keyword: "石头扫地机器人 维修 泵 激光" } }, 0.008],
      ["spare_alibaba", "anyapi", "/alibaba.search", { body: { query: "Roborock Qrevo lidar sensor motor water pump replacement", limit: 8 } }, 0.002],
      ["app_store", "dataforseo", "/app-store/app-reviews", { body: { app_id: "1462875428", location_code: 2840, language_code: "en", depth: 20, sort_by: "most_recent" } }, 0.003],
    ],
  },
  {
    key: "breville_bes870",
    sku: "Breville Barista Express",
    calls: [
      ["ebay_parts", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Breville Barista Express BES870XL parts broken", maxPrice: 300, limit: 20, sort: "ended_recently", route: "badger" } }, 0.005],
      ["ebay_working", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Breville Barista Express BES870XL", condition: "used", minPrice: 220, maxPrice: 650, limit: 20, sort: "ended_recently", route: "badger" } }, 0.005],
      ["reddit", "scrapecreators", "/reddit/search", { queryParams: { query: "Breville Barista Express solenoid OR pump OR gasket repair", sort: "relevance", timeframe: "all" } }, 0.003],
      ["spare_ebay", "anyapi", "/ebay.sold_listings_thin", { body: { query: "Breville BES870XL solenoid valve OR group head gasket", maxPrice: 60, limit: 15, sort: "ended_recently", route: "badger" } }, 0.005],
      ["spare_retail", "serpapi", "/home-depot/search", { queryParams: { q: "Breville Barista Express gasket filter" } }, 0.018],
    ],
  },
];

const captured = { capturedAt: new Date().toISOString(), skus: {} };
for (const entry of skus) {
  console.log(`\n=== CAPTURING: ${entry.sku} ===`);
  const resList = await Promise.all(
    entry.calls.map(async ([silo, prov, ep, inp, mc]) => {
      const r = await runCall(prov, ep, inp, mc);
      console.log(`  [${silo}] ok=${r.ok} ${prov}:${ep} runId=${r.runId} $${(r.costMicroUsd / 1e6).toFixed(5)} ${r.latencyMs}ms ${r.error ?? ""}`);
      return { silo, ...r };
    }),
  );
  captured.skus[entry.key] = { sku: entry.sku, runs: resList };
}

writeFileSync(join(process.cwd(), "scripts", "probe-output", "hero_4_live.json"), JSON.stringify(captured, null, 2));
const wal = await (await fetch("https://api.monid.ai/v1/wallet/balance", { headers: { Authorization: `Bearer ${KEY}` } })).json();
console.log("\n=== FINAL WALLET ===", JSON.stringify(wal));
