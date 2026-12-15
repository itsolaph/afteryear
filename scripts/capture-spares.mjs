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

// 1. Inspect App Store reviews & Qrevo / Bose Reddit already inside hero_4_live.json
const hero = JSON.parse(readFileSync(join(process.cwd(), "scripts", "probe-output", "hero_4_live.json"), "utf8"));
for (const [k, entry] of Object.entries(hero.skus)) {
  console.log(`\n=== ${k} APP STORE & REDDIT DETAILS ===`);
  for (const r of entry.runs) {
    if (r.silo === "app_store" && r.ok && Array.isArray(r.output)) {
      const items = r.output[0]?.items ?? [];
      console.log(`  AppStore (${r.output[0]?.title}, rating=${r.output[0]?.rating?.value}) reviews=${items.length}`);
      const low = items.filter((x) => (x.rating?.value ?? 5) <= 2);
      for (const rev of (low.length ? low : items).slice(0, 3)) {
        console.log(`    - ${rev.rating?.value}★ v${rev.version ?? "?"} (${rev.timestamp?.slice(0,10)}) "${rev.title}": ${(rev.review_text ?? "").replace(/\s+/g," ").slice(0,120)}`);
      }
    }
    if (k === "qc_ultra" && r.silo === "reddit" && r.ok) {
      for (const p of (r.output.posts ?? []).slice(0, 4)) {
        console.log(`    - r/${p.subreddit} ${p.title} | ${(p.selftext ?? "").replace(/\s+/g," ").slice(0,100)}`);
      }
    }
    if (k === "qrevo_s" && (r.silo === "ebay_parts" || r.silo === "ebay_working" || r.silo === "reddit") && r.ok) {
      if (r.silo === "reddit") {
        for (const p of (r.output.posts ?? []).slice(0, 4)) {
          console.log(`    - r/${p.subreddit} ${p.title} | ${(p.selftext ?? "").replace(/\s+/g," ").slice(0,100)}`);
        }
      } else {
        const items = r.output.data?.items ?? [];
        console.log(`    - ${r.silo} n=${items.length} sample: ${items.slice(0,3).map((x)=>`$${x.soldPrice}[${x.condition}] ${x.title?.slice(0,45)}`).join(" | ")}`);
      }
    }
  }
}

// 2. Grab real spare-part pricing via anyapi /alibaba.search (maxCost 0.01) + serpapi /amazon/search for Breville gasket
async function runCall(tag, provider, endpoint, input, maxCost) {
  const t0 = Date.now();
  const res = await fetch("https://api.monid.ai/v1/run", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ provider, endpoint, input, maxCost }),
  });
  let j = await res.json().catch(() => ({}));
  const runId = j.runId ?? j.id ?? "";
  if ((res.status === 202 || j.status === "QUEUED" || j.status === "RUNNING") && runId) {
    const deadline = Date.now() + 35_000;
    while (Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 1400));
      const p = await fetch(`https://api.monid.ai/v1/runs/${encodeURIComponent(runId)}`, {
        headers: { Authorization: `Bearer ${KEY}` },
      });
      j = await p.json().catch(() => ({}));
      if (["COMPLETED", "FAILED", "TIMED_OUT", "STOPPED"].includes(j.status)) break;
    }
  }
  const ms = Date.now() - t0;
  let costMicro = 0;
  if (j.cost?.value !== undefined) costMicro = j.cost.unit === "MICRO_DOLLAR" ? Math.round(j.cost.value) : Math.round(j.cost.value * 1_000_000);
  else if (j.billing?.reportedCost?.value !== undefined) costMicro = j.billing.reportedCost.unit === "MICRO_DOLLAR" ? Math.round(j.billing.reportedCost.value) : Math.round(j.billing.reportedCost.value * 1_000_000);
  console.log(`\n[SPARE ${tag}] ok=${j.status === "COMPLETED" && j.output != null} runId=${j.runId ?? runId} $${(costMicro/1e6).toFixed(5)} ${ms}ms`);
  console.log("  sample:", JSON.stringify(j.output).slice(0, 420));
  return { tag, provider, endpoint, runId: j.runId ?? runId, costMicroUsd: costMicro, latencyMs: ms, output: j.output };
}

const spares = await Promise.all([
  runCall("xm5_hinge", "anyapi", "/alibaba.search", { body: { query: "WH-1000XM5 replacement hinge swivel headband", limit: 8 } }, 0.012),
  runCall("qrevo_lidar", "anyapi", "/alibaba.search", { body: { query: "Roborock Qrevo LDS lidar motor water pump replacement", limit: 8 } }, 0.012),
  runCall("breville_gasket", "serpapi", "/amazon/search", { queryParams: { k: "Breville BES870XL silicone steam ring gasket solenoid valve" } }, 0.018),
]);
writeFileSync(join(process.cwd(), "scripts", "probe-output", "spares_live.json"), JSON.stringify(spares, null, 2));
