"use client";

import { Renderer } from "@openuidev/react-lang";
import { Bookmark, Copy, Check, Search, Wallet, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { HERO_PRESETS, RECORDED_AUDITS } from "@/lib/fixtures/recorded";
import { formatMicroUsd, usdToMicroUsd } from "@/lib/monid/budget";
import {
  library,
  WorkbenchContext,
  type SharedTcoState,
} from "@/lib/openui/library";
import { chunkOpenUIProgram } from "@/lib/openui/program";
import { computeTco, formatCents } from "@/lib/tco";
import type {
  AuditBundle,
  AuditMode,
  SpareProbeResult,
  WatchlistEntry,
} from "@/lib/types";

const WATCHLIST_KEY = "afteryear.watchlist.v1";

interface StatusPayload {
  liveAvailable: boolean;
  walletBalanceMicroUsd: number | null;
  defaultMaxWorkflowUsd: number;
}

const DEFAULT_BUNDLE = RECORDED_AUDITS["sony-wh-1000xm5"];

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

  // Hydrate live Monid capability + local watchlist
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

    // Progressive OpenUI Lang 1.0 streaming playback (line-by-line into <Renderer>)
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
    const body = dlg.querySelector(".ay-dialog-body");
    if (body) body.scrollTop = 0;
  }, []);

  const openProgram = useCallback(() => {
    const dlg = programDialogRef.current;
    if (!dlg) return;
    dlg.showModal();
    const body = dlg.querySelector(".ay-dialog-body");
    if (body) body.scrollTop = 0;
  }, []);

  const isWatched = watchlist.some(
    (w) => w.sku.toLowerCase() === bundle.sku.toLowerCase(),
  );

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

  const activeTotalMicroUsd =
    bundle.totalActualMicroUsd + (rivalBundle?.totalActualMicroUsd ?? 0);

  return (
    <>
      <header className="ay-topbar">
        <div className="ay-topbar-inner">
          <div className="ay-brand-row">
            <div className="ay-brand">
              <span className="ay-brand-mark">AY</span>
              <span>Afteryear</span>
            </div>
            <button
              type="button"
              className="ay-wallet-pill ay-wallet-mobile ay-mono"
              onClick={openReceipts}
            >
              <Wallet size={13} />
              <span>
                {statusInfo.walletBalanceMicroUsd !== null
                  ? `Wallet ${formatMicroUsd(statusInfo.walletBalanceMicroUsd)}`
                  : mode === "live"
                    ? "Key needed"
                    : "Zero-key"}
              </span>
            </button>
          </div>

          <div className="ay-top-controls">
            <div className="ay-mode-switch" role="group" aria-label="Monid transport mode">
              <button
                type="button"
                className={`ay-mode-opt ${mode === "recorded" ? "is-active" : ""}`}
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
                className={`ay-mode-opt ${mode === "live" ? "is-live-active" : ""}`}
                aria-pressed={mode === "live"}
                onClick={() => {
                  setMode("live");
                  setErrorMsg("");
                }}
              >
                Live Monid
              </button>
            </div>

            <label className="ay-mono" aria-label="Workflow spend cap">
              <select
                className="ay-cap-select"
                value={maxWorkflowUsd}
                onChange={(e) => setMaxWorkflowUsd(Number(e.target.value))}
              >
                <option value={0.03}>Cap $0.03</option>
                <option value={0.05}>Cap $0.05</option>
                <option value={0.08}>Cap $0.08</option>
              </select>
            </label>

            <button
              type="button"
              className="ay-wallet-pill ay-wallet-desktop ay-mono"
              onClick={openReceipts}
            >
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
        </div>
      </header>

      <main className="ay-main">
        <section className="ay-command-bar" aria-label="Hardware SKU lookup">
          <form
            className="ay-search-form"
            onSubmit={(e) => {
              e.preventDefault();
              runAudit(skuInput, mode);
            }}
          >
            <div className="ay-input-wrap">
              <Search size={17} />
              <input
                type="text"
                className="ay-sku-input"
                aria-label="Hardware model SKU"
                placeholder="Enter exact hardware model (e.g. Sony WH-1000XM5, Roborock Qrevo S, Breville Barista Express)"
                value={skuInput}
                onChange={(e) => setSkuInput(e.target.value)}
              />
            </div>
            <button type="submit" className="ay-primary-btn" disabled={loadingSku}>
              <span>
                {loadingSku
                  ? mode === "live"
                    ? "Discovering silos…"
                    : "Streaming OpenUI…"
                  : mode === "live"
                    ? "Audit Live via Monid"
                    : "Run Recorded Audit"}
              </span>
            </button>
          </form>

          <div className="ay-preset-row">
            <span className="ay-preset-label">Captured Monid presets:</span>
            {HERO_PRESETS.map((preset) => {
              const canonical = RECORDED_AUDITS[preset.slug]?.sku.toLowerCase() ?? "";
              const selected =
                bundle.sku.toLowerCase() === canonical ||
                bundle.sku.toLowerCase() === preset.label.toLowerCase();
              return (
                <button
                  key={preset.slug}
                  type="button"
                  className={`ay-preset-btn ${selected ? "is-selected" : ""}`}
                  onClick={() => {
                    const next = RECORDED_AUDITS[preset.slug];
                    if (mode === "recorded" && next) {
                      auditAbortRef.current?.abort();
                      setLoadingSku(false);
                      setSkuInput(next.sku);
                      setErrorMsg("");
                      streamNewBundle(next);
                    } else {
                      runAudit(next?.sku ?? preset.label, mode);
                    }
                  }}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </section>

        {errorMsg && (
          <div className="ay-error-banner" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="ay-link-btn" onClick={() => setErrorMsg("")}>
              Dismiss
            </button>
          </div>
        )}

        <WorkbenchContext.Provider
          value={{
            bundle,
            rivalBundle,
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
          <Renderer
            library={library}
            response={streamedProgram}
            isStreaming={isStreaming}
          />
        </WorkbenchContext.Provider>

        {watchlist.length > 0 && (
          <section className="ay-watchlist" aria-label="Saved hardware watchlist">
            <div className="ay-panel-head">
              <div>
                <h2 className="ay-section-h">Saved watchlist (re-check before checkout)</h2>
                <p className="ay-section-sub">
                  Stored locally in your browser. Reopen anytime to re-pull eBay resale and firmware
                  drift.
                </p>
              </div>
              <Bookmark size={16} />
            </div>
            <div className="ay-watchlist-row">
              {watchlist.map((item) => (
                <div key={item.sku} className="ay-watch-chip">
                  <strong>{item.displayName}</strong>
                  <span className="ay-mono">{formatCents(item.trueMonthlyCents, true)}/mo</span>
                  <span className="ay-mono">{item.savedAt}</span>
                  <button
                    type="button"
                    className="ay-link-btn"
                    onClick={() => runAudit(item.sku, mode)}
                  >
                    Re-open
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>

      <footer className="ay-footer">
        <div>
          Afteryear: hardware longevity workbench built with{" "}
          <a href="https://www.openui.com" target="_blank" rel="noreferrer">
            OpenUI Lang 1.0
          </a>{" "}
          and{" "}
          <a href="https://monid.ai" target="_blank" rel="noreferrer">
            Monid
          </a>
          .
        </div>
        <div className="ay-footer-links">
          <span>Recorded fixtures captured live via Monid on 2026-12-15</span>
          <button type="button" className="ay-link-btn" onClick={openReceipts}>
            Monid receipts
          </button>
          <button type="button" className="ay-link-btn" onClick={openProgram}>
            OpenUI source
          </button>
        </div>
      </footer>

      {/* Native HTML <dialog> — Monid Discovery, Route Policy & Run Receipt Drawer */}
      <dialog
        ref={receiptsDialogRef}
        className="ay-dialog"
        autoFocus
        aria-label="Monid run receipts"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ay-dialog-head">
          <h2>Monid Discovery, Route Policy & Run Receipts</h2>
          <button
            type="button"
            className="ay-tool-btn"
            aria-label="Close receipts drawer"
            onClick={() => receiptsDialogRef.current?.close()}
          >
            <X size={15} />
            <span>Close</span>
          </button>
        </div>
        <div className="ay-dialog-body">
          <div className="ay-budget-grid">
            <div className="ay-kpi-cell">
              <span className="ay-kpi-label">Workflow cap</span>
              <strong className="ay-mono">
                {formatMicroUsd(
                  bundle.mode === "live"
                    ? bundle.workflowCapMicroUsd
                    : usdToMicroUsd(maxWorkflowUsd),
                )}
              </strong>
            </div>
            <div className="ay-kpi-cell">
              <span className="ay-kpi-label">
                {bundle.mode === "live" ? "Actual live spend" : "Recorded historical spend"}
              </span>
              <strong className="ay-mono ay-text-good">{formatMicroUsd(activeTotalMicroUsd)}</strong>
            </div>
            <div className="ay-kpi-cell">
              <span className="ay-kpi-label">Transport mode</span>
              <strong className="ay-mono">
                {bundle.mode === "live" ? "LIVE API" : "RECORDED REPLAY"}
              </strong>
            </div>
          </div>

          <div>
            <h3 className="ay-section-h">Runtime discover & route selection</h3>
            <p className="ay-section-sub">
              Monid /v1/discover & /v1/inspect health, uptime, and per-call pricing evaluated before
              running.
            </p>
          </div>
          {bundle.discoveryPlan.map((plan) => (
            <div key={plan.silo} className="ay-route-block">
              <strong>
                {plan.label}: query “{plan.query}”
              </strong>
              {plan.candidates.map((cand, idx) => (
                <div
                  key={`${cand.provider}-${cand.endpoint}-${cand.route ?? idx}`}
                  className={`ay-route-item ay-mono ${cand.selected ? "is-selected" : ""}`}
                >
                  <span>
                    {cand.provider} {cand.endpoint}
                    {cand.route ? ` [route:${cand.route}]` : ""}
                  </span>
                  <span className="ay-route-meta">
                    <span>{formatMicroUsd(cand.estimatedMicroUsd)}</span>
                    {cand.uptimePct !== undefined && <span>{cand.uptimePct}% uptime</span>}
                    {cand.selected ? (
                      <span className="ay-route-selected">Selected</span>
                    ) : cand.skipReason ? (
                      <span>{cand.skipReason}</span>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          ))}

          <div>
            <h3 className="ay-section-h">Executed run ledger</h3>
          </div>
          <div className="ay-table-wrap">
            <table className="ay-compare-table">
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
              <tbody className="ay-mono">
                {[...bundle.receipts, ...(rivalBundle?.receipts ?? [])].map((r, i) => (
                  <tr key={`${r.runId}-${i}`}>
                    <td className="ay-sans">{r.silo}</td>
                    <td>
                      {r.provider} {r.endpoint}
                    </td>
                    <td>{r.runId}</td>
                    <td>{formatMicroUsd(r.actualMicroUsd)}</td>
                    <td>{r.latencyMs}ms</td>
                    <td className="ay-sans">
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
        className="ay-dialog"
        autoFocus
        aria-label="OpenUI Lang program"
        onClick={(e) => {
          if (e.target === e.currentTarget) e.currentTarget.close();
        }}
      >
        <div className="ay-dialog-head">
          <h2>OpenUI Lang 1.0 Program</h2>
          <div className="ay-sheet-actions">
            <button
              type="button"
              className="ay-tool-btn"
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
              className="ay-tool-btn"
              aria-label="Close OpenUI inspector"
              onClick={() => programDialogRef.current?.close()}
            >
              <X size={15} />
              <span>Close</span>
            </button>
          </div>
        </div>
        <div className="ay-dialog-body">
          <p className="ay-section-sub">
            Exact positional OpenUI Lang 1.0 document streamed into{" "}
            <span className="ay-mono">@openuidev/react-lang</span> Renderer for {bundle.displayName}.
          </p>
          <pre className="ay-code-block">{bundle.program}</pre>
        </div>
      </dialog>
    </>
  );
}
