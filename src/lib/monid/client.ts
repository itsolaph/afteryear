import { microUsdToUsd, usdToMicroUsd, WorkflowBudget } from "./budget.ts";

const MONID_API_BASE = "https://api.monid.ai";

export class MonidError extends Error {
  readonly code: string;
  readonly httpStatus?: number;
  constructor(message: string, code: string, httpStatus?: number) {
    super(message);
    this.name = "MonidError";
    this.code = code;
    this.httpStatus = httpStatus;
  }
}

export interface MonidDiscoveredEndpoint {
  provider: string;
  endpoint: string;
  providerName?: string;
  description?: string;
  estimatedMicroUsd: number;
  priceType?: string;
  healthStatus?: string;
  p50LatencyMs?: number;
  uptimePct?: number;
  variants: Array<{
    route?: string;
    label: string;
    estimatedMicroUsd: number;
    uptimePct?: number;
    medianLatencySec?: number;
  }>;
  rawPrice?: unknown;
}

export interface MonidInspectResult {
  provider: string;
  endpoint: string;
  method: string;
  inputMode: "body" | "queryParams" | "other";
  description?: string;
  summary?: string;
  healthStatus?: string;
  p50LatencyMs?: number;
  inputSchema?: Record<string, unknown>;
  estimatedMicroUsd: number;
  variants: Array<{
    route?: string;
    label: string;
    estimatedMicroUsd: number;
    uptimePct?: number;
    medianLatencySec?: number;
  }>;
  raw: Record<string, unknown>;
}

export interface MonidRunResult {
  runId: string;
  status: string;
  output: unknown;
  actualMicroUsd: number;
  latencyMs: number;
  httpStatus?: number;
  raw: Record<string, unknown>;
}

export function parsePriceMicroUsd(priceObj: unknown): number {
  if (!priceObj || typeof priceObj !== "object") return 0;
  const p = priceObj as Record<string, unknown>;
  if (typeof p.value === "number" && Number.isFinite(p.value)) {
    return p.unit === "MICRO_DOLLAR" ? Math.max(0, Math.round(p.value)) : usdToMicroUsd(p.value);
  }
  const amount = p.amount as Record<string, unknown> | undefined;
  if (amount && typeof amount.value === "number" && Number.isFinite(amount.value)) {
    return amount.unit === "MICRO_DOLLAR"
      ? Math.max(0, Math.round(amount.value))
      : usdToMicroUsd(amount.value);
  }
  const reported = p.reportedCost as Record<string, unknown> | undefined;
  if (reported && typeof reported.value === "number" && Number.isFinite(reported.value)) {
    return reported.unit === "MICRO_DOLLAR"
      ? Math.max(0, Math.round(reported.value))
      : usdToMicroUsd(reported.value);
  }
  return 0;
}

function parseRouteMetaFromLabel(label: string): {
  uptimePct?: number;
  medianLatencySec?: number;
} {
  const up = label.match(/(\d+(?:\.\d+)?)%\s*uptime/i);
  const lat = label.match(/(\d+(?:\.\d+)?)\s*s\s*median/i);
  return {
    uptimePct: up ? Number(up[1]) : undefined,
    medianLatencySec: lat ? Number(lat[1]) : undefined,
  };
}

function parseVariants(priceObj: unknown, fallbackMicroUsd: number) {
  if (!priceObj || typeof priceObj !== "object") return [];
  const p = priceObj as Record<string, unknown>;
  const rawVariants = Array.isArray(p.variants)
    ? (p.variants as Array<Record<string, unknown>>)
    : [];
  return rawVariants
    .map((v) => {
      const when = (v.when ?? {}) as Record<string, unknown>;
      const route = typeof when.route === "string" ? when.route : undefined;
      const label = String(v.label ?? route ?? "default");
      const { uptimePct, medianLatencySec } = parseRouteMetaFromLabel(label);
      return {
        route,
        label,
        estimatedMicroUsd: parsePriceMicroUsd(v.price) || fallbackMicroUsd,
        uptimePct,
        medianLatencySec,
      };
    })
    .filter((v) => v.route !== undefined || rawVariants.length === 1);
}

export function getMonidApiKey(): string {
  return (process.env.MONID_API_KEY ?? "").trim();
}

