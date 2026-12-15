"use client";

import { createLibrary, defineComponent } from "@openuidev/react-lang";
import {
  ArrowUpRight,
  Bookmark,
  CheckCircle2,
  Code2,
  ExternalLink,
  Languages,
  Receipt,
  Scale,
  Search,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { createContext, useContext, useState } from "react";
import { z } from "zod/v4";
import { HERO_PRESETS } from "../fixtures/recorded";
import { formatMicroUsd } from "../monid/budget";
import {
  computeTco,
  formatCents,
  type ExitStrategy,
  type PurchasePath,
  type RepairMode,
  type UsageIntensity,
} from "../tco";
import type { AuditBundle, AuditMode, SpareProbeResult } from "../types";
import { safeHttpUrl } from "../url";
import { splitSentences } from "./sentences";

export interface SharedTcoState {
  horizonMonths: number;
  usageIntensity: UsageIntensity;
  repairMode: RepairMode;
  exitStrategy: ExitStrategy;
  purchasePath: PurchasePath;
  recalcCount: number;
}

export interface WorkbenchContextValue {
  bundle: AuditBundle;
  rivalBundle: AuditBundle | null;
  mode: AuditMode;
  skuInput: string;
  loadingSku: boolean;
  onSkuInputChange: (val: string) => void;
  onSubmitSku: () => void;
  onSelectPreset: (slug: string, label: string) => void;
  activePresetSlug: string | null;
  tcoState: SharedTcoState;
  updateTcoState: (patch: Partial<Omit<SharedTcoState, "recalcCount">>) => void;
  spareProbes: Record<string, SpareProbeResult>;
  busyAction: string | null;
  onRunSpareProbe: (failureId: string, query: string) => void;
  onPitAgainstRival: (rivalSku: string) => void;
  onClearRival: () => void;
  onOpenReceipts: () => void;
  onOpenProgram: () => void;
  onSaveWatchlist: () => void;
  isWatched: boolean;
}

export const WorkbenchContext = createContext<WorkbenchContextValue | null>(null);

const WINDOW_LABELS: Record<string, string> = {
  "0-6m": "Months 0–6",
  "6-12m": "Months 6–12",
  "12-24m": "Months 12–24",
  "24m+": "Months 24+",
};

const WINDOW_PCT: Record<string, number> = {
  "0-6m": 16,
  "6-12m": 38,
  "12-24m": 68,
  "24m+": 92,
};

function resolveHeroArtwork(bundle: AuditBundle): { src: string; alt: string; accentClass: string } {
  const s = bundle.sku.toLowerCase();
  if (s.includes("bose") || s.includes("quietcomfort")) {
    return {
      src: "/art/hero-bose.webp",
      alt: "Swiss editorial monochrome teardown artwork of over-ear ANC headphones on forest green print ground",
      accentClass: "is-forest",
    };
  }
  if (s.includes("roborock") || s.includes("qrevo") || bundle.category === "robot-vacuum") {
    return {
      src: "/art/hero-roborock.webp",
      alt: "Swiss editorial overhead LiDAR scan artwork of a circular robot vacuum on cyan print ground",
      accentClass: "is-cyan",
    };
  }
  if (s.includes("breville") || s.includes("barista") || bundle.category === "kitchen-appliance") {
    return {
      src: "/art/hero-breville.webp",
      alt: "Swiss editorial macro artwork of an espresso grouphead and pressure gauge on vermilion print ground",
      accentClass: "is-vermilion",
    };
  }
  return {
    src: "/art/hero-xm5.webp",
    alt: "Swiss editorial macro teardown artwork of wireless headphone swivel hinge with technical reticles on vermilion print ground",
    accentClass: "is-vermilion",
  };
}

/**
 * Data-driven vertical-bar hazard modulation graphic derived from the active SKU's
 * 24-month failure hazard & survival curve. Pure crisp SVG, zero raster blur.
 */
function SurvivalBarcodeBand({
  bundle,
  tone,
}: {
  bundle: AuditBundle;
  tone: "forest" | "vermilion";
}) {
  const count = 96;
  const seed = bundle.sku.split("").reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const brokenBias = Math.min(
    1,
    bundle.economics.ebayForPartsCount /
      Math.max(1, bundle.economics.ebayForPartsCount + bundle.economics.ebayWorkingCount),
  );

  const bars = Array.from({ length: count }, (_, i) => {
    const t = i / (count - 1);
    const wave =
      Math.sin(t * Math.PI * 3.2 + (seed % 7) * 0.45) * 0.35 +
      Math.cos(t * Math.PI * 7.5 + brokenBias * 4) * 0.25 +
      0.55;
    const thick = wave > 0.68 ? 5 : wave > 0.44 ? 3 : 1.5;
    const topGap = Math.round(((1 - Math.min(1, Math.max(0.12, wave))) * 18) % 14);
    const height = Math.max(24, 62 - topGap);
    return { x: i * 12 + 2, y: topGap, w: thick, h: height };
  });

  return (
    <div className="syn-barcode-wrap">
      {tone === "forest" && (
        <div className="syn-barcode-meta syn-mono">
          <span>24-month hazard distribution · {bundle.displayName}</span>
          <span>
            {bundle.economics.ebayForPartsCount} for-parts vs {bundle.economics.ebayWorkingCount}{" "}
            working eBay comps
          </span>
        </div>
      )}
      <div className={`syn-barcode-band is-${tone}`} aria-hidden="true">
        <svg viewBox="0 0 1152 64" preserveAspectRatio="none" className="syn-barcode-svg">
          {bars.map((b, idx) => (
            <rect key={idx} x={b.x} y={b.y} width={b.w} height={b.h} />
          ))}
        </svg>
      </div>
    </div>
  );
}

const CategoryCallout = defineComponent({
  name: "CategoryCallout",
  description:
    "Actuarial metric cell grounded in a Monid source index (e.g. broken-unit eBay floor, resale median, or verified spare part).",
  props: z.object({
    title: z.string(),
    metricValue: z.string(),
    metricContext: z.string(),
    sourceIdx: z.number(),
  }),
  component: function CategoryCallout({ props }) {
    const ctx = useContext(WorkbenchContext);
    const src = ctx?.bundle.sources[props.sourceIdx];
    return (
      <div className="syn-metric-col">
        <div className="syn-metric-label">{props.title}</div>
        <div className="syn-metric-value syn-display">{props.metricValue}</div>
        <p className="syn-metric-context">{props.metricContext}</p>
        {src && (
          <div className="syn-metric-src syn-mono">
            <span>{src.provider}</span>
            <span>{src.runId.slice(0, 10)}</span>
          </div>
        )}
      </div>
    );
  },
});

const FailureMilestone = defineComponent({
  name: "FailureMilestone",
  description:
    "A documented post-purchase hardware or software failure milestone placed on the 24-month survival timeline, with index-verified citation and DIY vs OEM repair cost.",
  props: z.object({
    id: z.string(),
    component: z.string(),
    window: z.enum(["0-6m", "6-12m", "12-24m", "24m+"]),
    severity: z.enum(["high", "medium", "low"]),
    mechanism: z.string(),
    evidenceCount: z.number(),
    oemRepairUsd: z.number(),
    diyPartUsd: z.number(),
    diyDifficulty: z.enum(["easy", "moderate", "hard"]),
    diyPartNote: z.string(),
    sourceIdx: z.number(),
    sentenceIdx: z.number(),
  }),
  component: function FailureMilestone({ props }) {
    const ctx = useContext(WorkbenchContext);
    const [showOriginal, setShowOriginal] = useState(false);
    const [expanded, setExpanded] = useState(props.severity === "high");

    const src = ctx?.bundle.sources[props.sourceIdx];
    const verifiedSpare = ctx?.spareProbes[props.id];
    const isBusy = ctx?.busyAction === `spare:${props.id}`;

    const hasTranslation = Boolean(src?.translatedText && src.translatedText !== src.originalText);
    const displayedText = src
      ? showOriginal || !hasTranslation
        ? src.originalText
        : src.translatedText!
      : "";
    const sentences = splitSentences(displayedText);
    const citedSentence = sentences[props.sentenceIdx] ?? sentences[0] ?? displayedText;

    const effectiveDiyCents = verifiedSpare
      ? verifiedSpare.priceCents
      : Math.round(props.diyPartUsd * 100);
    const oemCents = Math.round(props.oemRepairUsd * 100);
    const savingsCents = Math.max(0, oemCents - effectiveDiyCents);
    const posPct = WINDOW_PCT[props.window] ?? 50;

    return (
      <article className={`syn-milestone syn-sev-${props.severity}`} data-failure-id={props.id}>
        <div className="syn-milestone-head">
          <div className="syn-milestone-title-group">
            <span className={`syn-tag syn-tag-${props.severity}`}>
              {WINDOW_LABELS[props.window] ?? props.window}
            </span>
            <h3 className="syn-milestone-title">{props.component}</h3>
          </div>
          <div className="syn-milestone-costs syn-mono">
            {oemCents > 0 ? (
              <>
                <span className="syn-cost-oem">OEM {formatCents(oemCents)}</span>
                <span className="syn-cost-diy">
                  DIY {formatCents(effectiveDiyCents, effectiveDiyCents < 2000)}
                </span>
              </>
            ) : (
              <span className="syn-cost-sw">Software regression</span>
            )}
          </div>
        </div>

        <div className="syn-track-wrap" aria-hidden="true">
          <div className="syn-track-bar">
            <div className="syn-track-fill" style={{ width: `${posPct}%` }} />
            <span className="syn-track-marker" style={{ left: `${posPct}%` }} />
          </div>
          <div className="syn-track-axis syn-mono">
            <span>0m</span>
            <span>12m</span>
            <span>24m+</span>
          </div>
        </div>

        <p className="syn-milestone-mech">{props.mechanism}</p>

        <div className="syn-milestone-meta">
          <span className="syn-meta-token syn-mono">{props.evidenceCount} reports</span>
          <span className="syn-meta-token">DIY: {props.diyDifficulty}</span>
          {savingsCents >= 2000 && (
            <span className="syn-meta-token syn-meta-good syn-mono">
              Saves {formatCents(savingsCents)} vs OEM
            </span>
          )}
          <button
            type="button"
            className="syn-text-btn"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            {expanded ? "Hide evidence" : "Inspect evidence"}
          </button>
        </div>

        {verifiedSpare && (
          <div className="syn-spare-merged ay-spare-merged">
            <div className="syn-spare-merged-head">
              <CheckCircle2 size={15} />
              <strong>Verified spare part merged via Monid</strong>
              <span className="syn-mono syn-spare-cost">
                {formatCents(verifiedSpare.priceCents, true)}
              </span>
            </div>
            <p className="syn-spare-title">{verifiedSpare.title}</p>
            <div className="syn-spare-foot syn-mono">
              <span>{verifiedSpare.vendor}</span>
              <span>run {verifiedSpare.receipt.runId.slice(0, 10)}</span>
              <span>{formatMicroUsd(verifiedSpare.receipt.actualMicroUsd)}</span>
              {safeHttpUrl(verifiedSpare.url) && (
                <a
                  href={safeHttpUrl(verifiedSpare.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="syn-ext-link"
                >
                  <span>Listing</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        )}

        {expanded && src && (
          <div className="syn-evidence-box">
            <div className="syn-evidence-top">
              <span className="syn-evidence-author">{src.author}</span>
              <span className="syn-evidence-prov syn-mono">
                {src.provider} {src.endpoint}
              </span>
              {hasTranslation && (
                <button
                  type="button"
                  className="syn-outline-sm"
                  onClick={() => setShowOriginal((v) => !v)}
                >
                  <Languages size={13} />
                  <span>{showOriginal ? "Show English" : "Original CN"}</span>
                </button>
              )}
            </div>
            <blockquote className="syn-quote-text">“{citedSentence}”</blockquote>
            <div className="syn-evidence-foot">
              <span className="syn-mono syn-run-tag">run {src.runId.slice(0, 12)}</span>
              {safeHttpUrl(src.url) && (
                <a
                  href={safeHttpUrl(src.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="syn-ext-link"
                >
                  <span>Open source</span>
                  <ArrowUpRight size={13} />
                </a>
              )}
              {oemCents > 0 && ctx && !verifiedSpare && (
                <button
                  type="button"
                  className="syn-solid-sm"
                  disabled={Boolean(ctx.busyAction)}
                  onClick={() =>
                    ctx.onRunSpareProbe(props.id, `${ctx.bundle.sku} replacement ${props.component}`)
                  }
                >
                  <Wrench size={13} />
                  <span>{isBusy ? "Checking Monid…" : "Check live spare ($0.003)"}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </article>
    );
  },
});

const TcoSimulator = defineComponent({
  name: "TcoSimulator",
  description:
    "Interactive local-state True Cost of Ownership (TCO) and 24-month survival simulator grounded in live eBay sold medians and verified spare-part pricing. Recomputes locally with zero LLM calls.",
  props: z.object({
    retailNewUsd: z.number(),
    refurbUsd: z.number(),
    defaultHorizonMonths: z.number(),
    defaultRepairMode: z.enum(["oem", "diy", "replace"]),
    defaultExitStrategy: z.enum(["keep", "resell_working", "sell_for_parts"]),
  }),
  component: function TcoSimulator() {
    const ctx = useContext(WorkbenchContext);
    if (!ctx) return null;

    const { bundle, rivalBundle, tcoState, updateTcoState, spareProbes } = ctx;

    const effectiveFailures = bundle.failures.map((f) =>
      spareProbes[f.id] ? { ...f, diyPartCents: spareProbes[f.id].priceCents } : f,
    );

    const primaryTco = computeTco({
      horizonMonths: tcoState.horizonMonths,
      usageIntensity: tcoState.usageIntensity,
      repairMode: tcoState.repairMode,
      exitStrategy: tcoState.exitStrategy,
      purchasePath: tcoState.purchasePath,
      failures: effectiveFailures,
      economics: bundle.economics,
    });

    const rivalTco = rivalBundle
      ? computeTco({
          horizonMonths: tcoState.horizonMonths,
          usageIntensity: tcoState.usageIntensity,
          repairMode: tcoState.repairMode,
          exitStrategy: tcoState.exitStrategy,
          purchasePath: tcoState.purchasePath,
          failures: rivalBundle.failures,
          economics: rivalBundle.economics,
        })
      : null;

    const grossStack = Math.max(1, primaryTco.upfrontCents + primaryTco.expectedRepairCents);
    const upfrontPct = Math.round((primaryTco.upfrontCents * 100) / grossStack);
    const repairPct = 100 - upfrontPct;

    return (
      <section
        className="syn-split-band ay-simulator"
        aria-label="True ownership cost simulator"
      >
        <div className="syn-black-rail syn-sim-readout-slab">
          <div className="syn-rail-head">
            <h2 className="syn-rail-h">True Ownership</h2>
            <div className="syn-zero-llm syn-mono" data-recalc-count={tcoState.recalcCount}>
              <span>LLM calls: 0</span>
              <span>Recalcs: {tcoState.recalcCount}</span>
            </div>
          </div>

          <div className="syn-readout-block">
            <div className="syn-readout-label">True net cost per month</div>
            <div className="syn-readout-big syn-display" data-testid="true-monthly">
              {formatCents(primaryTco.trueMonthlyCents, true)}
              <span className="syn-readout-unit">/mo</span>
            </div>
            <div className={`syn-verdict-bar syn-verdict-${primaryTco.verdict}`}>
              {primaryTco.verdictLabel}
            </div>
            <p className="syn-verdict-reason">{primaryTco.verdictReason}</p>
          </div>

          <div className="syn-dark-kpis">
            <div className="syn-dark-kpi">
              <span className="syn-dark-kpi-label">24m survival</span>
              <strong className="syn-mono syn-dark-kpi-num">{primaryTco.survival24mPct}%</strong>
            </div>
            <div className="syn-dark-kpi">
              <span className="syn-dark-kpi-label">Expected repair</span>
              <strong className="syn-mono syn-dark-kpi-num">
                {formatCents(primaryTco.expectedRepairCents, true)}
              </strong>
            </div>
            <div className="syn-dark-kpi">
              <span className="syn-dark-kpi-label">DIY savings</span>
              <strong className="syn-mono syn-dark-kpi-num syn-on-dark-good">
                {formatCents(primaryTco.diySavingsCents)}
              </strong>
            </div>
            <div className="syn-dark-kpi">
              <span className="syn-dark-kpi-label">Break-even refurb</span>
              <strong className="syn-mono syn-dark-kpi-num">
                {formatCents(primaryTco.breakEvenRefurbCents)}
              </strong>
            </div>
          </div>

          <div className="syn-dark-breakdown">
            <div className="syn-breakdown-bar" role="img" aria-label="Cost share breakdown">
              <div className="syn-bar-upfront" style={{ width: `${upfrontPct}%` }} />
              <div className="syn-bar-repair" style={{ width: `${repairPct}%` }} />
            </div>
            <dl className="syn-dark-ledger syn-mono">
              <div>
                <dt>Upfront outlay</dt>
                <dd>{formatCents(primaryTco.upfrontCents, true)}</dd>
              </div>
              <div>
                <dt>Expected repair ({tcoState.repairMode.toUpperCase()})</dt>
                <dd>+{formatCents(primaryTco.expectedRepairCents, true)}</dd>
              </div>
              <div>
                <dt>Net exit after 13.25% eBay fee</dt>
                <dd className="syn-on-dark-good">
                  -{formatCents(primaryTco.netExitRecoveryCents, true)}
                </dd>
              </div>
              <div className="syn-ledger-total">
                <dt>Net {tcoState.horizonMonths}-month total</dt>
                <dd>{formatCents(primaryTco.netTotalCents, true)}</dd>
              </div>
            </dl>
          </div>
        </div>

        <div className="syn-bone-pane syn-sim-controls-pane">
          <div className="syn-pane-intro">
            <h3 className="syn-pane-h">Stress-test parameters locally</h3>
            <p className="syn-pane-sub">
              Adjust horizon, usage, repair mode, or resale exit. All math executes deterministically
              in integer cents with zero network or LLM round-trips.
            </p>
          </div>

          <div className="syn-controls-stack">
            <div className="syn-control-group">
              <div className="syn-control-label-row">
                <label htmlFor="ay-horizon-slider">Ownership horizon</label>
                <span className="syn-mono syn-control-val">{tcoState.horizonMonths} months</span>
              </div>
              <input
                id="ay-horizon-slider"
                type="range"
                min={12}
                max={48}
                step={6}
                value={Math.max(12, tcoState.horizonMonths)}
                onChange={(e) => updateTcoState({ horizonMonths: Number(e.target.value) })}
              />
              <div className="syn-slider-ticks syn-mono">
                <span>12m</span>
                <span>24m</span>
                <span>36m</span>
                <span>48m</span>
              </div>
            </div>

            <div className="syn-control-group">
              <span className="syn-control-label">Purchase path</span>
              <div className="syn-seg-row" role="group" aria-label="Purchase path">
                {(
                  [
                    ["new", `Buy New (${formatCents(bundle.economics.retailNewCents)})`],
                    ["refurb", `Refurb (${formatCents(bundle.economics.refurbMarketCents)})`],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`syn-seg-btn ${tcoState.purchasePath === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.purchasePath === val}
                    onClick={() => updateTcoState({ purchasePath: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="syn-control-group">
              <span className="syn-control-label">Usage intensity</span>
              <div className="syn-seg-row" role="group" aria-label="Usage intensity">
                {(
                  [
                    ["light", "Light"],
                    ["daily", "Daily"],
                    ["heavy", "Heavy"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`syn-seg-btn ${tcoState.usageIntensity === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.usageIntensity === val}
                    onClick={() => updateTcoState({ usageIntensity: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="syn-control-group">
              <span className="syn-control-label">Repair strategy</span>
              <div className="syn-seg-row" role="group" aria-label="Repair strategy">
                {(
                  [
                    ["oem", "OEM Service"],
                    ["diy", "DIY Spare Part"],
                    ["replace", "Replace Unit"],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`syn-seg-btn ${tcoState.repairMode === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.repairMode === val}
                    onClick={() => updateTcoState({ repairMode: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="syn-control-group">
              <span className="syn-control-label">Exit strategy (eBay sold comps)</span>
              <div className="syn-seg-row" role="group" aria-label="Exit strategy">
                {(
                  [
                    ["keep", "Keep ($0)"],
                    [
                      "resell_working",
                      `Resell (${formatCents(bundle.economics.ebayWorkingMedianCents)})`,
                    ],
                    [
                      "sell_for_parts",
                      `For Parts (${formatCents(bundle.economics.ebayForPartsMedianCents)})`,
                    ],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`syn-seg-btn ${tcoState.exitStrategy === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.exitStrategy === val}
                    onClick={() => updateTcoState({ exitStrategy: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {rivalBundle && rivalTco && (
            <div className="syn-rival-board" data-testid="rival-comparison">
              <div className="syn-rival-head">
                <div className="syn-rival-title">
                  <Scale size={17} />
                  <h3>
                    Head-to-head: {bundle.displayName} vs {rivalBundle.displayName}
                  </h3>
                </div>
                <button type="button" className="syn-text-btn" onClick={ctx.onClearRival}>
                  Clear rival
                </button>
              </div>
              <p className="syn-rival-note">
                Both units share your live sliders above ({tcoState.horizonMonths}m,{" "}
                {tcoState.repairMode.toUpperCase()}, {tcoState.exitStrategy.replace("_", " ")}),
                with zero extra LLM calls.
              </p>
              <div className="syn-table-wrap">
                <table className="syn-compare-table">
                  <thead>
                    <tr>
                      <th>Metric</th>
                      <th>{bundle.displayName}</th>
                      <th>{rivalBundle.displayName}</th>
                      <th>Delta</th>
                    </tr>
                  </thead>
                  <tbody className="syn-mono">
                    <tr>
                      <td className="syn-sans">Retail price</td>
                      <td>{formatCents(bundle.economics.retailNewCents)}</td>
                      <td>{formatCents(rivalBundle.economics.retailNewCents)}</td>
                      <td>
                        {(() => {
                          const diff =
                            rivalBundle.economics.retailNewCents - bundle.economics.retailNewCents;
                          if (diff === 0) return "Same";
                          return diff > 0
                            ? `+${formatCents(diff)} rival`
                            : `-${formatCents(Math.abs(diff))} rival`;
                        })()}
                      </td>
                    </tr>
                    <tr>
                      <td className="syn-sans">eBay working resale</td>
                      <td>{formatCents(bundle.economics.ebayWorkingMedianCents)}</td>
                      <td>{formatCents(rivalBundle.economics.ebayWorkingMedianCents)}</td>
                      <td className="syn-text-good">
                        {rivalBundle.economics.ebayWorkingMedianCents >
                        bundle.economics.ebayWorkingMedianCents
                          ? `+${formatCents(rivalBundle.economics.ebayWorkingMedianCents - bundle.economics.ebayWorkingMedianCents)} rival`
                          : rivalBundle.economics.ebayWorkingMedianCents <
                              bundle.economics.ebayWorkingMedianCents
                            ? `+${formatCents(bundle.economics.ebayWorkingMedianCents - rivalBundle.economics.ebayWorkingMedianCents)} primary`
                            : "Same"}
                      </td>
                    </tr>
                    <tr>
                      <td className="syn-sans">eBay For-Parts count</td>
                      <td>{bundle.economics.ebayForPartsCount} sold</td>
                      <td>{rivalBundle.economics.ebayForPartsCount} sold</td>
                      <td
                        className={
                          rivalBundle.economics.ebayForPartsCount <
                          bundle.economics.ebayForPartsCount
                            ? "syn-text-good"
                            : ""
                        }
                      >
                        {(() => {
                          const d =
                            rivalBundle.economics.ebayForPartsCount -
                            bundle.economics.ebayForPartsCount;
                          if (d === 0) return "Same";
                          return d < 0 ? `${d} rival` : `+${d} rival`;
                        })()}
                      </td>
                    </tr>
                    <tr>
                      <td className="syn-sans">24m survival estimate</td>
                      <td>{primaryTco.survival24mPct}%</td>
                      <td>{rivalTco.survival24mPct}%</td>
                      <td
                        className={
                          rivalTco.survival24mPct > primaryTco.survival24mPct ? "syn-text-good" : ""
                        }
                      >
                        {rivalTco.survival24mPct > primaryTco.survival24mPct
                          ? `+${rivalTco.survival24mPct - primaryTco.survival24mPct}pp rival`
                          : primaryTco.survival24mPct > rivalTco.survival24mPct
                            ? `+${primaryTco.survival24mPct - rivalTco.survival24mPct}pp primary`
                            : "Tie"}
                      </td>
                    </tr>
                    <tr className="syn-compare-winner">
                      <td className="syn-sans">True monthly cost</td>
                      <td>{formatCents(primaryTco.trueMonthlyCents, true)}/mo</td>
                      <td>{formatCents(rivalTco.trueMonthlyCents, true)}/mo</td>
                      <td className="syn-text-good">
                        {rivalTco.trueMonthlyCents < primaryTco.trueMonthlyCents
                          ? `${rivalBundle.displayName} saves ${formatCents(primaryTco.trueMonthlyCents - rivalTco.trueMonthlyCents, true)}/mo`
                          : primaryTco.trueMonthlyCents < rivalTco.trueMonthlyCents
                            ? `${bundle.displayName} saves ${formatCents(rivalTco.trueMonthlyCents - primaryTco.trueMonthlyCents, true)}/mo`
                            : "Tie"}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      </section>
    );
  },
});

const EvidenceQuote = defineComponent({
  name: "EvidenceQuote",
  description:
    "Verbatim sentence citation pinned by zero-based sourceIdx and sentenceIdx from real Monid responses.",
  props: z.object({
    sourceIdx: z.number(),
    sentenceIdx: z.number(),
    label: z.string(),
    siloTag: z.string(),
  }),
  component: function EvidenceQuote({ props }) {
    const ctx = useContext(WorkbenchContext);
    const [showOriginal, setShowOriginal] = useState(false);
    const src = ctx?.bundle.sources[props.sourceIdx];
    if (!src) return null;

    const hasTranslation = Boolean(src.translatedText && src.translatedText !== src.originalText);
    const bodyText = showOriginal || !hasTranslation ? src.originalText : src.translatedText!;
    const excerpt = splitSentences(bodyText)[props.sentenceIdx] ?? bodyText;

    return (
      <article className="syn-quote-col">
        <div className="syn-quote-top">
          <span className="syn-silo-tag syn-mono">{props.siloTag}</span>
          {hasTranslation && (
            <button
              type="button"
              className="syn-outline-sm"
              onClick={() => setShowOriginal((v) => !v)}
            >
              <Languages size={13} />
              <span>{showOriginal ? "English" : "Original CN"}</span>
            </button>
          )}
        </div>
        <h4 className="syn-quote-title">{props.label}</h4>
        <blockquote className="syn-quote-text">“{excerpt}”</blockquote>
        <div className="syn-quote-foot syn-mono">
          <span>{src.author}</span>
          <span>
            {src.provider} {src.runId.slice(0, 8)}
          </span>
          {safeHttpUrl(src.url) && (
            <a
              href={safeHttpUrl(src.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="syn-ext-link"
            >
              <span>Source</span>
              <ArrowUpRight size={13} />
            </a>
          )}
        </div>
      </article>
    );
  },
});

const SpareLead = defineComponent({
  name: "SpareLead",
  description: "Clickable Monid follow-up probe to fetch live aftermarket spare-part pricing.",
  props: z.object({
    failureId: z.string(),
    label: z.string(),
    searchQuery: z.string(),
    estimatedCostUsd: z.number(),
  }),
  component: function SpareLead({ props }) {
    const ctx = useContext(WorkbenchContext);
    if (!ctx) return null;
    const merged = Boolean(ctx.spareProbes[props.failureId]);
    const busy = ctx.busyAction === `spare:${props.failureId}`;
    return (
      <button
        type="button"
        className={`syn-lead-btn ${merged ? "is-merged" : ""}`}
        disabled={Boolean(ctx.busyAction)}
        onClick={() => ctx.onRunSpareProbe(props.failureId, props.searchQuery)}
      >
        <div className="syn-lead-main">
          <Wrench size={15} />
          <div>
            <strong>{props.label}</strong>
            <span>
              {merged
                ? "Verified spare merged into timeline & simulator"
                : "Monid live spare-part check"}
            </span>
          </div>
        </div>
        <span className="syn-lead-cost syn-mono">
          {busy ? "Running…" : merged ? "Merged" : `~$${props.estimatedCostUsd.toFixed(3)}`}
        </span>
      </button>
    );
  },
});

const RivalLead = defineComponent({
  name: "RivalLead",
  description:
    "Clickable Monid follow-up to audit a competing hardware SKU and merge a head-to-head comparison.",
  props: z.object({
    rivalSku: z.string(),
    rationale: z.string(),
    estimatedCostUsd: z.number(),
  }),
  component: function RivalLead({ props }) {
    const ctx = useContext(WorkbenchContext);
    if (!ctx) return null;
    const active = ctx.rivalBundle?.sku.toLowerCase() === props.rivalSku.toLowerCase();
    const busy = ctx.busyAction === `rival:${props.rivalSku}`;
    return (
      <button
        type="button"
        className={`syn-lead-btn ${active ? "is-merged" : ""}`}
        disabled={Boolean(ctx.busyAction)}
        onClick={() => ctx.onPitAgainstRival(props.rivalSku)}
      >
        <div className="syn-lead-main">
          <Scale size={15} />
          <div>
            <strong>Pit against {props.rivalSku}</strong>
            <span>{props.rationale}</span>
          </div>
        </div>
        <span className="syn-lead-cost syn-mono">
          {busy ? "Auditing…" : active ? "Active" : `~$${props.estimatedCostUsd.toFixed(3)}`}
        </span>
      </button>
    );
  },
});

const AuditSheet = defineComponent({
  name: "AuditSheet",
  description:
    "Root hardware longevity & TCO workbench rendered by OpenUI Lang 1.0 from multi-silo Monid evidence.",
  props: z.object({
    headline: z.string(),
    summary: z.string(),
    sku: z.string(),
    category: z.string(),
    callouts: z.array(CategoryCallout.ref),
    milestones: z.array(FailureMilestone.ref),
    simulator: z.optional(TcoSimulator.ref),
    quotes: z.array(EvidenceQuote.ref),
    leads: z.array(z.union([SpareLead.ref, RivalLead.ref])),
  }),
  component: function AuditSheet({ props, renderNode }) {
    const ctx = useContext(WorkbenchContext);
    if (!ctx) return null;
    const { bundle } = ctx;
    const completedRuns = bundle.receipts.filter((r) => r.status === "completed").length;
    const failoverCount = bundle.receipts.filter((r) => Boolean(r.fallbackFrom)).length;
    const heroArt = resolveHeroArtwork(bundle);

    return (
      <div className="syn-sheet">
        {/* 50/50 SPLIT HERO: Solid black editorial slab vs full-bleed risograph hardware art */}
        <section className="syn-hero-split" aria-label="Hardware dossier header">
          <div className="syn-hero-left">
            <h1 className="syn-hero-h1 syn-display">{props.headline}</h1>
            <p className="syn-hero-summary">{props.summary}</p>

            <form
              className="syn-hero-form"
              onSubmit={(e) => {
                e.preventDefault();
                ctx.onSubmitSku();
              }}
            >
              <div className="syn-hero-input-wrap">
                <Search size={16} />
                <input
                  type="text"
                  className="syn-hero-input"
                  aria-label="Hardware model SKU"
                  placeholder="Audit any model (Sony WH-1000XM5, Roborock Qrevo S, AirPods Max)"
                  value={ctx.skuInput}
                  onChange={(e) => ctx.onSkuInputChange(e.target.value)}
                />
              </div>
              <button type="submit" className="syn-hero-submit" disabled={ctx.loadingSku}>
                {ctx.loadingSku
                  ? ctx.mode === "live"
                    ? "Discovering silos…"
                    : "Streaming OpenUI…"
                  : ctx.mode === "live"
                    ? "Audit Live"
                    : "Run Audit"}
              </button>
            </form>

            <div className="syn-preset-bar" role="group" aria-label="Captured Monid presets">
              {HERO_PRESETS.map((preset) => {
                const selected = ctx.activePresetSlug === preset.slug;
                return (
                  <button
                    key={preset.slug}
                    type="button"
                    className={`syn-preset-btn ${selected ? "is-selected" : ""}`}
                    onClick={() => ctx.onSelectPreset(preset.slug, preset.label)}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className={`syn-hero-art ${heroArt.accentClass}`}>
            <img src={heroArt.src} alt={heroArt.alt} loading="eager" decoding="sync" />
          </div>
        </section>

        <hr className="syn-rule-heavy" />

        {/* Sub-hero editorial utility strip */}
        <div className="syn-subhero-bar">
          <div className="syn-subhero-meta">
            <span className="syn-meta-strong">{props.category}</span>
            <span className="syn-mono">Confidence: {bundle.economics.sampleConfidence}</span>
            {bundle.mode === "live" && <span className="syn-live-tag">Live Monid run</span>}
            {failoverCount > 0 && (
              <span className="syn-failover-inline">
                <ShieldAlert size={14} />
                <span>
                  {failoverCount} upstream outage{failoverCount > 1 ? "s" : ""} auto-recovered at
                  $0.00
                </span>
              </span>
            )}
          </div>

          <div className="syn-subhero-actions">
            <button type="button" className="syn-action-dark" onClick={ctx.onOpenReceipts}>
              <Receipt size={14} />
              <span className="syn-mono">
                {completedRuns} Monid runs ({formatMicroUsd(bundle.totalActualMicroUsd)})
              </span>
            </button>
            <button type="button" className="syn-action-outline" onClick={ctx.onOpenProgram}>
              <Code2 size={14} />
              <span>OpenUI Lang</span>
            </button>
            <button
              type="button"
              className={`syn-action-outline ${ctx.isWatched ? "is-watched" : ""}`}
              onClick={ctx.onSaveWatchlist}
            >
              <Bookmark size={14} />
              <span>{ctx.isWatched ? "Saved" : "Watch SKU"}</span>
            </button>
          </div>
        </div>

        {/* 3-COLUMN ARCHITECTURAL ACTUARIAL NUMBERS (vertical 1px rules, zero boxes) */}
        <section className="syn-metrics-band" aria-label="Actuarial market metrics">
          {renderNode(props.callouts)}
        </section>

        <hr className="syn-rule-heavy" />

        {/* ASYMMETRIC BLACK-SIDEBAR BAND #1: 24-Month Failure Timeline */}
        <section className="syn-split-band" aria-label="24-month failure timeline">
          <div className="syn-black-rail syn-timeline-rail">
            <h2 className="syn-rail-h">Failure Timeline</h2>
            <p className="syn-rail-copy">
              Post-warranty mechanical, thermal, and firmware faults ranked by failure impact and
              mapped across ownership months after day-one reviews fade.
            </p>
            <div className="syn-window-stack syn-mono">
              <div className="syn-window-row">
                <span>Sort order</span>
                <span>Impact first</span>
              </div>
              <div className="syn-window-row">
                <span>Logged modes</span>
                <span>{bundle.failures.length} faults</span>
              </div>
              <div className="syn-window-row">
                <span>OEM exposure</span>
                <span>
                  {formatCents(
                    bundle.failures.reduce((acc, f) => acc + f.oemRepairCents, 0),
                  )}
                </span>
              </div>
              <div className="syn-window-row">
                <span>DIY parts sum</span>
                <span>
                  {formatCents(
                    bundle.failures.reduce((acc, f) => {
                      const verified = ctx.spareProbes[f.id];
                      return acc + (verified ? verified.priceCents : f.diyPartCents);
                    }, 0),
                  )}
                </span>
              </div>
            </div>
          </div>

          <div className="syn-bone-pane syn-milestone-list">{renderNode(props.milestones)}</div>
        </section>

        {/* DATA-DRIVEN FOREST GREEN HAZARD BARCODE DIVIDER */}
        <hr className="syn-rule-heavy" />
        <SurvivalBarcodeBand bundle={bundle} tone="forest" />
        <hr className="syn-rule-heavy" />

        {/* ASYMMETRIC BLACK-SIDEBAR BAND #2: Interactive Zero-LLM TCO Simulator */}
        {props.simulator ? renderNode(props.simulator) : null}

        <hr className="syn-rule-heavy" />

        {/* ASYMMETRIC BLACK-SIDEBAR BAND #3: Deeper Evidence + Monid Follow-Up Probes */}
        <section className="syn-split-band" aria-label="Verbatim cross-silo evidence and probes">
          <div className="syn-black-rail syn-evidence-rail">
            <h2 className="syn-rail-h">Deeper Evidence</h2>
            <p className="syn-rail-copy">
              {bundle.sources.length} index-verified records across eBay Sold, Xiaohongshu,
              Bilibili, Reddit, App Store, and wholesale suppliers. Spend fractions of a cent on
              targeted follow-ups below.
            </p>
            <div className="syn-rail-cap syn-mono">
              Workflow cap: {formatMicroUsd(bundle.workflowCapMicroUsd)}
            </div>
            <div className="syn-lead-stack">{renderNode(props.leads)}</div>
          </div>

          <div className="syn-bone-pane syn-quote-grid">{renderNode(props.quotes)}</div>
        </section>
      </div>
    );
  },
});

export const library = createLibrary({
  root: "AuditSheet",
  components: [
    AuditSheet,
    CategoryCallout,
    FailureMilestone,
    TcoSimulator,
    EvidenceQuote,
    SpareLead,
    RivalLead,
  ],
});
