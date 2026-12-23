"use client";

import { ImageWithFallback } from "@/components/IpfsImage";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { ShopItemLink } from "../shop/ShopItemHere";
import { formatShopAmount, tierDisplayName, useTierMedia } from "../shop/shopLib";
import type { ShopCartItem } from "../ShopCartContext";
import type { suggestShopCart } from "./shopCartSuggestion";
import type { V6PayShop } from "./usePayShop";

/** A pay-card item's artwork frame: 56px square, 64px from 640px, bordered even when empty. */
export const PAY_ITEM_ART_FRAME =
  "flex size-14 shrink-0 items-center justify-center overflow-hidden border border-zinc-200 sm:size-16";

export function ShopUnitPrice({
  price,
  quantity,
  shop,
}: {
  price: bigint;
  quantity: number;
  shop: V6PayShop;
}) {
  return (
    <span className="block wrap-anywhere text-xs tabular-nums text-zinc-500">
      {formatShopAmount(price, shop.pricingDecimals)} {shop.pricingSymbol}
      {quantity > 1 ? " each" : ""}
    </span>
  );
}

export function ShopCartOffer({
  shop,
  chainId,
  items: offered,
  earnedCreditAmount,
  onAdd,
}: {
  shop: V6PayShop;
  chainId: JBChainId;
  /** The offered rows the cart does not hold yet. */
  items: NonNullable<ReturnType<typeof suggestShopCart>>;
  earnedCreditAmount: string | null;
  /** The item's quantity is the offer's whole quantity for its tier, to set in the cart. */
  onAdd: (item: ShopCartItem) => void;
}) {
  const offeredIds = new Set(offered.map((item) => item.tierId));
  const { data: media } = useTierMedia(chainId, {
    ...shop,
    tiers: shop.tiers.filter((tier) => offeredIds.has(tier.id)),
    hasResolver: shop.tiers.some((tier) => tier.resolvedUri),
  });
  const rows = offered.map((row) => {
    const item: ShopCartItem = {
      tierId: BigInt(row.tierId),
      quantity: row.total,
      price: row.price,
      currency: shop.pricingCurrency,
      name: tierDisplayName(media?.[row.tierId], row.tierId),
      imageUri: media?.[row.tierId]?.image,
      hook: shop.hook,
      chainId,
    };
    return (
      <li key={item.tierId.toString()} className="flex min-w-0 items-center gap-2">
        <ShopItemLink
          chainId={chainId}
          tierId={row.tierId}
          hook={shop.hook}
          aria-label={`View ${item.name}`}
          className={`${PAY_ITEM_ART_FRAME} rounded-sm bg-white text-[10px] text-zinc-500`}
        >
          <ImageWithFallback
            src={item.imageUri}
            alt=""
            loading="lazy"
            className="size-full object-contain"
            fallback={`#${item.tierId}`}
          />
        </ShopItemLink>
        <span className="min-w-0 flex-1">
          <ShopItemLink
            chainId={chainId}
            tierId={row.tierId}
            hook={shop.hook}
            className="block wrap-anywhere hover:underline"
          >
            {row.quantity} × {item.name}
          </ShopItemLink>
          <ShopUnitPrice price={row.price} quantity={row.quantity} shop={shop} />
        </span>
        <button
          type="button"
          aria-label={`Add ${item.name}`}
          onClick={() => onAdd(item)}
          className="shrink-0 py-1 pl-2 font-medium underline underline-offset-2"
        >
          Add
        </button>
      </li>
    );
  });
  return (
    <div className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-sm text-zinc-700">
      <p className="font-medium">
        {earnedCreditAmount
          ? `${earnedCreditAmount} in shop credits you could put toward these:`
          : "Paying could also get you"}
      </p>
      <ul className="mt-1 space-y-1">{rows}</ul>
    </div>
  );
}
