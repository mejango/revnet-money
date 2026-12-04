"use client";

import { ImageWithFallback } from "@/components/IpfsImage";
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
  const rows = items.map((item) => (
    <li key={item.tierId.toString()} className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden="true"
        className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-white text-[10px] text-zinc-500"
      >
        <ImageWithFallback
          src={item.imageUri}
          alt=""
          loading="lazy"
          className="size-full object-contain"
          fallback={`#${item.tierId}`}
        />
      </span>
      <span className="min-w-0 wrap-anywhere">
        {item.quantity} × {item.name}
      </span>
    </li>
  ));
  return (
    <div className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-sm text-zinc-700">
      <p className="font-medium">Paying this could get you</p>
      <ul className="mt-1 space-y-1">{rows.slice(0, 3)}</ul>
      {rows.length > 3 && (
        <details className="mt-1">
          <summary className="cursor-pointer">Show {rows.length - 3} more</summary>
          <ul className="mt-1 space-y-1">{rows.slice(3)}</ul>
        </details>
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
        Add
      </button>
    </div>
  );
}
