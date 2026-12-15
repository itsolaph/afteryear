"use client";

import { Renderer } from "@openuidev/react-lang";
import { Bookmark, Check, Copy, Wallet, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { RECORDED_AUDITS } from "@/lib/fixtures/recorded";
import { formatMicroUsd, usdToMicroUsd } from "@/lib/monid/budget";
import { library, WorkbenchContext, type SharedTcoState } from "@/lib/openui/library";
import { chunkOpenUIProgram } from "@/lib/openui/program";
import { computeTco, formatCents } from "@/lib/tco";
import type { AuditBundle, AuditMode, SpareProbeResult, WatchlistEntry } from "@/lib/types";

const WATCHLIST_KEY = "afteryear.watchlist.v1";

interface StatusPayload {
  liveAvailable: boolean;
  walletBalanceMicroUsd: number | null;
  defaultMaxWorkflowUsd: number;
}

const DEFAULT_BUNDLE = RECORDED_AUDITS["sony-wh-1000xm5"];

function FooterVermilionBarcode() {
  const bars = Array.from({ length: 108 }, (_, i) => {
    const t = i / 107;
    const density = Math.abs(Math.sin(t * Math.PI * 5.2) * Math.cos(t * Math.PI * 2.7));
    const w = density > 0.52 ? 5.5 : density > 0.25 ? 3 : 1.5;
    const h = 44 + Math.round(density * 52);
    const y = Math.round((96 - h) * 0.5);
    return { x: i * 11 + 2, y, w, h };
  });

  return (
    <div className="syn-footer-barcode" aria-hidden="true">
      <svg viewBox="0 0 1190 96" preserveAspectRatio="none" className="syn-barcode-svg">
        {bars.map((b, idx) => (
          <rect key={idx} x={b.x} y={b.y} width={b.w} height={b.h} />
        ))}
      </svg>
    </div>
  );
}

export default function HomePage() {
  const [bundle, setBundle] = useState<AuditBundle>(DEFAULT_BUNDLE);
  const [streamedProgram, setStreamedProgram] = useState<string>(DEFAULT_BUNDLE.program);
  const [isStreaming, setIsStreaming] = useState<boolean>(false);

  const [rivalBundle, setRivalBundle] = useState<AuditBundle | null>(null);
  const [spareProbes, setSpareProbes] = useState<Record<string, SpareProbeResult>>({});
  const [mode, setMode] = useState<AuditMode>("recorded");
  const [maxWorkflowUsd, setMaxWorkflowUsd] = useState<number>(0.05);
  const [skuInput, setSkuInput] = useState<string>(DEFAULT_BUNDLE.sku);
  const [statusInfo, setStatusInfo] = useState<StatusPayload>({
    liveAvailable: false,
    walletBalanceMicroUsd: null,
    defaultMaxWorkflowUsd: 0.05,
  });

  const [loadingSku, setLoadingSku] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [copiedProgram, setCopiedProgram] = useState<boolean>(false);
  const [watchlist, setWatchlist] = useState<WatchlistEntry[]>([]);

  const [tcoState, setTcoState] = useState<SharedTcoState>({
    horizonMonths: 24,
    usageIntensity: "daily",
    repairMode: "oem",
    exitStrategy: "resell_working",
    purchasePath: "new",
    recalcCount: 0,
  });

  const receiptsDialogRef = useRef<HTMLDialogElement>(null);
  const programDialogRef = useRef<HTMLDialogElement>(null);
  const streamTimerRef = useRef<number | null>(null);
  const auditAbortRef = useRef<AbortController | null>(null);
  const activeSkuRef = useRef<string>(DEFAULT_BUNDLE.sku);

  useEffect(() => {
    fetch("/api/status")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: StatusPayload | null) => {
        if (d) setStatusInfo(d);
      })
      .catch(() => {});

    try {
      const raw = localStorage.getItem(WATCHLIST_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as WatchlistEntry[];
        if (Array.isArray(parsed)) setWatchlist(parsed);
      }
    } catch {
      // Ignore storage errors in private browsing
    }
  }, []);

  const streamNewBundle = useCallback((next: AuditBundle) => {
    if (streamTimerRef.current !== null) {
      window.clearInterval(streamTimerRef.current);
      streamTimerRef.current = null;
    }
    activeSkuRef.current = next.sku;
    setBundle(next);
    setRivalBundle(null);
    setSpareProbes({});

    const lines = chunkOpenUIProgram(next.program);
    if (lines.length <= 2) {
      setStreamedProgram(next.program);
      setIsStreaming(false);
      return;
    }

    setIsStreaming(true);
    let idx = 1;
    setStreamedProgram(lines.slice(0, idx).join("\n"));
    streamTimerRef.current = window.setInterval(() => {
      idx += 2;
      if (idx >= lines.length) {
        setStreamedProgram(next.program);
        setIsStreaming(false);
        if (streamTimerRef.current !== null) {
          window.clearInterval(streamTimerRef.current);
          streamTimerRef.current = null;
        }
      } else {
        setStreamedProgram(lines.slice(0, idx).join("\n"));
      }
    }, 55);
  }, []);

  useEffect(() => {
    return () => {
      if (streamTimerRef.current !== null) {
        window.clearInterval(streamTimerRef.current);
      }
      auditAbortRef.current?.abort();
    };
  }, []);

  const updateTcoState = useCallback(
    (patch: Partial<Omit<SharedTcoState, "recalcCount">>) => {
      setTcoState((prev) => ({
        ...prev,
        ...patch,
        recalcCount: prev.recalcCount + 1,
      }));
    },
    [],
  );

  const runAudit = useCallback(
    async (targetSku: string, targetMode: AuditMode = mode) => {
      const clean = targetSku.trim();
      if (!clean) return;
      auditAbortRef.current?.abort();
      const controller = new AbortController();
      auditAbortRef.current = controller;
      setErrorMsg("");
      setLoadingSku(true);
      try {
        const res = await fetch("/api/audit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            sku: clean,
            mode: targetMode,
            maxWorkflowUsd,
          }),
        });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) {
          throw new Error(data.error || "Audit failed.");
        }
        const nextBundle = data as AuditBundle;
        setSkuInput(nextBundle.sku);
        if (nextBundle.mode === "live" && nextBundle.walletBalanceMicroUsd !== undefined) {
          setStatusInfo((prev) => ({
            ...prev,
            walletBalanceMicroUsd: nextBundle.walletBalanceMicroUsd ?? prev.walletBalanceMicroUsd,
          }));
        }
        streamNewBundle(nextBundle);
      } catch (err) {
        if (controller.signal.aborted) return;
        setErrorMsg(err instanceof Error ? err.message : "Could not complete audit.");
      } finally {
        if (auditAbortRef.current === controller) {
          setLoadingSku(false);
        }
      }
    },
    [maxWorkflowUsd, mode, streamNewBundle],
  );

  const handleSelectPreset = useCallback(
    (slug: string, label: string) => {
      const next = RECORDED_AUDITS[slug];
      if (mode === "recorded" && next) {
        auditAbortRef.current?.abort();
        setLoadingSku(false);
        setSkuInput(next.sku);
        setErrorMsg("");
        streamNewBundle(next);
      } else {
        runAudit(next?.sku ?? label, mode);
      }
    },
    [mode, runAudit, streamNewBundle],
  );

  const handleRunSpareProbe = useCallback(
    async (failureId: string, query: string) => {
      const requestSku = bundle.sku;
      setErrorMsg("");
      setBusyAction(`spare:${failureId}`);
      try {
        const res = await fetch("/api/spare", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sku: requestSku,
            failureId,
            query,
            mode,
            maxCostUsd: 0.012,
          }),
        });
        const data = await res.json();
        if (activeSkuRef.current !== requestSku) return;
        if (!res.ok) {
          throw new Error(data.error || "Spare-part check failed.");
        }
        const probe = data as SpareProbeResult;
        setSpareProbes((prev) => ({ ...prev, [failureId]: probe }));
        setBundle((prev) =>
          prev.sku !== requestSku
            ? prev
            : {
                ...prev,
                receipts: [...prev.receipts, probe.receipt],
                totalActualMicroUsd: prev.totalActualMicroUsd + probe.receipt.actualMicroUsd,
              },
        );
      } catch (err) {
        if (activeSkuRef.current !== requestSku) return;
        setErrorMsg(err instanceof Error ? err.message : "Could not verify spare part.");
      } finally {
        setBusyAction(null);
      }
    },
    [bundle.sku, mode],
  );

  const handlePitAgainstRival = useCallback(
    async (rivalSku: string) => {
      const requestSku = bundle.sku;
      setErrorMsg("");
      setBusyAction(`rival:${rivalSku}`);
      try {
        const res = await fetch("/api/audit", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sku: rivalSku,
            mode,
            maxWorkflowUsd,
          }),
        });
        const data = await res.json();
        if (activeSkuRef.current !== requestSku) return;
        if (!res.ok) {
          throw new Error(data.error || "Rival audit failed.");
        }
        const rival = data as AuditBundle;
        setRivalBundle(rival);
        if (rival.mode === "live" && rival.walletBalanceMicroUsd !== undefined) {
          setStatusInfo((prev) => ({
            ...prev,
            walletBalanceMicroUsd: rival.walletBalanceMicroUsd ?? prev.walletBalanceMicroUsd,
          }));
        }
      } catch (err) {
        if (activeSkuRef.current !== requestSku) return;
        setErrorMsg(err instanceof Error ? err.message : "Could not audit rival SKU.");
      } finally {
        setBusyAction(null);
      }
    },
    [bundle.sku, maxWorkflowUsd, mode],
  );

  const openReceipts = useCallback(() => {
    const dlg = receiptsDialogRef.current;
    if (!dlg) return;
    dlg.showModal();
    const body = dlg.querySelector(".syn-dialog-body");
    if (body) body.scrollTop = 0;
  }, []);

  const openProgram = useCallback(() => {
    const dlg = programDialogRef.current;
    if (!dlg) return;
    dlg.showModal();
    const body = dlg.querySelector(".syn-dialog-body");
    if (body) body.scrollTop = 0;
  }, []);

  const isWatched = watchlist.some((w) => w.sku.toLowerCase() === bundle.sku.toLowerCase());

  const handleSaveWatchlist = useCallback(() => {
    const effectiveFailures = bundle.failures.map((f) =>
      spareProbes[f.id] ? { ...f, diyPartCents: spareProbes[f.id].priceCents } : f,
    );
    const tco = computeTco({
      horizonMonths: tcoState.horizonMonths,
      usageIntensity: tcoState.usageIntensity,
      repairMode: tcoState.repairMode,
      exitStrategy: tcoState.exitStrategy,
      purchasePath: tcoState.purchasePath,
      failures: effectiveFailures,
      economics: bundle.economics,
    });
    setWatchlist((prev) => {
      const exists = prev.some((w) => w.sku.toLowerCase() === bundle.sku.toLowerCase());
      const next = exists
        ? prev.filter((w) => w.sku.toLowerCase() !== bundle.sku.toLowerCase())
        : [
            {
              sku: bundle.sku,
              displayName: bundle.displayName,
              category: bundle.category,
              savedAt: new Date().toISOString().slice(0, 10),
              trueMonthlyCents: tco.trueMonthlyCents,
              ebayForPartsMedianCents: bundle.economics.ebayForPartsMedianCents,
              ebayWorkingMedianCents: bundle.economics.ebayWorkingMedianCents,
              ebayForPartsCount: bundle.economics.ebayForPartsCount,
              verdictLabel: tco.verdictLabel,
            },
            ...prev,
          ].slice(0, 6);
      try {
        localStorage.setItem(WATCHLIST_KEY, JSON.stringify(next));
      } catch {
        // Ignore
      }
      return next;
    });
  }, [bundle, spareProbes, tcoState]);

  const activePresetSlug =
    Object.entries(RECORDED_AUDITS).find(
      ([, b]) => b.sku.toLowerCase() === bundle.sku.toLowerCase(),
    )?.[0] ?? null;

  const activeTotalMicroUsd =
    bundle.totalActualMicroUsd + (rivalBundle?.totalActualMicroUsd ?? 0);

  return (
    <div className="syn-shell">
      <div className="syn-top-bar-rule" aria-hidden="true" />

      {/* EDITORIAL MASTHEAD: stacked condensed wordmark left + 4-row rule-divided control rail right */}
      <header className="syn-masthead">
        <div className="syn-wordmark-col">
          <div className="syn-wordmark syn-display">
            <span>AFTER</span>
            <span>YEAR</span>
          </div>
          <p className="syn-wordmark-sub">
            24-month hardware survival dossier powered by OpenUI Lang 1.0 and Monid.
          </p>
        </div>

        <nav className="syn-nav-rail syn-nav-rail-desktop" aria-label="Workbench transport and inspectors">
          <div className="syn-nav-row">
            <span className="syn-nav-key">Transport</span>
            <div className="syn-mode-inline" role="group" aria-label="Monid transport mode">
              <button
                type="button"
                className={`syn-mode-link ${mode === "recorded" ? "is-active" : ""}`}
                aria-pressed={mode === "recorded"}
                onClick={() => {
                  setMode("recorded");
                  setErrorMsg("");
                }}
              >
                Recorded Replay
              </button>
              <button
                type="button"
                className={`syn-mode-link ${mode === "live" ? "is-active" : ""}`}
                aria-pressed={mode === "live"}
                onClick={() => {
                  setMode("live");
                  setErrorMsg("");
                }}
              >
                Live Monid
              </button>
            </div>
          </div>

          <div className="syn-nav-row">
            <label htmlFor="syn-cap-select" className="syn-nav-key">
              Budget cap
            </label>
            <select
              id="syn-cap-select"
              className="syn-cap-select syn-mono"
              value={maxWorkflowUsd}
              onChange={(e) => setMaxWorkflowUsd(Number(e.target.value))}
            >
              <option value={0.03}>Cap $0.03</option>
              <option value={0.05}>Cap $0.05</option>
              <option value={0.08}>Cap $0.08</option>
            </select>
          </div>

          <div className="syn-nav-row">
            <span className="syn-nav-key">Monid balance</span>
            <button type="button" className="syn-nav-trigger syn-mono" onClick={openReceipts}>
              <Wallet size={13} />
              <span>
                {statusInfo.walletBalanceMicroUsd !== null
                  ? `Wallet ${formatMicroUsd(statusInfo.walletBalanceMicroUsd)}`
                  : mode === "live"
                    ? "Monid key needed"
                    : "Zero-key replay"}
              </span>
            </button>
          </div>

          <div className="syn-nav-row">
            <span className="syn-nav-key">Active dossier</span>
            <button type="button" className="syn-nav-trigger syn-mono" onClick={openReceipts}>
              {bundle.sources.length} records · {formatMicroUsd(activeTotalMicroUsd)}
            </button>
          </div>
        </nav>

        <details className="syn-mobile-nav">
          <summary className="syn-mobile-nav-summary syn-mono">
            <span>
              {mode === "recorded" ? "Recorded Replay" : "Live Monid"} · Cap $
              {maxWorkflowUsd.toFixed(2)}
            </span>
            <span>Settings ▾</span>
          </summary>
          <div className="syn-mobile-nav-body">
            <div className="syn-nav-row">
              <span className="syn-nav-key">Transport</span>
              <div className="syn-mode-inline" role="group" aria-label="Mobile Monid transport mode">
                <button
                  type="button"
                  className={`syn-mode-link ${mode === "recorded" ? "is-active" : ""}`}
                  onClick={() => {
                    setMode("recorded");
                    setErrorMsg("");
                  }}
                >
                  Recorded
                </button>
                <button
                  type="button"
                  className={`syn-mode-link ${mode === "live" ? "is-active" : ""}`}
                  onClick={() => {
                    setMode("live");
                    setErrorMsg("");
                  }}
                >
                  Live Monid
                </button>
              </div>
            </div>
            <div className="syn-nav-row">
              <span className="syn-nav-key">Monid balance</span>
              <button type="button" className="syn-nav-trigger syn-mono" onClick={openReceipts}>
                <Wallet size={13} />
                <span>
                  {statusInfo.walletBalanceMicroUsd !== null
                    ? `Wallet ${formatMicroUsd(statusInfo.walletBalanceMicroUsd)}`
                    : "Zero-key replay"}
                </span>
              </button>
            </div>
          </div>
        </details>
      </header>

      <hr className="syn-rule-heavy" />

      <main className="syn-main">
        {errorMsg && (
          <div className="syn-error-banner" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="syn-text-btn" onClick={() => setErrorMsg("")}>
              Dismiss
            </button>
          </div>
        )}

        <WorkbenchContext.Provider
          value={{
            bundle,
            rivalBundle,
            mode,
            skuInput,
            loadingSku,
            onSkuInputChange: setSkuInput,
            onSubmitSku: () => runAudit(skuInput, mode),
            onSelectPreset: handleSelectPreset,
            activePresetSlug,
            tcoState,
            updateTcoState,
            spareProbes,
            busyAction,
            onRunSpareProbe: handleRunSpareProbe,
            onPitAgainstRival: handlePitAgainstRival,
            onClearRival: () => setRivalBundle(null),
            onOpenReceipts: openReceipts,
            onOpenProgram: openProgram,
            onSaveWatchlist: handleSaveWatchlist,
            isWatched,
          }}
        >
          <Renderer library={library} response={streamedProgram} isStreaming={isStreaming} />
        </WorkbenchContext.Provider>

        {watchlist.length > 0 && (
          <>
            <hr className="syn-rule-heavy" />
            <section className="syn-watchlist" aria-label="Saved hardware watchlist">
              <div className="syn-watchlist-head">
                <div className="syn-watchlist-title">
                  <Bookmark size={16} />
                  <h2>Saved watchlist</h2>
                </div>
                <p>Stored locally in your browser. Reopen anytime to check resale drift.</p>
              </div>
              <div className="syn-watchlist-grid">
                {watchlist.map((item) => (
                  <div key={item.sku} className="syn-watch-item">
                    <strong>{item.displayName}</strong>
                    <span className="syn-mono">{formatCents(item.trueMonthlyCents, true)}/mo</span>
                    <span className="syn-mono syn-muted">{item.savedAt}</span>
                    <button
                      type="button"
                      className="syn-text-btn"
                      onClick={() => runAudit(item.sku, mode)}
                    >
                      Re-open
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </main>

      {/* VERMILION BARCODE & 4-COLUMN RULE DIRECTORY FOOTER */}
      <footer className="syn-footer">
        <FooterVermilionBarcode />
        <hr className="syn-rule-heavy" />
        <div className="syn-footer-cols">
          <div className="syn-footer-brand">
            <div className="syn-wordmark syn-wordmark-sm syn-display">
              <span>AFTER</span>
              <span>YEAR</span>
            </div>
            <p className="syn-footer-note">Captured live via Monid on 2026-12-15.</p>
          </div>

          <div className="syn-footer-list">
            <a href="https://www.openui.com" target="_blank" rel="noopener noreferrer">
              OpenUI Lang 1.0
            </a>
            <a href="https://monid.ai" target="_blank" rel="noopener noreferrer">
              Monid Data Routing
            </a>
            <a
              href="https://github.com/itsolaph/afteryear"
              target="_blank"
              rel="noopener noreferrer"
            >
              Source on GitHub
            </a>
          </div>

          <div className="syn-footer-list">
            <button type="button" onClick={openReceipts}>
              Monid Run Receipts
            </button>
            <button type="button" onClick={openProgram}>
              OpenUI Source Inspector
            </button>
            <button type="button" onClick={() => handleSelectPreset("sony-wh-1000xm5", "Sony WH-1000XM5")}>
              Reset Default Dossier
            </button>
          </div>

          <div className="syn-footer-meta">
            <p>Deterministic integer-cents TCO math with zero LLM calls on slider moves.</p>
            <p className="syn-mono">MIT License / OpenUI + Monid</p>
          </div>
        </div>
        <hr className="syn-rule-heavy" />
      </footer>

      {/* Native HTML <dialog> — Monid Discovery, Route Policy & Run Receipt Drawer */}
      <dialog
        ref={receiptsDialogRef}
        className="syn-dialog"
        autoFocus
        aria-label="Monid run receipts"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="syn-dialog-head">
          <h2>Monid Discovery, Route Policy & Run Receipts</h2>
          <button
            type="button"
            className="syn-action-outline"
            aria-label="Close receipts drawer"
            onClick={() => receiptsDialogRef.current?.close()}
          >
            <X size={15} />
            <span>Close</span>
          </button>
        </div>
        <div className="syn-dialog-body">
          <div className="syn-budget-grid">
            <div className="syn-budget-cell">
              <span className="syn-metric-label">Workflow cap</span>
              <strong className="syn-mono">
                {formatMicroUsd(
                  bundle.mode === "live"
                    ? bundle.workflowCapMicroUsd
                    : usdToMicroUsd(maxWorkflowUsd),
                )}
              </strong>
            </div>
            <div className="syn-budget-cell">
              <span className="syn-metric-label">
                {bundle.mode === "live" ? "Actual live spend" : "Recorded historical spend"}
              </span>
              <strong className="syn-mono syn-text-good">
                {formatMicroUsd(activeTotalMicroUsd)}
              </strong>
            </div>
            <div className="syn-budget-cell">
              <span className="syn-metric-label">Transport mode</span>
              <strong className="syn-mono">
                {bundle.mode === "live" ? "Live API" : "Recorded Replay"}
              </strong>
            </div>
          </div>

          <div>
            <h3 className="syn-pane-h">Runtime discover & route selection</h3>
            <p className="syn-pane-sub">
              Monid /v1/discover & /v1/inspect health, uptime, and per-call pricing evaluated before
              running.
            </p>
          </div>

          {bundle.discoveryPlan.map((plan) => (
            <div key={plan.silo} className="syn-route-block">
              <strong>
                {plan.label}: query “{plan.query}”
              </strong>
              {plan.candidates.map((cand, idx) => (
                <div
                  key={`${cand.provider}-${cand.endpoint}-${cand.route ?? idx}`}
                  className={`syn-route-item syn-mono ${cand.selected ? "is-selected" : ""}`}
                >
                  <span>
                    {cand.provider} {cand.endpoint}
                    {cand.route ? ` [route:${cand.route}]` : ""}
                  </span>
                  <span className="syn-route-meta">
                    <span>{formatMicroUsd(cand.estimatedMicroUsd)}</span>
                    {cand.uptimePct !== undefined && <span>{cand.uptimePct}% uptime</span>}
                    {cand.selected ? (
                      <span className="syn-route-selected">Selected</span>
                    ) : cand.skipReason ? (
                      <span>{cand.skipReason}</span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          ))}

          <div>
            <h3 className="syn-pane-h">Executed run ledger</h3>
          </div>
          <div className="syn-table-wrap">
            <table className="syn-compare-table">
              <thead>
                <tr>
                  <th>Silo</th>
                  <th>Provider</th>
                  <th>Run ID</th>
                  <th>Cost</th>
                  <th>Latency</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody className="syn-mono">
                {[...bundle.receipts, ...(rivalBundle?.receipts ?? [])].map((r, i) => (
                  <tr key={`${r.runId}-${i}`}>
                    <td className="syn-sans">{r.silo}</td>
                    <td>
                      {r.provider} {r.endpoint}
                    </td>
                    <td>{r.runId}</td>
                    <td>{formatMicroUsd(r.actualMicroUsd)}</td>
                    <td>{r.latencyMs}ms</td>
                    <td className="syn-sans">
                      {r.fallbackFrom
                        ? `Failover from ${r.fallbackFrom}`
                        : `${r.resultCount} items (${r.status})`}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </dialog>

      {/* Native HTML <dialog> — OpenUI Lang 1.0 Program Inspector */}
      <dialog
        ref={programDialogRef}
        className="syn-dialog"
        autoFocus
        aria-label="OpenUI Lang program"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="syn-dialog-head">
          <h2>OpenUI Lang 1.0 Program</h2>
          <div className="syn-subhero-actions">
            <button
              type="button"
              className="syn-action-outline"
              onClick={() => {
                navigator.clipboard?.writeText(bundle.program).catch(() => {});
                setCopiedProgram(true);
                window.setTimeout(() => setCopiedProgram(false), 1800);
              }}
            >
              {copiedProgram ? <Check size={14} /> : <Copy size={14} />}
              <span>{copiedProgram ? "Copied" : "Copy DSL"}</span>
            </button>
            <button
              type="button"
              className="syn-action-outline"
              aria-label="Close OpenUI inspector"
              onClick={() => programDialogRef.current?.close()}
            >
              <X size={15} />
              <span>Close</span>
            </button>
          </div>
        </div>
        <div className="syn-dialog-body">
          <p className="syn-pane-sub">
            Exact positional OpenUI Lang 1.0 document streamed into{" "}
            <span className="syn-mono">@openuidev/react-lang</span> Renderer for{" "}
            {bundle.displayName}.
          </p>
          <pre className="syn-code-block">{bundle.program}</pre>
        </div>
      </dialog>
    </div>
  );
}
