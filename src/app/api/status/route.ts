import { getWalletBalance, hasLiveMonidKey } from "@/lib/monid/client";
import { getServerWorkflowCeilingUsd } from "@/lib/monid/rate-limit";
import { HERO_PRESETS } from "@/lib/fixtures/recorded";

export const dynamic = "force-dynamic";

export async function GET() {
  const liveAvailable = hasLiveMonidKey();
  const wallet = liveAvailable ? await getWalletBalance() : null;
  const maxWorkflowUsd = getServerWorkflowCeilingUsd();

  return Response.json({
    liveAvailable,
    walletBalanceMicroUsd: wallet?.balanceMicroUsd ?? null,
    walletHeldMicroUsd: wallet?.heldMicroUsd ?? null,
    defaultMaxWorkflowUsd: maxWorkflowUsd,
    presets: HERO_PRESETS,
  });
}
