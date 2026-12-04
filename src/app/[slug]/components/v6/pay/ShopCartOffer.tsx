"use client";

import type { V6PayTokenOption } from "@/lib/v6/pay";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { formatUnits } from "viem";
import { tierDisplayName, useTierMedia } from "../shop/shopLib";
import type { ShopCartItem } from "../ShopCartContext";
import { SHOP_CREDIT_NOTE, type suggestShopCart } from "./shopCartSuggestion";
import type { V6PayShop } from "./usePayShop";

export function ShopCartOffer({
  shop,
  chainId,
  token,
  suggestion,
  onAdd,
}: {
  shop: V6PayShop;
  chainId: JBChainId;
  token: V6PayTokenOption;
  suggestion: NonNullable<ReturnType<typeof suggestShopCart>>;
  onAdd: (items: ShopCartItem[]) => void;
}) {
  const selectedIds = new Set(suggestion.items.map((item) => item.tierId));
  const { data: media } = useTierMedia(chainId, {
    ...shop,
    tiers: shop.tiers.filter((tier) => selectedIds.has(tier.id)),
    hasResolver: shop.tiers.some((tier) => tier.resolvedUri),
  });
  const items = suggestion.items.map(({ tierId, quantity, price }) => ({
    tierId: BigInt(tierId),
    quantity,
    price,
    currency: shop.pricingCurrency,
    name: tierDisplayName(media?.[tierId], tierId),
    imageUri: media?.[tierId]?.image,
    hook: shop.hook,
    chainId,
  }));
  return (
    <div className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-sm">
      {items.length > 3 ? (
        <details className="text-zinc-700">
          <summary className="cursor-pointer">
            {items.reduce((count, item) => count + item.quantity, 0)} suggested items
          </summary>
          <ul className="mt-1">
            {items.map((item) => (
              <li key={item.tierId.toString()}>
                {item.quantity} × {item.name}
              </li>
            ))}
          </ul>
        </details>
      ) : (
        <p className="text-zinc-700">
          {items.map((item) => `${item.quantity} × ${item.name}`).join(", ")}
        </p>
      )}
      {suggestion.remainder > 0n && (
        <p className="mt-1 text-xs text-zinc-600">
          Additional project payment: {formatUnits(suggestion.remainder, token.decimals)}{" "}
          {token.symbol}. {SHOP_CREDIT_NOTE}
        </p>
      )}
      <button
        type="button"
        onClick={() => onAdd(items)}
        className="mt-1 font-medium underline underline-offset-2"
      >
        Add suggested items
      </button>
    </div>
  );
}
