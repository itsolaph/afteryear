import type {
  AuditBundle,
  EvidenceSilo,
  FailureNodeData,
  HardwareEconomics,
  SourceEvidence,
} from "../types.ts";
import { getSentenceAt, splitSentences } from "./sentences.ts";

function esc(value: string): string {
  // Escape ]]> so untrusted SKUs or scraped titles can never split OpenUI Lang stream sections
  return JSON.stringify(value.replace(/\r?\n/g, " ").trim()).replace(
    /\]\]>/g,
    "\\u005d\\u005d>",
  );
}

function centsToUsdNum(cents: number): number {
  return Number((Math.max(0, Math.round(cents)) / 100).toFixed(2));
}

function siloTagLabel(silo: EvidenceSilo): string {
  switch (silo) {
    case "ebay_parts":
      return "eBay Sold / For Parts";
    case "ebay_working":
      return "eBay Sold / Working";
    case "bilibili":
      return "Bilibili / CN Teardown";
    case "xiaohongshu":
      return "Xiaohongshu / CN Note";
    case "spare_1688":
      return "Alibaba 1688 / Spare";
    case "spare_retail":
      return "Retail / Spare Part";
    case "app_store":
      return "App Store / Reviews";
    case "reddit":
      return "Reddit / Owner Thread";
    case "youtube":
      return "YouTube / Long-Term";
  }
}

export interface ProgramSynthesisInput {
  sku: string;
  displayName: string;
  categoryLabel: string;
  headline: string;
  summary: string;
  economics: HardwareEconomics;
  failures: FailureNodeData[];
  sources: SourceEvidence[];
  rivalSkuSuggestions: string[];
  calloutMetric?: {
    title: string;
    value: string;
    context: string;
    sourceIdx: number;
  };
}

/**
 * Generates a valid, line-oriented OpenUI Lang 1.0 program that composes
 * Afteryear's bespoke interactive hardware-survival workbench.
 * Every Quote / FailureMilestone reference is strictly bounds-checked against sources[].
 */
