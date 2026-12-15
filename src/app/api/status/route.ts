import { getWalletBalance, hasLiveMonidKey } from "@/lib/monid/client";
import { HERO_PRESETS } from "@/lib/fixtures/recorded";

export const dynamic = "force-dynamic";

export async function GET() {
  const liveAvailable = hasLiveMonidKey();
  const wallet = liveAvailable ? await getWalletBalance() : null;
  const maxWorkflowUsd = Number(process.env.AFTERYEAR_MAX_WORKFLOW_USD ?? "0.08") || 0.08;

  return Response.json({
    liveAvailable,
    walletBalanceMicroUsd: wallet?.balanceMicroUsd ?? null,
    walletHeldMicroUsd: wallet?.heldMicroUsd ?? null,
    defaultMaxWorkflowUsd: maxWorkflowUsd,
    presets: HERO_PRESETS,
  });
}
