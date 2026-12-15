import { z } from "zod/v4";
import { findRecordedAudit } from "@/lib/fixtures/recorded";
import { runLiveHardwareAudit } from "@/lib/monid/adapters";
import { hasLiveMonidKey, MonidError } from "@/lib/monid/client";
import { checkLiveRateLimit, getServerWorkflowCeilingUsd } from "@/lib/monid/rate-limit";

export const dynamic = "force-dynamic";

const auditRequestSchema = z.object({
  sku: z.string().trim().min(2).max(120),
  mode: z.enum(["recorded", "live"]).default("recorded"),
  maxWorkflowUsd: z.number().min(0.01).max(0.15).optional(),
});

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON request body." }, { status: 400 });
  }

  const parsed = auditRequestSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json(
      { error: "Provide a valid hardware SKU (2–120 characters)." },
      { status: 400 },
    );
  }

  const { sku, mode, maxWorkflowUsd } = parsed.data;

  if (mode === "recorded") {
    const found = findRecordedAudit(sku);
    if (!found) {
      return Response.json(
        {
          error: `No recorded fixture for "${sku}". Pick one of the 4 verified hardware presets or switch to Live Monid mode.`,
        },
        { status: 404 },
      );
    }
    return Response.json(found);
  }

  // Live Monid mode — never silently falls back to recorded data!
  if (!hasLiveMonidKey()) {
    return Response.json(
      {
        error:
          "Live Monid mode requires MONID_API_KEY in server environment (.env.local). Switch to Recorded Monid Replay mode to explore captured live runs with zero keys.",
      },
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

  const serverCeiling = getServerWorkflowCeilingUsd();
  const effectiveCap = Math.min(maxWorkflowUsd ?? serverCeiling, serverCeiling);

  try {
    const bundle = await runLiveHardwareAudit({
      sku,
      workflowCapUsd: effectiveCap,
      signal: req.signal,
    });
    return Response.json(bundle);
  } catch (err) {
    const message =
      err instanceof MonidError
        ? err.message
        : "Live Monid audit failed. Check your Monid key or wallet balance.";
    const status = err instanceof MonidError && err.httpStatus ? err.httpStatus : 502;
    return Response.json({ error: message }, { status });
  }
}
