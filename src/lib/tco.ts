import type {
  FailureNodeData,
  FailureSeverity,
  FailureWindow,
  HardwareEconomics,
} from "./types.ts";

export type UsageIntensity = "light" | "daily" | "heavy";
export type RepairMode = "oem" | "diy" | "replace";
export type ExitStrategy = "keep" | "resell_working" | "sell_for_parts";
export type PurchasePath = "new" | "refurb";

export type OwnershipVerdict =
  | "buy_new"
  | "buy_refurb"
  | "diy_viable"
  | "caution_skip";

export interface TcoParams {
  horizonMonths: number;
  usageIntensity: UsageIntensity;
  repairMode: RepairMode;
  exitStrategy: ExitStrategy;
  purchasePath: PurchasePath;
  failures: readonly FailureNodeData[];
  economics: HardwareEconomics;
}

export interface TcoResult {
  upfrontCents: number;
  expectedRepairCents: number;
  oemExpectedRepairCents: number;
  diyExpectedRepairCents: number;
  diySavingsCents: number;
  grossExitCents: number;
  exitFeeCents: number;
  netExitRecoveryCents: number;
  netTotalCents: number;
  trueMonthlyCents: number;
  survival24mPct: number;
  breakEvenRefurbCents: number;
  activeFailureCount: number;
  verdict: OwnershipVerdict;
  verdictLabel: string;
  verdictReason: string;
}

/** eBay final-value fee modeled in integer basis points: 13.25% = 1325 bps. */
const EBAY_FEE_BPS = 1325;
const BPS_SCALE = 10_000;

/** DIY small consumables/shipping allowance per repair event (in cents). */
const DIY_SHIPPING_ALLOWANCE_CENTS = 600;

const WINDOW_MIDPOINT_MONTHS: Record<FailureWindow, number> = {
  "0-6m": 4,
  "6-12m": 9,
  "12-24m": 18,
  "24m+": 30,
};

/** Base incidence probability in basis points (0..10000) within its window. */
const SEVERITY_BASE_PROB_BPS: Record<FailureSeverity, number> = {
  high: 3800,
  medium: 2200,
  low: 1000,
};

const USAGE_MULTIPLIER_BPS: Record<UsageIntensity, number> = {
  light: 7500,
  daily: 10_000,
  heavy: 13_500,
};

