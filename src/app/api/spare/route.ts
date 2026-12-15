import { z } from "zod/v4";
import { findRecordedAudit, RECORDED_SPARE_PROBES } from "@/lib/fixtures/recorded";
import { runLiveSpareProbe } from "@/lib/monid/adapters";
import { hasLiveMonidKey, MonidError } from "@/lib/monid/client";
import { checkLiveRateLimit, getServerWorkflowCeilingUsd } from "@/lib/monid/rate-limit";

export const dynamic = "force-dynamic";

const spareRequestSchema = z.object({
  sku: z.string().trim().min(2).max(120),
  failureId: z.string().trim().min(1).max(60),
  query: z.string().trim().min(2).max(180),
  mode: z.enum(["recorded", "live"]).default("recorded"),
  maxCostUsd: z.number().min(0.002).max(0.03).optional(),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = spareRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid spare-part probe request." }, { status: 400 });
  }

  const { sku, failureId, query, mode, maxCostUsd } = parsed.data;

  if (mode === "recorded") {
    const recordedBundle = findRecordedAudit(sku);
    const canonicalSlug = recordedBundle
      ? recordedBundle.sku.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")
      : sku.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const exact = RECORDED_SPARE_PROBES[`${canonicalSlug}:${failureId}`];
    if (!exact) {
      return Response.json(
        {
          error:
            "No recorded spare-part fixture for this milestone. Switch to Live Monid mode to query wholesale spares on demand.",
        },
        { status: 404 },
      );
    }
    return Response.json({ ...exact, failureId });
  }

  if (!hasLiveMonidKey()) {
    return Response.json(
      { error: "MONID_API_KEY is not configured for live spare-part checks." },
      { status: 503 },
    );
  }

  const rate = checkLiveRateLimit();
  if (!rate.ok) {
    return Response.json(
      { error: `Live rate limit reached. Try again in ${rate.retryAfterSec}s.` },
      { status: 429, headers: { "Retry-After": String(rate.retryAfterSec) } },
    );
  }

  const serverCeiling = Math.min(0.03, getServerWorkflowCeilingUsd());
  const effectiveCap = Math.min(maxCostUsd ?? 0.012, serverCeiling);

  try {
    const res = await runLiveSpareProbe({
      sku,
      failureId,
      query,
      maxCostUsd: effectiveCap,
      signal: req.signal,
    });
    return Response.json(res);
  } catch (err) {
    const message =
      err instanceof MonidError ? err.message : "Live Monid spare-part check failed.";
    const status = err instanceof MonidError && err.httpStatus ? err.httpStatus : 502;
    return Response.json({ error: message }, { status });
  }
}
