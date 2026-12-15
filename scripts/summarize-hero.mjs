import { readFileSync } from "node:fs";
import { join } from "node:path";

const raw = JSON.parse(readFileSync(join(process.cwd(), "scripts", "probe-output", "hero_4_live.json"), "utf8"));

function median(arr) {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

for (const [key, entry] of Object.entries(raw.skus)) {
  console.log(`\n==================== ${entry.sku} (${key}) ====================`);
  for (const r of entry.runs) {
    if (!r.ok || !r.output) {
      console.log(`  [${r.silo}] FAILED: ${r.error}`);
      continue;
    }
    const o = r.output;
    if (r.provider === "anyapi") {
      const items = o.data?.items ?? [];
      const parts = items.filter((i) => /parts|broken|hinge|crack|not working|repair|defect|damaged/i.test(`${i.condition} ${i.title}`));
      const prices = items.map((i) => Number(i.soldPrice)).filter((n) => Number.isFinite(n) && n > 0);
      const partPrices = parts.map((i) => Number(i.soldPrice)).filter((n) => Number.isFinite(n) && n > 0);
      console.log(`  [${r.silo}] anyapi n=${items.length} median=$${median(prices).toFixed(2)} | partsOnly=${parts.length} partsMedian=$${median(partPrices).toFixed(2)}`);
      for (const it of items.slice(0, 3)) {
        console.log(`     - $${it.soldPrice} [${it.condition}] ${it.title?.slice(0, 80)} (${it.url})`);
      }
    } else if (r.provider === "scrapecreators") {
      const posts = o.posts ?? o.data?.posts ?? o.results ?? [];
      console.log(`  [${r.silo}] scrapecreators keys=${Object.keys(o).join(",")} n=${posts.length}`);
      for (const p of posts.slice(0, 3)) {
        console.log(`     - r/${p.subreddit} (${p.score ?? p.ups ?? "?"}up) ${p.title?.slice(0, 85)} | ${(p.selftext ?? "").replace(/\s+/g, " ").slice(0, 90)}`);
      }
    } else if (r.provider === "everyinfra") {
      const res = o.results ?? [];
      console.log(`  [${r.silo}] everyinfra n=${res.length}`);
      for (const p of res.slice(0, 3)) {
        console.log(`     - ${p.title?.slice(0, 70)} | ${(p.text ?? "").replace(/\s+/g, " ").slice(0, 90)} (${p.url})`);
      }
    } else if (r.provider === "dataforseo") {
      const items = o.items ?? o.tasks?.[0]?.result?.[0]?.items ?? o.reviews ?? o.result?.[0]?.items ?? [];
      console.log(`  [${r.silo}] dataforseo topKeys=${Object.keys(o).join(",")} n=${items.length}`);
      if (!items.length) console.log("     raw:", JSON.stringify(o).slice(0, 300));
      for (const it of items.slice(0, 3)) {
        const rat = it.rating?.value ?? it.rating;
        console.log(`     - ${rat}★ v${it.version ?? "?"} ${it.title ?? ""}: ${(it.review_text ?? it.text ?? "").replace(/\s+/g, " ").slice(0, 100)}`);
      }
    } else if (r.provider === "serpapi") {
      const prods = o.products ?? o.organic_results ?? [];
      console.log(`  [${r.silo}] serpapi topKeys=${Object.keys(o).join(",")} n=${prods.length}`);
      for (const p of prods.slice(0, 3)) {
        console.log(`     - $${p.price} ${p.title?.slice(0, 80)} (${p.link})`);
      }
    }
  }
}