export function buildOpenUIProgram(input: ProgramSynthesisInput): string {
  const calloutLines: string[] = [];
  const milestoneLines: string[] = [];
  const quoteLines: string[] = [];
  const leadLines: string[] = [];

  // Category actuarial callouts (top of page)
  const calloutIds: string[] = [];
  const ebayPartsSrc = input.sources.find((s) => s.silo === "ebay_parts");
  const ebayWorkSrc = input.sources.find((s) => s.silo === "ebay_working");

  if (input.economics.ebayForPartsCount > 0) {
    calloutIds.push("c1");
    calloutLines.push(
      `c1 = CategoryCallout(${esc("Broken-unit floor")}, ${esc(`$${centsToUsdNum(input.economics.ebayForPartsMedianCents).toFixed(0)}`)}, ${esc(`Median across ${input.economics.ebayForPartsCount} sold For-Parts listings on eBay`)}, ${ebayPartsSrc?.id ?? 0})`,
    );
  }
  if (input.economics.ebayWorkingCount > 0) {
    calloutIds.push("c2");
    calloutLines.push(
      `c2 = CategoryCallout(${esc("Working resale floor")}, ${esc(`$${centsToUsdNum(input.economics.ebayWorkingMedianCents).toFixed(0)}`)}, ${esc(`Median across ${input.economics.ebayWorkingCount} sold pre-owned units on eBay`)}, ${ebayWorkSrc?.id ?? 0})`,
    );
  }
  if (input.calloutMetric) {
    const cVar = `c${calloutIds.length + 1}`;
    calloutIds.push(cVar);
    calloutLines.push(
      `${cVar} = CategoryCallout(${esc(input.calloutMetric.title)}, ${esc(input.calloutMetric.value)}, ${esc(input.calloutMetric.context)}, ${input.calloutMetric.sourceIdx})`,
    );
  }

  const milestoneIds: string[] = [];
  input.failures.slice(0, 5).forEach((f, idx) => {
    const varName = `m${idx + 1}`;
    milestoneIds.push(varName);
    const safeSrcIdx =
      f.sourceIdx >= 0 && f.sourceIdx < input.sources.length ? f.sourceIdx : 0;
    const srcText = input.sources[safeSrcIdx]?.originalText ?? "";
    const sents = splitSentences(srcText);
    const safeSentIdx =
      f.sentenceIdx >= 0 && f.sentenceIdx < sents.length ? f.sentenceIdx : 0;

    milestoneLines.push(
      `${varName} = FailureMilestone(${esc(f.id)}, ${esc(f.component)}, ${esc(f.window)}, ${esc(f.severity)}, ${esc(f.mechanism)}, ${f.evidenceCount}, ${centsToUsdNum(f.oemRepairCents)}, ${centsToUsdNum(f.diyPartCents)}, ${esc(f.diyDifficulty)}, ${esc(f.diyPartNote)}, ${safeSrcIdx}, ${safeSentIdx})`,
    );
  });

  // TCO Simulator component
  const simDefaultRepair =
    input.failures.some((f) => f.oemRepairCents - f.diyPartCents >= 6000) ? "oem" : "diy";
  const simLine = `sim = TcoSimulator(${centsToUsdNum(input.economics.retailNewCents)}, ${centsToUsdNum(input.economics.refurbMarketCents)}, 24, ${esc(simDefaultRepair)}, "resell_working")`;

  // Follow-up leads: 1 spare-part live probe + up to 2 rival head-to-head leads
  const leadIds: string[] = [];
  if (input.failures[0]) {
    leadIds.push("sp1");
    const f0 = input.failures[0];
    leadLines.push(
      `sp1 = SpareLead(${esc(f0.id)}, ${esc(`Verify ${f0.component} spare price`)}, ${esc(`${input.sku} replacement ${f0.component}`)}, 0.003)`,
    );
  }
  input.rivalSkuSuggestions.slice(0, 2).forEach((rival, idx) => {
    const rVar = `rv${idx + 1}`;
    leadIds.push(rVar);
    leadLines.push(
      `${rVar} = RivalLead(${esc(rival)}, ${esc(`Compare 24-month failure drag & resale vs ${input.displayName}`)}, 0.015)`,
    );
  });

  // Pick up to 4 diverse cross-silo verbatim quotes (preferring CN + Reddit + App Store + eBay)
  const quoteIds: string[] = [];
  const usedSilos = new Set<EvidenceSilo>();
  const preferredOrder: EvidenceSilo[] = [
    "xiaohongshu",
    "bilibili",
    "reddit",
    "app_store",
    "ebay_parts",
    "spare_1688",
    "spare_retail",
  ];
  const orderedSources = [...input.sources].sort((a, b) => {
    const ia = preferredOrder.indexOf(a.silo);
    const ib = preferredOrder.indexOf(b.silo);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });

  for (const src of orderedSources) {
    if (quoteIds.length >= 4) break;
    if (usedSilos.has(src.silo) && quoteIds.length < 3) continue;
    const sent = getSentenceAt(src.translatedText || src.originalText, 0);
    if (!sent) continue;
    usedSilos.add(src.silo);
    const qVar = `q${quoteIds.length + 1}`;
    quoteIds.push(qVar);
    quoteLines.push(
      `${qVar} = EvidenceQuote(${src.id}, 0, ${esc(src.title.slice(0, 72))}, ${esc(siloTagLabel(src.silo))})`,
    );
  }

  // Root AuditSheet declaration first so OpenUI Lang streams top-to-bottom progressively
  const rootLine = `root = AuditSheet(${esc(input.headline)}, ${esc(input.summary)}, ${esc(input.displayName)}, ${esc(input.categoryLabel)}, [${calloutIds.join(", ")}], [${milestoneIds.join(", ")}], sim, [${quoteIds.join(", ")}], [${leadIds.join(", ")}])`;

  return [
    rootLine,
    ...calloutLines,
    ...milestoneLines,
    simLine,
    ...leadLines,
    ...quoteLines,
  ].join("\n");
}

/**
 * Splits a full OpenUI Lang program into realistic streaming line chunks for smooth
 * progressive OpenUI <Renderer isStreaming={true} /> playback.
 */
export function chunkOpenUIProgram(program: string): string[] {
  return program
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);
}

/** Ensures every index referenced inside a synthesized bundle stays strictly inside bounds. */
export function verifyBundleCitations(bundle: AuditBundle): {
  valid: boolean;
  errors: string[];
} {
  const errors: string[] = [];
  if (!bundle.program.startsWith("root = AuditSheet(")) {
    errors.push("OpenUI program must declare root = AuditSheet(...)");
  }
  for (const f of bundle.failures) {
    const src = bundle.sources[f.sourceIdx];
    if (!src) {
      errors.push(`Failure ${f.id} references out-of-bounds sourceIdx ${f.sourceIdx}`);
      continue;
    }
    const text = src.translatedText || src.originalText;
    if (!getSentenceAt(text, f.sentenceIdx)) {
      errors.push(`Failure ${f.id} references invalid sentenceIdx ${f.sentenceIdx}`);
    }
  }
  return { valid: errors.length === 0, errors };
}
