/**
 * Simple in-memory sliding-window guard for live Monid API routes.
 * Prevents accidental rapid-fire wallet drain when running live mode.
 */

const WINDOW_MS = 10 * 60 * 1000;
const MAX_LIVE_CALLS_PER_WINDOW = 18;
const timestamps: number[] = [];

export function checkLiveRateLimit(): { ok: true } | { ok: false; retryAfterSec: number } {
  const now = Date.now();
  while (timestamps.length > 0 && now - timestamps[0] >= WINDOW_MS) {
    timestamps.shift();
  }
  if (timestamps.length >= MAX_LIVE_CALLS_PER_WINDOW) {
    const oldest = timestamps[0] ?? now;
    const retryAfterSec = Math.max(1, Math.ceil((WINDOW_MS - (now - oldest)) / 1000));
    return { ok: false, retryAfterSec };
  }
  timestamps.push(now);
  return { ok: true };
}

export function getServerWorkflowCeilingUsd(): number {
  const raw = Number(process.env.AFTERYEAR_MAX_WORKFLOW_USD ?? "0.08");
  if (!Number.isFinite(raw) || raw < 0.01) return 0.08;
  return Math.min(0.15, Number(raw.toFixed(4)));
}