export function hasLiveMonidKey(): boolean {
  return getMonidApiKey().length > 8;
}

async function monidFetch(
  path: string,
  init: { method?: "GET" | "POST"; body?: unknown; signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<{ status: number; json: Record<string, unknown> }> {
  const key = getMonidApiKey();
  if (!key) {
    throw new MonidError("MONID_API_KEY is not configured.", "NO_API_KEY", 401);
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), init.timeoutMs ?? 30_000);
  const onAbort = () => controller.abort();
  if (init.signal?.aborted) {
    controller.abort();
  } else {
    init.signal?.addEventListener("abort", onAbort, { once: true });
  }

  try {
    const res = await fetch(`${MONID_API_BASE}${path}`, {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${key}`,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
    });
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return { status: res.status, json };
  } catch (err) {
    if (controller.signal.aborted) {
      throw new MonidError("Monid request timed out.", "TIMEOUT", 408);
    }
    throw new MonidError(
      err instanceof Error ? err.message : "Network error calling Monid.",
      "NETWORK_ERROR",
    );
  } finally {
    clearTimeout(timeout);
    init.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Step 1 of Monid runtime flow: POST /v1/discover
 * Returns live endpoints with pricing variants and real-time health/latency metrics.
 */
export async function discoverEndpoints(
  query: string,
  limit = 6,
  signal?: AbortSignal,
): Promise<MonidDiscoveredEndpoint[]> {
  const { status, json } = await monidFetch("/v1/discover", {
    method: "POST",
    body: { query, limit },
    signal,
    timeoutMs: 15_000,
  });
  if (status >= 400) {
    throw new MonidError(
      String(json.message ?? `Discover failed (${status})`),
      `DISCOVER_${status}`,
      status,
    );
  }
  const list = (json.items ?? json.endpoints ?? json.results ?? []) as Array<
    Record<string, unknown>
  >;
  return list.map((item) => {
    const price = item.price ?? item.pricing;
    const baseMicro = parsePriceMicroUsd(price);
    const metrics = (item.metrics ?? {}) as Record<string, unknown>;
    const rt = (metrics.runTimeMs ?? {}) as Record<string, unknown>;
    const variants = parseVariants(price, baseMicro);
    const bestUptime = variants.reduce<number | undefined>((acc, v) => {
      if (v.uptimePct === undefined) return acc;
      return acc === undefined ? v.uptimePct : Math.max(acc, v.uptimePct);
    }, undefined);
    return {
      provider: String(item.provider ?? item.providerSlug ?? ""),
      endpoint: String(item.endpoint ?? item.path ?? item.slug ?? ""),
      providerName: typeof item.providerName === "string" ? item.providerName : undefined,
      description:
        typeof item.description === "string"
          ? item.description
          : typeof item.displayDescription === "string"
            ? item.displayDescription
            : undefined,
      estimatedMicroUsd: baseMicro,
      priceType:
        price && typeof price === "object"
          ? String((price as Record<string, unknown>).type ?? "")
          : undefined,
      healthStatus: typeof metrics.status === "string" ? metrics.status : undefined,
      p50LatencyMs: typeof rt.p50 === "number" ? rt.p50 : undefined,
      uptimePct: bestUptime,
      variants,
      rawPrice: price,
    };
  });
}

/**
 * Step 2 of Monid runtime flow: POST /v1/inspect
 * Inspects schema, live price variants, health status, and multi-route uptime/latency.
 */
export async function inspectEndpoint(
  provider: string,
  endpoint: string,
  signal?: AbortSignal,
): Promise<MonidInspectResult> {
  const { status, json } = await monidFetch("/v1/inspect", {
    method: "POST",
    body: { provider, endpoint },
    signal,
    timeoutMs: 15_000,
  });
  if (status >= 400) {
    throw new MonidError(
      String(json.message ?? `Inspect failed (${status})`),
      `INSPECT_${status}`,
      status,
    );
  }
  const priceObj = json.price ?? json.pricing;
  const baseMicro = parsePriceMicroUsd(priceObj);
  const metrics = (json.metrics ?? {}) as Record<string, unknown>;
  const rt = (metrics.runTimeMs ?? {}) as Record<string, unknown>;
  const inputObj = (json.input ?? {}) as Record<string, unknown>;
  const inputMode: "body" | "queryParams" | "other" = inputObj.body
    ? "body"
    : inputObj.queryParams
      ? "queryParams"
      : "other";
  const inputSchema = (inputObj.body ?? inputObj.queryParams ?? json.inputSchema) as
    | Record<string, unknown>
    | undefined;

  return {
    provider,
    endpoint,
    method: String(json.method ?? "POST"),
    inputMode,
    description: typeof json.description === "string" ? json.description : undefined,
    summary: typeof json.summary === "string" ? json.summary : undefined,
    healthStatus: typeof metrics.status === "string" ? metrics.status : undefined,
    p50LatencyMs: typeof rt.p50 === "number" ? rt.p50 : undefined,
    inputSchema,
    estimatedMicroUsd: baseMicro,
    variants: parseVariants(priceObj, baseMicro),
    raw: json,
  };
}

/**
 * Step 3 of Monid runtime flow: POST /v1/run with aggregate WorkflowBudget reservation
 * and automatic 202 async run polling via GET /v1/runs/:runId.
 */
export async function runEndpointBudgeted(args: {
  label: string;
  provider: string;
  endpoint: string;
  input: Record<string, unknown>;
  maxCostMicroUsd: number;
  budget: WorkflowBudget;
  signal?: AbortSignal;
}): Promise<MonidRunResult> {
  const reservation = args.budget.reserve(args.label, args.maxCostMicroUsd);
  if (!reservation.ok) {
    throw new MonidError(
      `Workflow budget cap reached (${reservation.availableMicroUsd} microUsd left).`,
      "BUDGET_EXCEEDED",
      402,
    );
  }

  const t0 = Date.now();
  try {
    const { status, json } = await monidFetch("/v1/run", {
      method: "POST",
      body: {
        provider: args.provider,
        endpoint: args.endpoint,
        input: args.input,
        maxCost: Number(microUsdToUsd(args.maxCostMicroUsd).toFixed(6)),
      },
      signal: args.signal,
      timeoutMs: 35_000,
    });

    const initialProviderStatus = (json.providerResponse as Record<string, unknown> | undefined)
      ?.httpStatus;

    if (status === 402 || json.status === "BLOCKED" || json.errorCode === "MAX_COST_EXCEEDED") {
      args.budget.release(reservation.reservationId);
      throw new MonidError(
        String(json.message ?? "Monid maxCost or wallet balance blocked this call."),
        "MAX_COST_EXCEEDED",
        402,
      );
    }
    if (status === 429 || initialProviderStatus === 429) {
      args.budget.release(reservation.reservationId);
      throw new MonidError("Upstream provider rate-limited.", "RATE_LIMITED", 429);
    }
    if (status >= 400 || (typeof initialProviderStatus === "number" && initialProviderStatus >= 400)) {
      args.budget.release(reservation.reservationId);
      throw new MonidError(
        String(json.message ?? `Upstream returned HTTP ${initialProviderStatus ?? status}`),
        String(json.errorCode ?? `HTTP_${initialProviderStatus ?? status}`),
        typeof initialProviderStatus === "number" ? initialProviderStatus : status,
      );
    }

    let finalJson = json;
    const runId = String(json.runId ?? json.id ?? "");
    let acceptedAsync = false;

    if (
      (status === 202 || json.status === "QUEUED" || json.status === "RUNNING") &&
      runId
    ) {
      acceptedAsync = true;
      const deadline = Date.now() + 35_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1400));
        const poll = await monidFetch(`/v1/runs/${encodeURIComponent(runId)}`, {
          method: "GET",
          signal: args.signal,
          timeoutMs: 12_000,
        });
        if (poll.status >= 400) {
          if (poll.status >= 500) continue;
          args.budget.settle(reservation.reservationId, reservation.reservedMicroUsd);
          throw new MonidError(
            `Monid poll returned HTTP ${poll.status}.`,
            `POLL_HTTP_${poll.status}`,
            poll.status,
          );
        }
        finalJson = poll.json;
        const st = String(finalJson.status ?? "");
        if (st === "COMPLETED" || st === "FAILED" || st === "TIMED_OUT" || st === "STOPPED") {
          break;
        }
      }
    }

    const finalProviderStatus = (
      finalJson.providerResponse as Record<string, unknown> | undefined
    )?.httpStatus;
    const finalStatus = String(finalJson.status ?? (acceptedAsync ? "TIMED_OUT" : "COMPLETED"));
    const output = finalJson.output ?? finalJson.result ?? finalJson.data;

    if (
      finalStatus !== "COMPLETED" ||
      (typeof finalProviderStatus === "number" && finalProviderStatus >= 400) ||
      output == null
    ) {
      // If async run timed out after Monid accepted 202, settle conservatively at reserved cap
      if (acceptedAsync && (finalStatus === "TIMED_OUT" || finalStatus === "RUNNING" || finalStatus === "QUEUED")) {
        args.budget.settle(reservation.reservationId, reservation.reservedMicroUsd);
      } else {
        args.budget.release(reservation.reservationId);
      }
      throw new MonidError(
        `Monid run failed (${finalStatus} / HTTP ${finalProviderStatus ?? status}).`,
        `RUN_${finalStatus}_${finalProviderStatus ?? status}`,
        typeof finalProviderStatus === "number" ? finalProviderStatus : 502,
      );
    }

    const actualMicroUsd =
      parsePriceMicroUsd(finalJson.cost) ||
      parsePriceMicroUsd(finalJson.billing) ||
      (typeof finalJson.cost === "number" ? usdToMicroUsd(finalJson.cost) : 0);

    args.budget.settle(reservation.reservationId, actualMicroUsd);

    return {
      runId: String(finalJson.runId ?? finalJson.id ?? runId ?? "monid_run"),
      status: finalStatus,
      output,
      actualMicroUsd,
      latencyMs: Date.now() - t0,
      httpStatus: typeof finalProviderStatus === "number" ? finalProviderStatus : status,
      raw: finalJson,
    };
  } catch (err) {
    args.budget.release(reservation.reservationId);
    throw err;
  }
}

export async function getWalletBalance(signal?: AbortSignal): Promise<{
  balanceMicroUsd: number;
  heldMicroUsd: number;
} | null> {
  try {
    const { status, json } = await monidFetch("/v1/wallet/balance", {
      method: "GET",
      signal,
      timeoutMs: 8_000,
    });
    if (status >= 400) return null;
    const balanceMicroUsd =
      typeof json.balance === "number"
        ? usdToMicroUsd(json.balance)
        : parsePriceMicroUsd(json.balance);
    const heldMicroUsd =
      typeof json.held === "number"
        ? usdToMicroUsd(json.held)
        : parsePriceMicroUsd(json.held);
    return { balanceMicroUsd, heldMicroUsd };
  } catch {
    return null;
  }
}

/**
 * Pure route selector for multi-variant inspected endpoints:
 * filters out outage/low-uptime (<70%) and over-budget routes, prefers high uptime + low cost + low latency.
 */
export function selectBestRoute(
  variants: MonidInspectResult["variants"],
  availableMicroUsd: number,
): {
  selected?: MonidInspectResult["variants"][number];
  rejected: Array<{ label: string; reason: string }>;
} {
  const rejected: Array<{ label: string; reason: string }> = [];
  const eligible = variants.filter((v) => {
    if (v.uptimePct !== undefined && v.uptimePct < 70) {
      rejected.push({ label: v.label, reason: `low uptime (${v.uptimePct}%)` });
      return false;
    }
    if (v.estimatedMicroUsd > availableMicroUsd) {
      rejected.push({ label: v.label, reason: "exceeds remaining workflow budget" });
      return false;
    }
    return true;
  });

  if (eligible.length === 0) return { rejected };

  eligible.sort((a, b) => {
    const upA = a.uptimePct ?? 95;
    const upB = b.uptimePct ?? 95;
    if (Math.abs(upA - upB) >= 5) return upB - upA;
    if (a.estimatedMicroUsd !== b.estimatedMicroUsd) {
      return a.estimatedMicroUsd - b.estimatedMicroUsd;
    }
    return (a.medianLatencySec ?? 5) - (b.medianLatencySec ?? 5);
  });

  return { selected: eligible[0], rejected };
}
