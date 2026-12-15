import { z } from "zod/v4";
import { RECORDED_SPARE_PROBES } from "@/lib/fixtures/recorded";
import { runLiveSpareProbe } from "@/lib/monid/adapters";
import { hasLiveMonidKey, MonidError } from "@/lib/monid/client";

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
    const slug = sku.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    const exact =
      RECORDED_SPARE_PROBES[`${slug}:${failureId}`] ??
      Object.entries(RECORDED_SPARE_PROBES).find(
        ([k]) => k.endsWith(`:${failureId}`) || slug.includes(k.split(":")[0]),
      )?.[1];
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

  try {
    const res = await runLiveSpareProbe({
      sku,
      failureId,
      query,
      maxCostUsd: maxCostUsd ?? 0.012,
      signal: req.signal,
    });
    return Response.json(res);
  } catch (err) {
    const message =
      err instanceof MonidError ? err.message : "Live Monid spare-part check failed.";
    return Response.json({ error: message }, { status: 502 });
  }
}
