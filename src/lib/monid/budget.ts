/**
 * Aggregate Workflow Budget Reservation Engine for Monid calls.
 *
 * Uses integer microdollars ($1 = 1,000,000 microUsd) so floating-point rounding
 * can never leak past the configured workflow cap across parallel probes.
 *
 * Invariant: completedMicroUsd + reservedMicroUsd <= capMicroUsd (always).
 */

export const MICRO_USD_PER_DOLLAR = 1_000_000;

export function usdToMicroUsd(usd: number): number {
  if (!Number.isFinite(usd) || usd <= 0) return 0;
  return Math.round(usd * MICRO_USD_PER_DOLLAR);
}

export function microUsdToUsd(microUsd: number): number {
  return Math.max(0, Math.round(microUsd)) / MICRO_USD_PER_DOLLAR;
}

/** Format integer microdollars cleanly without float noise (e.g. "$0.0184" or "$0.00015"). */
export function formatMicroUsd(microUsd: number): string {
  const safe = Math.max(0, Math.round(microUsd));
  if (safe === 0) return "$0.00";
  const dollars = Math.floor(safe / MICRO_USD_PER_DOLLAR);
  const frac = String(safe % MICRO_USD_PER_DOLLAR).padStart(6, "0");
  // Trim trailing zeros while keeping at least 4 decimal places for micro-costs < $0.10, else 2.
  const minDigits = safe < 100_000 ? 4 : 2;
  let end = frac.length;
  while (end > minDigits && frac[end - 1] === "0") {
    end -= 1;
  }
  return `$${dollars}.${frac.slice(0, end)}`;
}

export type ReserveOutcome =
  | { ok: true; reservationId: string; reservedMicroUsd: number; availableMicroUsd: number }
  | { ok: false; reason: "BUDGET_EXCEEDED"; requestedMicroUsd: number; availableMicroUsd: number };

export interface BudgetSnapshot {
  capMicroUsd: number;
  completedMicroUsd: number;
  reservedMicroUsd: number;
  availableMicroUsd: number;
}

export class WorkflowBudget {
  readonly capMicroUsd: number;
  private completedMicroUsd = 0;
  private reservations = new Map<string, number>();
  private seq = 0;

  constructor(capMicroUsd: number) {
    if (!Number.isFinite(capMicroUsd) || capMicroUsd < 0) {
      throw new Error("WorkflowBudget cap must be a non-negative finite number");
    }
    this.capMicroUsd = Math.round(capMicroUsd);
  }

  get reservedMicroUsd(): number {
    let total = 0;
    for (const v of this.reservations.values()) total += v;
    return total;
  }

  get availableMicroUsd(): number {
    return Math.max(0, this.capMicroUsd - this.completedMicroUsd - this.reservedMicroUsd);
  }

  snapshot(): BudgetSnapshot {
    return {
      capMicroUsd: this.capMicroUsd,
      completedMicroUsd: this.completedMicroUsd,
      reservedMicroUsd: this.reservedMicroUsd,
      availableMicroUsd: this.availableMicroUsd,
    };
  }

  reserve(label: string, proposedCapMicroUsd: number): ReserveOutcome {
    const req = Number.isFinite(proposedCapMicroUsd)
      ? Math.max(0, Math.round(proposedCapMicroUsd))
      : this.capMicroUsd + 1;
    const avail = this.availableMicroUsd;
    if (req > avail) {
      return {
        ok: false,
        reason: "BUDGET_EXCEEDED",
        requestedMicroUsd: req,
        availableMicroUsd: avail,
      };
    }
    this.seq += 1;
    const reservationId = `res_${this.seq}_${label}`;
    this.reservations.set(reservationId, req);
    return {
      ok: true,
      reservationId,
      reservedMicroUsd: req,
      availableMicroUsd: this.availableMicroUsd,
    };
  }

  /** Settle a completed call, replacing the reservation with actual cost (capped by reservation). */
  settle(reservationId: string, actualMicroUsd: number): BudgetSnapshot {
    const reserved = this.reservations.get(reservationId);
    if (reserved === undefined) {
      return this.snapshot();
    }
    this.reservations.delete(reservationId);
    const parsed = Number.isFinite(actualMicroUsd) ? Math.max(0, Math.round(actualMicroUsd)) : reserved;
    const actual = Math.min(reserved, parsed);
    this.completedMicroUsd += actual;
    return this.snapshot();
  }

  /** Release a reservation when a provider call failed and was not billed. */
  release(reservationId: string): BudgetSnapshot {
    this.reservations.delete(reservationId);
    return this.snapshot();
  }
}
