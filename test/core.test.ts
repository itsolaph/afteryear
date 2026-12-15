import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { computeTco, failureProbabilityBps, formatCents } from "../src/lib/tco.ts";
import {
  formatMicroUsd,
  microUsdToUsd,
  usdToMicroUsd,
  WorkflowBudget,
} from "../src/lib/monid/budget.ts";
import { selectBestRoute } from "../src/lib/monid/client.ts";
import { buildSiloIntents, classifyHardwareCategory } from "../src/lib/monid/planner.ts";
import type { FailureNodeData, HardwareEconomics } from "../src/lib/types.ts";

const SAMPLE_ECON: HardwareEconomics = {
  retailNewCents: 39_900,
  refurbMarketCents: 22_900,
  ebayWorkingMedianCents: 18_500,
  ebayWorkingCount: 24,
  ebayForPartsMedianCents: 7_800,
  ebayForPartsCount: 18,
  sampleConfidence: "high",
};

const SAMPLE_FAILURES: FailureNodeData[] = [
  {
    id: "hinge",
    component: "Swivel Hinge Assembly",
    window: "12-24m",
    severity: "high",
    mechanism: "Hairline crack at yoke swivel stress point under normal headband flex",
    evidenceCount: 19,
    oemRepairCents: 18_000,
    diyPartCents: 950,
    diyDifficulty: "moderate",
    diyPartNote: "Replacement swivel yoke available from aftermarket suppliers",
    sourceIdx: 0,
    sentenceIdx: 0,
  },
  {
    id: "battery",
    component: "Battery Pack & ANC Mic",
    window: "24m+",
    severity: "medium",
    mechanism: "Noticeable runtime drop and intermittent ANC wind-noise after 400+ cycles",
    evidenceCount: 9,
    oemRepairCents: 11_000,
    diyPartCents: 1_400,
    diyDifficulty: "easy",
    diyPartNote: "3.8V replacement cell with connector",
    sourceIdx: 1,
    sentenceIdx: 0,
  },
];

describe("computeTco integer-cents invariants", () => {
  it("keeps all monetary outputs integer, non-negative, and monotonic with DIY savings", () => {
    const oem = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "oem",
      exitStrategy: "keep",
      purchasePath: "new",
      failures: SAMPLE_FAILURES,
      economics: SAMPLE_ECON,
    });
    const diy = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "diy",
      exitStrategy: "keep",
      purchasePath: "new",
      failures: SAMPLE_FAILURES,
      economics: SAMPLE_ECON,
    });

    assert.equal(Number.isInteger(oem.netTotalCents), true);
    assert.equal(Number.isInteger(oem.trueMonthlyCents), true);
    assert.ok(oem.netTotalCents > diy.netTotalCents, "OEM repair must cost more than DIY");
    assert.equal(diy.diySavingsCents, oem.oemExpectedRepairCents - diy.diyExpectedRepairCents);
    assert.ok(diy.diySavingsCents > 4000, "DIY hinge + battery should yield real savings");
    assert.equal(diy.verdict, "diy_viable");
  });

  it("applies exact 13.25% eBay selling fee on resale exit strategies", () => {
    const resell = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "diy",
      exitStrategy: "resell_working",
      purchasePath: "new",
      failures: SAMPLE_FAILURES,
      economics: SAMPLE_ECON,
    });
    const forParts = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "diy",
      exitStrategy: "sell_for_parts",
      purchasePath: "new",
      failures: SAMPLE_FAILURES,
      economics: SAMPLE_ECON,
    });

    assert.equal(resell.grossExitCents, 18_500);
    assert.equal(resell.exitFeeCents, Math.round((18_500 * 1325) / 10_000));
    assert.equal(resell.netExitRecoveryCents, resell.grossExitCents - resell.exitFeeCents);
    assert.ok(resell.netTotalCents < forParts.netTotalCents);
    assert.equal(forParts.grossExitCents, 7_800);
  });

  it("scales failure probability strictly with usage intensity", () => {
    const light = failureProbabilityBps(SAMPLE_FAILURES[0], 24, "light");
    const daily = failureProbabilityBps(SAMPLE_FAILURES[0], 24, "daily");
    const heavy = failureProbabilityBps(SAMPLE_FAILURES[0], 24, "heavy");
    assert.ok(light < daily && daily < heavy);
  });

  it("formats cents cleanly", () => {
    assert.equal(formatCents(39_900), "$399");
    assert.equal(formatCents(1_450, true), "$14.50");
    assert.equal(formatCents(950), "$9.50");
  });
});

