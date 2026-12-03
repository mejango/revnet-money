import { areRelayrChainsCompatible } from "@/lib/relayr-chains";
import { isNativePayToken, V6PayMode, V6PayTokenOption } from "@/lib/v6/pay";
import { USDC_ADDRESSES } from "@bananapus/nana-sdk-core";

/**
 * Keep the established pay-panel height while a thumbnail strip is present,
 * or while the initial inventory request may still reveal one. Once the
 * request resolves without tiers, let the panel shrink to its natural height.
 */
export function payPanelLayoutClasses({
  mode,
  shopTierCount,
}: {
  mode: V6PayMode;
  shopTierCount: number | undefined;
}) {
  // Deliberately blind to whether the inventory is still loading. Reserving
  // the taller layout up front meant the card shrank on every project without
  // a shop, which is most of them — a settled card that jumps is worse than
  // one that grows to fit something it turned out to have.
  return mode === "pay" && (shopTierCount ?? 0) > 0 ? "h-30 py-4" : "py-0";
}

/** A pay token choice as it was made: on its chain, by address, with its route. */
export type PickedPayToken = Pick<V6PayTokenOption, "token" | "viaRouter" | "symbol"> & {
  chainId: number;
};

/**
 * The same asset on two chains: the native token on both, or each chain's own canonical USDC.
 * A ticker is only a label, so two tokens that share one are not the same asset.
 */
function sameAssetAcrossChains(
  a: Pick<PickedPayToken, "chainId" | "token">,
  b: Pick<PickedPayToken, "chainId" | "token">,
): boolean {
  if (!areRelayrChainsCompatible([a.chainId, b.chainId])) return false;
  if (isNativePayToken(a.token) || isNativePayToken(b.token)) {
    return isNativePayToken(a.token) && isNativePayToken(b.token);
  }
  const isUsdc = (side: Pick<PickedPayToken, "chainId" | "token">) =>
    (USDC_ADDRESSES as Partial<Record<number, string>>)[side.chainId]?.toLowerCase() ===
    side.token.toLowerCase();
  return isUsdc(a) && isUsdc(b);
}

/**
 * Where a picked token sits in a re-resolved list, or -1. On its own chain it is that exact
 * address; on another chain it is the verified same asset. Either way the route must match: a
 * token that was paid directly is never found as its swap-through-the-router entry.
 */
export function pickedTokenIndex(
  tokens: readonly V6PayTokenOption[],
  chainId: number,
  picked: PickedPayToken,
): number {
  return tokens.findIndex(
    (token) =>
      token.viaRouter === picked.viaRouter &&
      (chainId === picked.chainId
        ? token.token.toLowerCase() === picked.token.toLowerCase()
        : sameAssetAcrossChains(picked, { chainId, token: token.token })),
  );
}

/**
 * Each option's label. Tokens that share a ticker carry their address, so two of them can
 * never be told apart only by position.
 */
export function payTokenLabels(tokens: readonly V6PayTokenOption[]): string[] {
  const count = new Map<string, number>();
  for (const token of tokens) {
    const ticker = token.symbol.trim().toUpperCase();
    count.set(ticker, (count.get(ticker) ?? 0) + 1);
  }
  return tokens.map((token) => {
    if (count.get(token.symbol.trim().toUpperCase()) === 1) return token.symbol;
    const asset = isNativePayToken(token.token) ? token.symbol : `${token.symbol} (${token.token})`;
    return token.viaRouter ? `${asset} via router` : asset;
  });
}
