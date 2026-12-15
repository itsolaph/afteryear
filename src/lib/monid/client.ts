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
  displayName?: string;
  displayDescription?: string;
  estimatedMicroUsd: number;
  priceType?: string;
  uptimePct?: number;
  medianLatencySec?: number;
  route?: string;
  rawPrice?: unknown;
}

export interface MonidInspectResult {
  provider: string;
  endpoint: string;
  description?: string;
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

function parsePriceMicroUsd(priceObj: unknown): number {
  if (!priceObj || typeof priceObj !== "object") return 0;
  const p = priceObj as Record<string, unknown>;
  const amount = p.amount as Record<string, unknown> | undefined;
  if (amount && typeof amount.value === "number") {
    return usdToMicroUsd(amount.value);
  }
  if (typeof p.value === "number") {
    return usdToMicroUsd(p.value);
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
  init.signal?.addEventListener("abort", onAbort, { once: true });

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
 * Discovers compatible endpoints dynamically by natural-language intent.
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
    return {
      provider: String(item.provider ?? item.providerSlug ?? ""),
      endpoint: String(item.endpoint ?? item.path ?? item.slug ?? ""),
      displayName: typeof item.displayName === "string" ? item.displayName : undefined,
      displayDescription:
        typeof item.displayDescription === "string" ? item.displayDescription : undefined,
      estimatedMicroUsd: parsePriceMicroUsd(price),
      priceType:
        price && typeof price === "object"
          ? String((price as Record<string, unknown>).type ?? "")
          : undefined,
      rawPrice: price,
    };
  });
}

/**
 * Step 2 of Monid runtime flow: POST /v1/inspect
 * Inspects schema, live price variants, and multi-route uptime/latency before spending.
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
  const priceObj = (json.price ?? json.pricing) as Record<string, unknown> | undefined;
  const baseMicro = parsePriceMicroUsd(priceObj);
  const rawVariants = Array.isArray(priceObj?.variants)
    ? (priceObj.variants as Array<Record<string, unknown>>)
    : [];
  const variants = rawVariants
    .map((v) => {
      const when = (v.when ?? {}) as Record<string, unknown>;
      const route = typeof when.route === "string" ? when.route : undefined;
      const label = String(v.label ?? route ?? "default");
      const { uptimePct, medianLatencySec } = parseRouteMetaFromLabel(label);
      return {
        route,
        label,
        estimatedMicroUsd: parsePriceMicroUsd(v.price) || baseMicro,
        uptimePct,
        medianLatencySec,
      };
    })
    .filter((v) => v.route !== undefined || rawVariants.length === 1);

  return {
    provider,
    endpoint,
    description: typeof json.description === "string" ? json.description : undefined,
    inputSchema:
      json.inputSchema && typeof json.inputSchema === "object"
        ? (json.inputSchema as Record<string, unknown>)
        : undefined,
    estimatedMicroUsd: baseMicro,
    variants,
    raw: json,
  };
}

/**
 * Step 3 of Monid runtime flow: POST /v1/run (with aggregate WorkflowBudget reservation
 * and automatic 202 async run polling via GET /v1/runs/:runId).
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

    const providerStatus = (json.providerResponse as Record<string, unknown> | undefined)
      ?.httpStatus;

    if (status === 402 || json.status === "BLOCKED" || json.errorCode === "MAX_COST_EXCEEDED") {
      args.budget.release(reservation.reservationId);
      throw new MonidError("Monid maxCost or wallet balance blocked this call.", "MAX_COST_EXCEEDED", 402);
    }
    if (status === 429 || providerStatus === 429) {
      args.budget.release(reservation.reservationId);
      throw new MonidError("Upstream provider rate-limited.", "RATE_LIMITED", 429);
    }
    if (status >= 400 || (typeof providerStatus === "number" && providerStatus >= 400)) {
      args.budget.release(reservation.reservationId);
      throw new MonidError(
        String(json.message ?? `Monid run failed (${status})`),
        String(json.errorCode ?? `HTTP_${status}`),
        status,
      );
    }

    let finalJson = json;
    const runId = String(json.runId ?? json.id ?? "");

    // Poll async runs (HTTP 202 or QUEUED / RUNNING) up to 25 seconds.
    if (
      (status === 202 || json.status === "QUEUED" || json.status === "RUNNING") &&
      runId
    ) {
      const deadline = Date.now() + 25_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1400));
        const poll = await monidFetch(`/v1/runs/${encodeURIComponent(runId)}`, {
          method: "GET",
          signal: args.signal,
          timeoutMs: 12_000,
        });
        finalJson = poll.json;
        const st = String(finalJson.status ?? "");
        if (st === "COMPLETED" || st === "FAILED" || st === "TIMED_OUT" || st === "STOPPED") {
          break;
        }
      }
    }

    const finalStatus = String(finalJson.status ?? "COMPLETED");
    if (finalStatus !== "COMPLETED") {
      args.budget.release(reservation.reservationId);
      throw new MonidError(
        `Monid run ended with status ${finalStatus}.`,
        `RUN_${finalStatus}`,
        502,
      );
    }

    const rawCost =
      typeof finalJson.cost === "number"
        ? usdToMicroUsd(finalJson.cost)
        : typeof finalJson.costUsd === "number"
          ? usdToMicroUsd(finalJson.costUsd)
          : typeof (finalJson.billing as Record<string, unknown> | undefined)?.cost === "number"
            ? usdToMicroUsd(Number((finalJson.billing as Record<string, unknown>).cost))
            : args.maxCostMicroUsd;

    args.budget.settle(reservation.reservationId, rawCost);

    return {
      runId: String(finalJson.runId ?? finalJson.id ?? runId ?? "monid_run"),
      status: finalStatus,
      output: finalJson.output ?? finalJson.result ?? finalJson.data,
      actualMicroUsd: rawCost,
      latencyMs: Date.now() - t0,
      httpStatus: typeof providerStatus === "number" ? providerStatus : status,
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
    const bal = typeof json.balance === "number" ? json.balance : Number(json.balance ?? 0);
    const held = typeof json.held === "number" ? json.held : Number(json.held ?? 0);
    return {
      balanceMicroUsd: usdToMicroUsd(bal),
      heldMicroUsd: usdToMicroUsd(held),
    };
  } catch {
    return null;
  }
}

/**
 * Pure route selector for multi-variant inspected endpoints:
 * filters out 0% uptime / over-budget routes, prefers high uptime + fast median latency + low cost.
 */
export function selectBestRoute(
  variants: MonidInspectResult["variants"],
  availableMicroUsd: number,
): { selected?: MonidInspectResult["variants"][number]; rejected: Array<{ label: string; reason: string }> } {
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
