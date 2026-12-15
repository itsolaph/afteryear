"use client";

import { createLibrary, defineComponent } from "@openuidev/react-lang";
import {
  ArrowUpRight,
  Bookmark,
  CheckCircle2,
  Code2,
  ExternalLink,
  Languages,
  Layers,
  Receipt,
  Scale,
  ShieldAlert,
  Wrench,
} from "lucide-react";
import { createContext, useContext, useState } from "react";
import { z } from "zod/v4";
import { formatMicroUsd } from "../monid/budget";
import {
  computeTco,
  formatCents,
  type ExitStrategy,
  type PurchasePath,
  type RepairMode,
  type UsageIntensity,
} from "../tco";
import type { AuditBundle, SpareProbeResult } from "../types";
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

const WINDOW_ORDER = ["0-6m", "6-12m", "12-24m", "24m+"] as const;

const WINDOW_LABELS: Record<string, string> = {
  "0-6m": "Months 0–6",
  "6-12m": "Months 6–12",
  "12-24m": "Months 12–24",
  "24m+": "Month 24+",
};

const WINDOW_PCT: Record<string, number> = {
  "0-6m": 12,
  "6-12m": 36,
  "12-24m": 66,
  "24m+": 90,
};

const CategoryCallout = defineComponent({
  name: "CategoryCallout",
  description:
    "Actuarial metric callout grounded in a Monid source index (e.g. broken-unit eBay floor, resale median, or verified spare part).",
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
      <div className="ay-metric-card">
        <div className="ay-metric-card-label">{props.title}</div>
        <div className="ay-metric-card-value ay-mono">{props.metricValue}</div>
        <p className="ay-metric-card-context">{props.metricContext}</p>
        {src && (
          <div className="ay-metric-card-src ay-mono">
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
      <article className={`ay-milestone ay-sev-${props.severity}`} data-failure-id={props.id}>
        <div className="ay-milestone-head">
          <div className="ay-milestone-title-group">
            <span className={`ay-pill ay-pill-${props.severity}`}>
              {WINDOW_LABELS[props.window] ?? props.window}
            </span>
            <h3 className="ay-milestone-title">{props.component}</h3>
          </div>
          <div className="ay-milestone-costs ay-mono">
            {oemCents > 0 ? (
              <>
                <span className="ay-cost-oem">OEM {formatCents(oemCents)}</span>
                <span className="ay-cost-diy">
                  DIY {formatCents(effectiveDiyCents, effectiveDiyCents < 2000)}
                </span>
              </>
            ) : (
              <span className="ay-cost-sw">Software regression</span>
            )}
          </div>
        </div>

        <div className="ay-track-bar" aria-hidden="true">
          <div className="ay-track-fill" style={{ width: `${posPct}%` }} />
          <span className="ay-track-marker" style={{ left: `${posPct}%` }} />
        </div>

        <p className="ay-milestone-mech">{props.mechanism}</p>

        <div className="ay-milestone-meta">
          <span className="ay-meta-chip ay-mono">{props.evidenceCount} reports indexed</span>
          <span className="ay-meta-chip">DIY difficulty: {props.diyDifficulty}</span>
          {savingsCents >= 2000 && (
            <span className="ay-meta-chip ay-meta-good ay-mono">
              Saves {formatCents(savingsCents)} vs OEM
            </span>
          )}
          <button
            type="button"
            className="ay-link-btn"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
          >
            {expanded ? "Hide evidence" : "Inspect evidence"}
          </button>
        </div>

        {verifiedSpare && (
          <div className="ay-spare-merged">
            <div className="ay-spare-merged-head">
              <CheckCircle2 size={15} />
              <strong>Verified spare part merged via Monid</strong>
              <span className="ay-mono ay-spare-cost">
                {formatCents(verifiedSpare.priceCents, true)}
              </span>
            </div>
            <p className="ay-spare-title">{verifiedSpare.title}</p>
            <div className="ay-spare-foot ay-mono">
              <span>{verifiedSpare.vendor}</span>
              <span>run {verifiedSpare.receipt.runId.slice(0, 10)}</span>
              <span>{formatMicroUsd(verifiedSpare.receipt.actualMicroUsd)}</span>
              {safeHttpUrl(verifiedSpare.url) && (
                <a
                  href={safeHttpUrl(verifiedSpare.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ay-ext-link"
                >
                  <span>Listing</span>
                  <ExternalLink size={12} />
                </a>
              )}
            </div>
          </div>
        )}

        {expanded && src && (
          <div className="ay-evidence-box">
            <div className="ay-evidence-top">
              <span className="ay-evidence-author">{src.author}</span>
              <span className="ay-evidence-prov ay-mono">
                {src.provider} {src.endpoint}
              </span>
              {hasTranslation && (
                <button
                  type="button"
                  className="ay-lang-btn"
                  onClick={() => setShowOriginal((v) => !v)}
                >
                  <Languages size={13} />
                  <span>{showOriginal ? "Show English" : "Original CN"}</span>
                </button>
              )}
            </div>
            <blockquote className="ay-quote-text">“{citedSentence}”</blockquote>
            <div className="ay-evidence-foot">
              <span className="ay-mono ay-run-tag">run {src.runId.slice(0, 12)}</span>
              {safeHttpUrl(src.url) && (
                <a
                  href={safeHttpUrl(src.url)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ay-ext-link"
                >
                  <span>Open source</span>
                  <ArrowUpRight size={13} />
                </a>
              )}
              {oemCents > 0 && ctx && !verifiedSpare && (
                <button
                  type="button"
                  className="ay-action-inline"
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

    // Incorporate any merged live spare-part prices directly into local TCO math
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
      <section className="ay-simulator" aria-label="True ownership cost simulator">
        <div className="ay-sim-header">
          <div>
            <h2 className="ay-section-h">True ownership simulator</h2>
            <p className="ay-section-sub">
              Drag any parameter below. All math recalculates deterministically in integer cents.
            </p>
          </div>
          <div className="ay-zero-llm ay-mono" data-recalc-count={tcoState.recalcCount}>
            <span>LLM calls: 0</span>
            <span>Local recalcs: {tcoState.recalcCount}</span>
          </div>
        </div>

        <div className="ay-sim-grid">
          <div className="ay-sim-controls">
            <div className="ay-control-group">
              <div className="ay-control-label-row">
                <label htmlFor="ay-horizon-slider">Ownership horizon</label>
                <span className="ay-mono ay-control-val">{tcoState.horizonMonths} months</span>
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
              <div className="ay-slider-ticks ay-mono">
                <span>12m</span>
                <span>24m</span>
                <span>36m</span>
                <span>48m</span>
              </div>
            </div>

            <div className="ay-control-group">
              <span className="ay-control-label">Purchase path</span>
              <div className="ay-seg-row" role="group" aria-label="Purchase path">
                {(
                  [
                    ["new", `Buy New (${formatCents(bundle.economics.retailNewCents)})`],
                    ["refurb", `Refurb (${formatCents(bundle.economics.refurbMarketCents)})`],
                  ] as const
                ).map(([val, label]) => (
                  <button
                    key={val}
                    type="button"
                    className={`ay-seg-btn ${tcoState.purchasePath === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.purchasePath === val}
                    onClick={() => updateTcoState({ purchasePath: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="ay-control-group">
              <span className="ay-control-label">Usage intensity</span>
              <div className="ay-seg-row" role="group" aria-label="Usage intensity">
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
                    className={`ay-seg-btn ${tcoState.usageIntensity === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.usageIntensity === val}
                    onClick={() => updateTcoState({ usageIntensity: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="ay-control-group">
              <span className="ay-control-label">Repair strategy</span>
              <div className="ay-seg-row" role="group" aria-label="Repair strategy">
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
                    className={`ay-seg-btn ${tcoState.repairMode === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.repairMode === val}
                    onClick={() => updateTcoState({ repairMode: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="ay-control-group">
              <span className="ay-control-label">Exit strategy (eBay sold comps)</span>
              <div className="ay-seg-row" role="group" aria-label="Exit strategy">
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
                    className={`ay-seg-btn ${tcoState.exitStrategy === val ? "is-active" : ""}`}
                    aria-pressed={tcoState.exitStrategy === val}
                    onClick={() => updateTcoState({ exitStrategy: val })}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="ay-sim-readout">
            <div className="ay-readout-hero">
              <div>
                <div className="ay-readout-label">True net cost per month</div>
                <div className="ay-readout-big ay-mono" data-testid="true-monthly">
                  {formatCents(primaryTco.trueMonthlyCents, true)}
                  <span className="ay-readout-unit">/mo</span>
                </div>
              </div>
              <div className={`ay-verdict-badge ay-verdict-${primaryTco.verdict}`}>
                {primaryTco.verdictLabel}
              </div>
            </div>

            <p className="ay-verdict-reason">{primaryTco.verdictReason}</p>

            <div className="ay-kpi-strip">
              <div className="ay-kpi-cell">
                <span className="ay-kpi-label">24m survival</span>
                <strong className="ay-mono ay-kpi-num">{primaryTco.survival24mPct}%</strong>
              </div>
              <div className="ay-kpi-cell">
                <span className="ay-kpi-label">Expected repair</span>
                <strong className="ay-mono ay-kpi-num">
                  {formatCents(primaryTco.expectedRepairCents, true)}
                </strong>
              </div>
              <div className="ay-kpi-cell">
                <span className="ay-kpi-label">DIY savings</span>
                <strong className="ay-mono ay-kpi-num ay-text-good">
                  {formatCents(primaryTco.diySavingsCents)}
                </strong>
              </div>
              <div className="ay-kpi-cell">
                <span className="ay-kpi-label">Break-even refurb</span>
                <strong className="ay-mono ay-kpi-num">
                  {formatCents(primaryTco.breakEvenRefurbCents)}
                </strong>
              </div>
            </div>

            <div className="ay-breakdown">
              <div className="ay-breakdown-bar" role="img" aria-label="Cost share breakdown">
                <div className="ay-bar-upfront" style={{ width: `${upfrontPct}%` }} />
                <div className="ay-bar-repair" style={{ width: `${repairPct}%` }} />
              </div>
              <dl className="ay-breakdown-rows ay-mono">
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
                  <dd className="ay-text-good">
                    -{formatCents(primaryTco.netExitRecoveryCents, true)}
                  </dd>
                </div>
                <div className="ay-breakdown-total">
                  <dt>Net {tcoState.horizonMonths}-month total</dt>
                  <dd>{formatCents(primaryTco.netTotalCents, true)}</dd>
                </div>
              </dl>
            </div>
          </div>
        </div>

        {rivalBundle && rivalTco && (
          <div className="ay-rival-board" data-testid="rival-comparison">
            <div className="ay-rival-head">
              <div className="ay-rival-title">
                <Scale size={17} />
                <h3>
                  Head-to-head: {bundle.displayName} vs {rivalBundle.displayName}
                </h3>
              </div>
              <button type="button" className="ay-link-btn" onClick={ctx.onClearRival}>
                Clear rival
              </button>
            </div>
            <p className="ay-rival-note">
              Both units share your live sliders above ({tcoState.horizonMonths}m,{" "}
              {tcoState.repairMode.toUpperCase()}, {tcoState.exitStrategy.replace("_", " ")}), with
              zero extra LLM calls.
            </p>
            <div className="ay-table-wrap">
              <table className="ay-compare-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>{bundle.displayName}</th>
                    <th>{rivalBundle.displayName}</th>
                    <th>Delta</th>
                  </tr>
                </thead>
                <tbody className="ay-mono">
                  <tr>
                    <td className="ay-sans">Retail price</td>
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
                    <td className="ay-sans">eBay working resale</td>
                    <td>{formatCents(bundle.economics.ebayWorkingMedianCents)}</td>
                    <td>{formatCents(rivalBundle.economics.ebayWorkingMedianCents)}</td>
                    <td className="ay-text-good">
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
                    <td className="ay-sans">eBay For-Parts count</td>
                    <td>{bundle.economics.ebayForPartsCount} sold</td>
                    <td>{rivalBundle.economics.ebayForPartsCount} sold</td>
                    <td>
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
                    <td className="ay-sans">24m survival estimate</td>
                    <td>{primaryTco.survival24mPct}%</td>
                    <td>{rivalTco.survival24mPct}%</td>
                    <td>
                      {rivalTco.survival24mPct > primaryTco.survival24mPct
                        ? `+${rivalTco.survival24mPct - primaryTco.survival24mPct}pp rival`
                        : primaryTco.survival24mPct > rivalTco.survival24mPct
                          ? `+${primaryTco.survival24mPct - rivalTco.survival24mPct}pp primary`
                          : "Tie"}
                    </td>
                  </tr>
                  <tr className="ay-compare-winner">
                    <td className="ay-sans">True monthly cost</td>
                    <td>{formatCents(primaryTco.trueMonthlyCents, true)}/mo</td>
                    <td>{formatCents(rivalTco.trueMonthlyCents, true)}/mo</td>
                    <td className="ay-text-good">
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
      <article className="ay-quote-card">
        <div className="ay-quote-top">
          <span className="ay-silo-tag">{props.siloTag}</span>
          {hasTranslation && (
            <button
              type="button"
              className="ay-lang-btn"
              onClick={() => setShowOriginal((v) => !v)}
            >
              <Languages size={13} />
              <span>{showOriginal ? "English" : "Original CN"}</span>
            </button>
          )}
        </div>
        <h4 className="ay-quote-title">{props.label}</h4>
        <blockquote className="ay-quote-text">“{excerpt}”</blockquote>
        <div className="ay-quote-foot ay-mono">
          <span>{src.author}</span>
          <span>
            {src.provider} {src.runId.slice(0, 8)}
          </span>
          {safeHttpUrl(src.url) && (
            <a
              href={safeHttpUrl(src.url)}
              target="_blank"
              rel="noopener noreferrer"
              className="ay-ext-link"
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
    const done = Boolean(ctx.spareProbes[props.failureId]);
    const busy = ctx.busyAction === `spare:${props.failureId}`;
    return (
      <button
        type="button"
        className={`ay-lead-btn ${done ? "is-done" : ""}`}
        disabled={Boolean(ctx.busyAction)}
        onClick={() => ctx.onRunSpareProbe(props.failureId, props.searchQuery)}
      >
        <div className="ay-lead-main">
          <Wrench size={16} />
          <div>
            <strong>{props.label}</strong>
            <span>
              {done
                ? "Verified spare merged into timeline & simulator"
                : `Monid live spare-part check`}
            </span>
          </div>
        </div>
        <span className="ay-lead-cost ay-mono">
          {busy ? "Running…" : done ? "Merged" : `~$${props.estimatedCostUsd.toFixed(3)}`}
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
        className={`ay-lead-btn ${active ? "is-done" : ""}`}
        disabled={Boolean(ctx.busyAction)}
        onClick={() => ctx.onPitAgainstRival(props.rivalSku)}
      >
        <div className="ay-lead-main">
          <Scale size={16} />
          <div>
            <strong>Pit against {props.rivalSku}</strong>
            <span>{props.rationale}</span>
          </div>
        </div>
        <span className="ay-lead-cost ay-mono">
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

    return (
      <div className="ay-sheet">
        <header className="ay-sheet-head">
          <div className="ay-sheet-title-col">
            <h1 className="ay-headline">{props.headline}</h1>
            <p className="ay-summary">{props.summary}</p>
            <div className="ay-meta-inline">
              {bundle.mode === "live" && (
                <span className="ay-mode-badge is-live">Live Monid run</span>
              )}
              <span>{props.category}</span>
              <span className="ay-mono">Confidence: {bundle.economics.sampleConfidence}</span>
            </div>
          </div>

          <div className="ay-sheet-actions">
            <button type="button" className="ay-tool-btn" onClick={ctx.onOpenReceipts}>
              <Receipt size={15} />
              <span className="ay-mono">
                {completedRuns} Monid runs ({formatMicroUsd(bundle.totalActualMicroUsd)})
              </span>
            </button>
            <button type="button" className="ay-tool-btn" onClick={ctx.onOpenProgram}>
              <Code2 size={15} />
              <span>OpenUI Lang</span>
            </button>
            <button
              type="button"
              className={`ay-tool-btn ${ctx.isWatched ? "is-watched" : ""}`}
              onClick={ctx.onSaveWatchlist}
            >
              <Bookmark size={15} />
              <span>{ctx.isWatched ? "Saved" : "Watch SKU"}</span>
            </button>
          </div>
        </header>

        {failoverCount > 0 && (
          <div className="ay-failover-banner">
            <ShieldAlert size={15} />
            <span>
              Monid route policy automatically recovered from {failoverCount} upstream outage
              {failoverCount > 1 ? "s" : ""} at $0.00 failed-call charge.
            </span>
            <button type="button" className="ay-link-btn" onClick={ctx.onOpenReceipts}>
              Inspect route trace
            </button>
          </div>
        )}

        <section className="ay-metric-grid" aria-label="Actuarial market metrics">
          {renderNode(props.callouts)}
        </section>

        <section className="ay-panel" aria-label="24-month failure timeline">
          <div className="ay-panel-head">
            <div>
              <h2 className="ay-section-h">24-month failure timeline</h2>
              <p className="ay-section-sub">
                Documented wear points after day-one reviews fade, ordered across ownership windows.
              </p>
            </div>
            <div className="ay-window-legend ay-mono" aria-hidden="true">
              {WINDOW_ORDER.map((w) => (
                <span key={w}>{w}</span>
              ))}
            </div>
          </div>
          <div className="ay-milestone-list">{renderNode(props.milestones)}</div>
        </section>

        {props.simulator ? renderNode(props.simulator) : null}

        <section className="ay-panel" aria-label="Monid follow-up probes">
          <div className="ay-panel-head">
            <div>
              <h2 className="ay-section-h">Targeted Monid follow-ups</h2>
              <p className="ay-section-sub">
                Spend a fraction of a cent only on the specific rival or spare part you want to
                verify. Results merge directly onto this screen.
              </p>
            </div>
            <span className="ay-mono ay-cap-pill">
              Cap {formatMicroUsd(bundle.workflowCapMicroUsd)}
            </span>
          </div>
          <div className="ay-lead-grid">{renderNode(props.leads)}</div>
        </section>

        <section className="ay-panel" aria-label="Cross-silo verbatim citations">
          <div className="ay-panel-head">
            <div>
              <h2 className="ay-section-h">Verbatim cross-silo evidence</h2>
              <p className="ay-section-sub">
                Index-verified excerpts from eBay Sold, Bilibili, Xiaohongshu, Reddit, App Store,
                and aftermarket suppliers.
              </p>
            </div>
            <span className="ay-mono ay-cap-pill">
              <Layers size={13} />
              <span>{bundle.sources.length} sources</span>
            </span>
          </div>
          <div className="ay-quote-grid">{renderNode(props.quotes)}</div>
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
