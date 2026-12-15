import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RECORDED_AUDITS, findRecordedAudit } from "../src/lib/fixtures/recorded.ts";
import { verifyBundleCitations } from "../src/lib/openui/program.ts";
import { computeTco } from "../src/lib/tco.ts";

describe("Recorded live Monid fixtures integrity", () => {
  it("validates every recorded fixture citation index, runId, and OpenUI root declaration", () => {
    const slugs = Object.keys(RECORDED_AUDITS);
    assert.equal(slugs.length, 4);
    for (const slug of slugs) {
      const b = RECORDED_AUDITS[slug];
      const check = verifyBundleCitations(b);
      assert.equal(check.valid, true, `${slug} citation errors: ${check.errors.join("; ")}`);
      assert.ok(b.receipts.length >= 4, `${slug} must have >=4 real Monid receipts`);
      for (const r of b.receipts) {
        assert.ok(r.runId.startsWith("01M9"), `${slug} receipt ${r.silo} must carry real Monid runId`);
      }
      assert.equal(b.mode, "recorded");
    }
  });

  it("proves real-data Sony WH-1000XM5 vs Bose QC Ultra head-to-head crossover under OEM vs DIY", () => {
    const xm5 = findRecordedAudit("Sony WH-1000XM5");
    const bose = findRecordedAudit("Bose QuietComfort Ultra");
    assert.ok(xm5 && bose);

    // Under OEM repair + resell_working at 24m, Bose QC Ultra ($429) beats Sony XM5 ($399) on monthly cost!
    const xm5Oem = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "oem",
      exitStrategy: "resell_working",
      purchasePath: "new",
      failures: xm5.failures,
      economics: xm5.economics,
    });
    const boseOem = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "oem",
      exitStrategy: "resell_working",
      purchasePath: "new",
      failures: bose.failures,
      economics: bose.economics,
    });
    assert.ok(
      boseOem.trueMonthlyCents < xm5Oem.trueMonthlyCents,
      `Expected Bose ($${boseOem.trueMonthlyCents}/mo) < Sony XM5 ($${xm5Oem.trueMonthlyCents}/mo) under OEM repair`,
    );

    // Switching Sony XM5 to DIY ($12.46 Alibaba hinge) dramatically slashes its repair drag!
    const xm5Diy = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "diy",
      exitStrategy: "resell_working",
      purchasePath: "new",
      failures: xm5.failures,
      economics: xm5.economics,
    });
    assert.ok(xm5Diy.diySavingsCents >= 5000, "XM5 DIY hinge savings must be >= $50");
    assert.ok(xm5Diy.trueMonthlyCents < xm5Oem.trueMonthlyCents);
  });
});
