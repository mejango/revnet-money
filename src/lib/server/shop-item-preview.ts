import "server-only";
import type { Address } from "viem";

import { chainRevert } from "@/lib/contract-revert";
import { JBCENTER_IPFS_GATEWAY } from "@/lib/jbcenter-ipfs";
import { createGate, OG_MAX_IN_FLIGHT } from "@/lib/request-limits";
import { resolveTierMedia } from "@/lib/tier-media";
import { getViemPublicClient } from "@/lib/wagmiTransports";
import { jb721TiersHookStoreAbi, type JBChainId } from "@bananapus/nana-sdk-core";
import { resolveProject721Hook } from "@bananapus/nana-sdk-core/v6";
import { sharedDisplayRead } from "./projectDisplayCache";
import { readBoundedBody } from "./readBoundedBody";

const gate = createGate(OG_MAX_IN_FLIGHT);

/** Only immutable gateway candidates from resolveTierMedia get here. Keep response bodies bounded on the server. */
const fetchPreviewMedia: typeof fetch = async (input, init) => {
  const response = await fetch(input, {
    ...init,
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.timeout(6_000),
  });
  if (
    !response.ok ||
    /^(?:image|audio|video)\//iu.test(response.headers.get("content-type") ?? "")
  ) {
    await response.body?.cancel();
    return new Response(null, { status: response.status, headers: response.headers });
  }
  const body = await readBoundedBody(response.body, 512 * 1024);
  return new Response(body ? new Uint8Array(body) : null, { headers: response.headers });
};

export async function getShopItemPreview(
  chainId: JBChainId,
  projectId: bigint,
  tierId: number,
  expectedHook: Address,
) {
  return sharedDisplayRead(
    ["shop-item-preview", chainId, projectId.toString(), tierId, expectedHook],
    async () => {
      const item = await gate(async () => {
        const client = getViemPublicClient(chainId);
        const shop = await resolveProject721Hook(client, { chainId, projectId, isRevnet: true });
        if (shop?.hook.toLowerCase() !== expectedHook) return undefined;
        const readTier = (resolveUri: boolean) =>
          client.readContract({
            address: shop.store,
            abi: jb721TiersHookStoreAbi,
            functionName: "tiersOf",
            args: [shop.hook, [], resolveUri, BigInt(tierId), 1n],
          });
        // A broken token URI resolver still permits the tier's immutable digest to be read.
        const [tier] = await readTier(true).catch((error: unknown) => {
          if (chainRevert(error)) return readTier(false);
          throw error;
        });
        if (!tier || Number(tier.id) !== tierId || !tier.initialSupply) return undefined;
        const media = await resolveTierMedia(tier, undefined, fetchPreviewMedia);
        // The shop normalizes IPFS images to this gateway for the browser. The card
        // renderer validates IPFS paths and inline images again before loading any bytes.
        const image = media.image?.startsWith(JBCENTER_IPFS_GATEWAY)
          ? `ipfs://${media.image.slice(JBCENTER_IPFS_GATEWAY.length)}`
          : media.image;
        return {
          name: media.name?.trim().slice(0, 160) || `Item #${tierId}`,
          description: media.description,
          image: image ?? null,
        };
      });
      if (item === null) throw new Error("Shop item preview is busy.");
      return item ?? null;
    },
    { keep: (item) => item !== null },
  );
}