describe("WorkflowBudget aggregate reservation engine", () => {
  it("prevents parallel calls from exceeding aggregate cap and refunds failed calls", () => {
    const budget = new WorkflowBudget(usdToMicroUsd(0.05));
    const r1 = budget.reserve("ebay_parts", usdToMicroUsd(0.02));
    const r2 = budget.reserve("bilibili", usdToMicroUsd(0.02));
    const r3 = budget.reserve("xiaohongshu", usdToMicroUsd(0.02));

    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(r3.ok, false);
    if (!r3.ok) {
      assert.equal(r3.reason, "BUDGET_EXCEEDED");
      assert.equal(r3.availableMicroUsd, usdToMicroUsd(0.01));
    }

    // Settle r1 for cheaper actual cost ($0.003), release r2 as failed -> $0.047 available!
    if (r1.ok) budget.settle(r1.reservationId, usdToMicroUsd(0.003));
    if (r2.ok) budget.release(r2.reservationId);

    const snap = budget.snapshot();
    assert.equal(snap.completedMicroUsd, usdToMicroUsd(0.003));
    assert.equal(snap.reservedMicroUsd, 0);
    assert.equal(snap.availableMicroUsd, usdToMicroUsd(0.047));

    // Now r3 succeeds cleanly!
    const r3Retry = budget.reserve("xiaohongshu", usdToMicroUsd(0.02));
    assert.equal(r3Retry.ok, true);
  });

  it("formats microUsd without floating point artifacts", () => {
    assert.equal(formatMicroUsd(150), "$0.00015");
    assert.equal(formatMicroUsd(18_400), "$0.0184");
    assert.equal(formatMicroUsd(50_000), "$0.0500");
    assert.equal(formatMicroUsd(1_250_000), "$1.25");
    assert.equal(microUsdToUsd(150), 0.00015);
  });
});

describe("selectBestRoute failover policy", () => {
  it("rejects 0% uptime and over-budget routes and picks highest uptime cheapest route", () => {
    const res = selectBestRoute(
      [
        { route: "apify", label: "apify · 0% uptime · 6.9s", estimatedMicroUsd: 3_000, uptimePct: 0, medianLatencySec: 6.9 },
        { route: "platypus", label: "platypus · 100% uptime · 1.4s", estimatedMicroUsd: 13_500, uptimePct: 100, medianLatencySec: 1.4 },
        { route: "badger", label: "badger · 100% uptime · 1.3s", estimatedMicroUsd: 3_000, uptimePct: 100, medianLatencySec: 1.3 },
      ],
      10_000,
    );
    assert.equal(res.selected?.route, "badger");
    assert.equal(res.rejected.length, 2);
  });
});

describe("Category-driven Monid discovery planner", () => {
  it("routes audio vs power-tool SKUs to different external silos", () => {
    assert.equal(classifyHardwareCategory("Sony WH-1000XM5"), "audio");
    assert.equal(classifyHardwareCategory("Roborock Qrevo S"), "robot-vacuum");
    assert.equal(classifyHardwareCategory("DeWalt DCD791"), "power-tool");

    const audioSilos = buildSiloIntents("Sony WH-1000XM5", "audio").map((s) => s.silo);
    const toolSilos = buildSiloIntents("DeWalt DCD791", "power-tool").map((s) => s.silo);

    assert.ok(audioSilos.includes("bilibili"));
    assert.ok(audioSilos.includes("app_store"));
    assert.ok(toolSilos.includes("spare_retail"));
    assert.ok(!toolSilos.includes("app_store"));
  });
});
