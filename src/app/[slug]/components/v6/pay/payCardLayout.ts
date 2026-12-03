import { V6PayMode, V6PayTokenOption } from "@/lib/v6/pay";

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

/**
 * Where a picked token sits in a re-resolved list. Addresses differ across chains, so a token
 * absent by key is looked for by symbol. -1 when this list does not have it.
 */
export function pickedTokenIndex(
  tokens: readonly V6PayTokenOption[],
  key: string,
  symbol: string,
  keyOf: (token: V6PayTokenOption) => string,
): number {
  const byKey = tokens.findIndex((token) => keyOf(token) === key);
  return byKey >= 0 ? byKey : tokens.findIndex((token) => token.symbol === symbol);
}
