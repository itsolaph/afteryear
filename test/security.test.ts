import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { createParser, parseMessage } from "@openuidev/lang-core";
import { findRecordedAudit, RECORDED_AUDITS } from "../src/lib/fixtures/recorded.ts";
import { WorkflowBudget } from "../src/lib/monid/budget.ts";
import { buildOpenUIProgram } from "../src/lib/openui/program.ts";
import { computeTco, formatCents } from "../src/lib/tco.ts";
import { safeHttpUrl } from "../src/lib/url.ts";

const specPath = path.resolve(process.cwd(), "src/generated/spec.json");
const spec = JSON.parse(fs.readFileSync(specPath, "utf8")) as {
  root: string;
  schema: Record<string, unknown>;
};

describe("Security, sanitization, and edge-case invariants", () => {
  it("neutralizes ]]>openui:content section-marker injection inside SKU and scraped text", () => {
    const sony = RECORDED_AUDITS["sony-wh-1000xm5"];
    const maliciousSku = "Sony ]]>openui:content?x=1 WH-1000XM5";
    const program = buildOpenUIProgram({
      sku: maliciousSku,
      displayName: maliciousSku,
      categoryLabel: "Audio",
      headline: `${maliciousSku}: test`,
      summary: "Summary with ]]>openui:content?break marker inside text.",
      economics: sony.economics,
      failures: sony.failures,
      sources: sony.sources,
      rivalSkuSuggestions: ["Bose QuietComfort Ultra"],
    });

    assert.ok(!program.includes("]]>openui:content"), "raw ]]> marker must be escaped");

    const msg = parseMessage(program) as { content?: string; attributes?: Record<string, unknown> };
    assert.ok(msg.content && msg.content.startsWith("root = AuditSheet("));
    assert.deepEqual(msg.attributes, {}, "no injected section attributes may be parsed");

    const parser = createParser(spec.schema, spec.root);
    const parsed = parser.parse(msg.content) as {
      root?: { typeName?: string; props?: { sku?: string } } | null;
      meta?: { errors?: unknown[] };
    };
    assert.equal(parsed.root?.typeName, "AuditSheet");
    assert.equal(parsed.root?.props?.sku, maliciousSku);
    assert.equal(parsed.meta?.errors?.length ?? 0, 0);
  });

  it("blocks non-HTTP(S) schemes in safeHttpUrl", () => {
    assert.equal(safeHttpUrl("https://www.ebay.com/itm/123"), "https://www.ebay.com/itm/123");
    assert.equal(safeHttpUrl("http://example.com/part"), "http://example.com/part");
    assert.equal(safeHttpUrl("data:text/html,<script>alert(1)</script>"), undefined);
    assert.equal(safeHttpUrl("javascript:alert(1)"), undefined);
    assert.equal(safeHttpUrl("vbscript:msgbox(1)"), undefined);
    assert.equal(safeHttpUrl("blob:https://example.com/id"), undefined);
    assert.equal(safeHttpUrl("/relative/path"), undefined);
    assert.equal(safeHttpUrl(""), undefined);
  });

  it("charges $0 DIY shipping and $0 replacement cost on software-only failure milestones", () => {
    const resDiy = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "diy",
      exitStrategy: "keep",
      purchasePath: "new",
      failures: [
        {
          id: "sw_only",
          component: "Companion App Regression",
          window: "0-6m",
          severity: "medium",
          mechanism: "Firmware app regression",
          evidenceCount: 10,
          oemRepairCents: 0,
          diyPartCents: 0,
          diyDifficulty: "easy",
          diyPartNote: "Software rollback",
          sourceIdx: 0,
          sentenceIdx: 0,
        },
      ],
      economics: {
        retailNewCents: 39_900,
        refurbMarketCents: 21_900,
        ebayWorkingMedianCents: 13_000,
        ebayWorkingCount: 20,
        ebayForPartsMedianCents: 5_500,
        ebayForPartsCount: 10,
        sampleConfidence: "high",
      },
    });
    assert.equal(resDiy.diyExpectedRepairCents, 0);
    assert.equal(resDiy.oemExpectedRepairCents, 0);

    const resReplace = computeTco({
      horizonMonths: 24,
      usageIntensity: "daily",
      repairMode: "replace",
      exitStrategy: "keep",
      purchasePath: "new",
      failures: [
        {
          id: "sw_only",
          component: "Companion App Regression",
          window: "0-6m",
          severity: "medium",
          mechanism: "Firmware app regression",
          evidenceCount: 10,
          oemRepairCents: 0,
          diyPartCents: 0,
          diyDifficulty: "easy",
          diyPartNote: "Software rollback",
          sourceIdx: 0,
          sentenceIdx: 0,
        },
      ],
      economics: {
        retailNewCents: 39_900,
        refurbMarketCents: 21_900,
        ebayWorkingMedianCents: 13_000,
        ebayWorkingCount: 20,
        ebayForPartsMedianCents: 5_500,
        ebayForPartsCount: 10,
        sampleConfidence: "high",
      },
    });
    assert.equal(resReplace.expectedRepairCents, 0);
  });

  it("sanitizes NaN/negative inputs in computeTco, formatCents, and WorkflowBudget", () => {
    const tco = computeTco({
      horizonMonths: Number.NaN,
      usageIntensity: "daily",
      repairMode: "oem",
      exitStrategy: "resell_working",
      purchasePath: "new",
      failures: [],
      economics: {
        retailNewCents: Number.NaN,
        refurbMarketCents: -500,
        ebayWorkingMedianCents: Number.POSITIVE_INFINITY,
        ebayWorkingCount: -1,
        ebayForPartsMedianCents: -100,
        ebayForPartsCount: 0,
        sampleConfidence: "low",
      },
    });
    assert.ok(Number.isFinite(tco.trueMonthlyCents));
    assert.equal(formatCents(Number.NaN), "$0");

    const budget = new WorkflowBudget(10_000);
    const r = budget.reserve("a", 5_000);
    assert.equal(r.ok, true);
    if (r.ok) {
      const snap = budget.settle(r.reservationId, 99_999);
      assert.ok(snap.completedMicroUsd <= budget.capMicroUsd);
      assert.equal(snap.completedMicroUsd, 5_000);
    }
  });

  it("does not allow short ambiguous strings to falsely match recorded presets", () => {
    assert.equal(findRecordedAudit("on"), null);
    assert.equal(findRecordedAudit("es"), null);
    assert.equal(findRecordedAudit("Sony WH-1000XM4"), null);
    assert.equal(findRecordedAudit("Sony WH-1000XM5")?.sku, "Sony WH-1000XM5");
  });
});