function clampInt(n: number, min: number, max: number): number {
  if (!Number.isFinite(n)) return min;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function nonNegInt(n: number): number {
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

/**
 * Compute integer probability (in basis points 0..8500) that a failure node
 * occurs within the chosen ownership horizon and usage intensity.
 */
export function failureProbabilityBps(
  node: Pick<FailureNodeData, "window" | "severity" | "evidenceCount">,
  horizonMonths: number,
  usageIntensity: UsageIntensity,
): number {
  const mid = WINDOW_MIDPOINT_MONTHS[node.window];
  // Scale exposure smoothly: 0 if horizon ends well before the window, ramps up across the window.
  let windowFactorBps: number;
  if (horizonMonths >= mid + 6) {
    windowFactorBps = BPS_SCALE;
  } else if (horizonMonths <= Math.max(0, mid - 6)) {
    windowFactorBps = 1500;
  } else {
    const progress = (horizonMonths - (mid - 6)) / 12;
    windowFactorBps = clampInt(1500 + progress * 8500, 1500, BPS_SCALE);
  }

  // Slight evidence weight bonus (bounded so low-count noise never explodes).
  const evidenceBoostBps =
    node.evidenceCount >= 12 ? 11_000 : node.evidenceCount >= 5 ? 10_000 : 8800;

  const base = SEVERITY_BASE_PROB_BPS[node.severity];
  const usage = USAGE_MULTIPLIER_BPS[usageIntensity];

  const raw = Math.round(
    (base * windowFactorBps * usage * evidenceBoostBps) /
      (BPS_SCALE * BPS_SCALE * BPS_SCALE),
  );
  return clampInt(raw, 0, 8500);
}

/**
 * Pure deterministic True Cost of Ownership (TCO) and 24-month survival engine.
 * Every monetary output is integer US cents — zero floating-point drift.
 */
export function computeTco(params: TcoParams): TcoResult {
  const horizonMonths = clampInt(params.horizonMonths, 6, 48);
  const { economics, failures, usageIntensity, repairMode, exitStrategy, purchasePath } =
    params;

  const retailNewCents = nonNegInt(economics.retailNewCents);
  const refurbMarketCents = nonNegInt(economics.refurbMarketCents);
  const ebayWorkingMedianCents = nonNegInt(economics.ebayWorkingMedianCents);
  const ebayForPartsMedianCents = nonNegInt(economics.ebayForPartsMedianCents);
  const ebayForPartsCount = nonNegInt(economics.ebayForPartsCount);
  const ebayWorkingCount = nonNegInt(economics.ebayWorkingCount);

  const upfrontCents = purchasePath === "refurb" ? refurbMarketCents : retailNewCents;

  let oemExpectedRepairCents = 0;
  let diyExpectedRepairCents = 0;
  let replaceExpectedRepairCents = 0;
  let activeFailureCount = 0;

  // Survival probability at 24 months (independent hazard approximation in bps).
  let survival24mBps = BPS_SCALE;

  for (const node of failures) {
    const probBps = failureProbabilityBps(node, horizonMonths, usageIntensity);
    if (WINDOW_MIDPOINT_MONTHS[node.window] <= horizonMonths + 2) {
      activeFailureCount += 1;
    }

    const oemCost = nonNegInt(node.oemRepairCents);
    const diyPart = nonNegInt(node.diyPartCents);
    const isSoftwareOnly = oemCost === 0 && diyPart === 0;
    const diyCost = isSoftwareOnly ? 0 : diyPart + DIY_SHIPPING_ALLOWANCE_CENTS;
    const replaceCost = isSoftwareOnly
      ? 0
      : Math.max(0, refurbMarketCents - Math.round(ebayForPartsMedianCents * 0.85));

    oemExpectedRepairCents += Math.round((oemCost * probBps) / BPS_SCALE);
    diyExpectedRepairCents += Math.round((diyCost * probBps) / BPS_SCALE);
    replaceExpectedRepairCents += Math.round((replaceCost * probBps) / BPS_SCALE);

    // 24-month survival uses fixed 24m horizon under current usage intensity.
    const prob24mBps = failureProbabilityBps(node, 24, usageIntensity);
    survival24mBps = Math.round((survival24mBps * (BPS_SCALE - prob24mBps)) / BPS_SCALE);
  }

  // Factor eBay "For Parts" ratio into survival if sample is meaningful (bounded +-8pp).
  const totalEbay = ebayForPartsCount + ebayWorkingCount;
  if (totalEbay >= 6) {
    const brokenSharePct = Math.round((ebayForPartsCount * 100) / totalEbay);
    if (brokenSharePct >= 35) {
      survival24mBps = Math.max(1500, survival24mBps - 600);
    } else if (brokenSharePct <= 12) {
      survival24mBps = Math.min(9600, survival24mBps + 400);
    }
  }

  const survival24mPct = clampInt(Math.round(survival24mBps / 100), 12, 97);

  const expectedRepairCents =
    repairMode === "oem"
      ? oemExpectedRepairCents
      : repairMode === "diy"
        ? diyExpectedRepairCents
        : replaceExpectedRepairCents;

  const diySavingsCents = Math.max(0, oemExpectedRepairCents - diyExpectedRepairCents);

  // Compute resale exit recovery (depreciates modestly past 24 months for working units).
  let grossExitCents = 0;
  if (exitStrategy === "resell_working") {
    const ageDecayBps =
      horizonMonths <= 12
        ? 10_500
        : horizonMonths <= 24
          ? 10_000
          : clampInt(10_000 - (horizonMonths - 24) * 140, 6200, 10_000);
    grossExitCents = Math.round((ebayWorkingMedianCents * ageDecayBps) / BPS_SCALE);
  } else if (exitStrategy === "sell_for_parts") {
    grossExitCents = ebayForPartsMedianCents;
  }

  const exitFeeCents =
    grossExitCents > 0 ? Math.round((grossExitCents * EBAY_FEE_BPS) / BPS_SCALE) : 0;
  const netExitRecoveryCents = Math.max(0, grossExitCents - exitFeeCents);

  const netTotalCents = Math.max(0, upfrontCents + expectedRepairCents - netExitRecoveryCents);
  const trueMonthlyCents = Math.round(netTotalCents / horizonMonths);

  // Break-even refurb price: retail new minus extra early-out-of-warranty repair exposure.
  const breakEvenRefurbCents = Math.max(
    ebayWorkingMedianCents,
    Math.max(0, retailNewCents - Math.round(oemExpectedRepairCents * 1.15) - 2500),
  );

  // Transparent deterministic verdict rules.
  const repairToRetailPct =
    retailNewCents > 0 ? Math.round((expectedRepairCents * 100) / retailNewCents) : 0;
  const refurbDiscountPct =
    retailNewCents > 0
      ? Math.round(((retailNewCents - refurbMarketCents) * 100) / retailNewCents)
      : 0;

  let verdict: OwnershipVerdict;
  let verdictLabel: string;
  let verdictReason: string;

  if (survival24mPct < 48 && repairMode !== "diy" && repairToRetailPct >= 28) {
    verdict = "caution_skip";
    verdictLabel = "High post-warranty drag";
    verdictReason = `24m survival sits at ${survival24mPct}% and expected repair drag reaches ${repairToRetailPct}% of retail.`;
  } else if (repairMode === "diy" && diySavingsCents >= 4500) {
    verdict = "diy_viable";
    verdictLabel = "DIY-viable buy";
    verdictReason = `Third-party spare parts cut expected repair spend by ${formatCents(diySavingsCents)} vs OEM service.`;
  } else if (refurbDiscountPct >= 22 && refurbMarketCents <= breakEvenRefurbCents) {
    verdict = "buy_refurb";
    verdictLabel = "Buy refurb over new";
    verdictReason = `Refurb saves ${refurbDiscountPct}% upfront and stays under the ${formatCents(breakEvenRefurbCents)} break-even ceiling.`;
  } else {
    verdict = "buy_new";
    verdictLabel = "Solid ownership curve";
    verdictReason = `Manageable ${survival24mPct}% 24m survival with ${formatCents(trueMonthlyCents)}/mo net ownership cost.`;
  }

  return {
    upfrontCents,
    expectedRepairCents,
    oemExpectedRepairCents,
    diyExpectedRepairCents,
    diySavingsCents,
    grossExitCents,
    exitFeeCents,
    netExitRecoveryCents,
    netTotalCents,
    trueMonthlyCents,
    survival24mPct,
    breakEvenRefurbCents,
    activeFailureCount,
    verdict,
    verdictLabel,
    verdictReason,
  };
}

export function formatCents(cents: number, showDecimals = false): string {
  const safe = Number.isFinite(cents) ? cents : 0;
  const neg = safe < 0;
  const abs = Math.abs(Math.round(safe));
  const dollars = Math.floor(abs / 100);
  const rem = abs % 100;
  const prefix = neg ? "-$" : "$";
  if (!showDecimals && rem === 0) {
    return `${prefix}${dollars.toLocaleString("en-US")}`;
  }
  return `${prefix}${dollars.toLocaleString("en-US")}.${String(rem).padStart(2, "0")}`;
}
