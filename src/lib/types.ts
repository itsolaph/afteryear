export type HardwareCategory =
  | "audio"
  | "robot-vacuum"
  | "3d-printer"
  | "kitchen-appliance"
  | "power-tool"
  | "computing"
  | "general";

export type AuditMode = "live" | "recorded";

export type EvidenceSilo =
  | "ebay_parts"
  | "ebay_working"
  | "bilibili"
  | "xiaohongshu"
  | "spare_1688"
  | "spare_retail"
  | "app_store"
  | "reddit"
  | "youtube";

export type FailureWindow = "0-6m" | "6-12m" | "12-24m" | "24m+";
export type FailureSeverity = "high" | "medium" | "low";
export type DiyDifficulty = "easy" | "moderate" | "hard";

export interface SourceEvidence {
  id: number;
  silo: EvidenceSilo;
  provider: string;
  endpoint: string;
  runId: string;
  title: string;
  author: string;
  date?: string;
  url?: string;
  originalText: string;
  translatedText?: string;
  priceCents?: number;
  condition?: "for_parts" | "used_working" | "refurbished" | "spare_part" | "new";
}

export interface DiscoveryCandidate {
  provider: string;
  endpoint: string;
  route?: string;
  estimatedMicroUsd: number;
  uptimePct?: number;
  medianLatencySec?: number;
  selected: boolean;
  skipReason?: string;
}

export interface DiscoveryPlanItem {
  silo: EvidenceSilo;
  label: string;
  query: string;
  candidates: DiscoveryCandidate[];
}

export interface MonidRunReceipt {
  runId: string;
  silo: EvidenceSilo;
  purpose: string;
  provider: string;
  endpoint: string;
  route?: string;
  uptimePct?: number;
  status: "completed" | "skipped_budget" | "failed_fallback" | "failed";
  reservedMicroUsd: number;
  actualMicroUsd: number;
  latencyMs: number;
  mode: AuditMode;
  recordedAt: string;
  fallbackFrom?: string;
  errorCode?: string;
  resultCount: number;
}

export interface FailureNodeData {
  id: string;
  component: string;
  window: FailureWindow;
  severity: FailureSeverity;
  mechanism: string;
  evidenceCount: number;
  oemRepairCents: number;
  diyPartCents: number;
  diyDifficulty: DiyDifficulty;
  diyPartNote: string;
  sourceIdx: number;
  sentenceIdx: number;
  secondarySourceIdx?: number;
}

export interface HardwareEconomics {
  retailNewCents: number;
  refurbMarketCents: number;
  ebayWorkingMedianCents: number;
  ebayWorkingCount: number;
  ebayForPartsMedianCents: number;
  ebayForPartsCount: number;
  sampleConfidence: "high" | "moderate" | "low";
  priorGenBaseline?: string;
}

export interface SpareProbeResult {
  failureId: string;
  query: string;
  vendor: string;
  title: string;
  priceCents: number;
  url?: string;
  note: string;
  receipt: MonidRunReceipt;
}

export interface AuditBundle {
  sku: string;
  displayName: string;
  category: HardwareCategory;
  mode: AuditMode;
  generatedAt: string;
  workflowCapMicroUsd: number;
  totalActualMicroUsd: number;
  walletBalanceMicroUsd?: number;
  discoveryPlan: DiscoveryPlanItem[];
  receipts: MonidRunReceipt[];
  sources: SourceEvidence[];
  economics: HardwareEconomics;
  failures: FailureNodeData[];
  program: string;
  rivalSkuSuggestions: string[];
  versionNote?: string;
}

export interface WatchlistEntry {
  sku: string;
  displayName: string;
  category: HardwareCategory;
  savedAt: string;
  trueMonthlyCents: number;
  ebayForPartsMedianCents: number;
  ebayWorkingMedianCents: number;
  ebayForPartsCount: number;
  verdictLabel: string;
}
