"use client";

import { ImageWithFallback } from "@/components/IpfsImage";
import type { V6PayTokenOption } from "@/lib/v6/pay";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { formatUnits } from "viem";
import { formatShopAmount, tierDisplayName, useTierMedia } from "../shop/shopLib";
import type { ShopCartItem } from "../ShopCartContext";
import { SHOP_CREDIT_NOTE, type remainingShopOffer } from "./shopCartSuggestion";
import type { V6PayShop } from "./usePayShop";

/** A pay-card item's artwork frame: 56px square, 64px from 640px, bordered even when empty. */
export const PAY_ITEM_ART_FRAME =
  "flex size-14 shrink-0 items-center justify-center overflow-hidden border border-zinc-200 sm:size-16";

const ADD_CLASS = "shrink-0 py-1 pl-2 font-medium underline underline-offset-2";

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
  token,
  items: offered,
  remainder,
  onAdd,
}: {
  shop: V6PayShop;
  chainId: JBChainId;
  token: V6PayTokenOption;
  /** The offered rows the cart does not hold yet. */
  items: NonNullable<ReturnType<typeof remainingShopOffer>>;
  /** What the typed payment leaves once every offered item is in the cart. */
  remainder: bigint;
  /** Each item's quantity is the offer's whole quantity for its tier, to set in the cart. */
  onAdd: (items: ShopCartItem[]) => void;
}) {
  const offeredIds = new Set(offered.map((item) => item.tierId));
  const { data: media } = useTierMedia(chainId, {
    ...shop,
    tiers: shop.tiers.filter((tier) => offeredIds.has(tier.id)),
    hasResolver: shop.tiers.some((tier) => tier.resolvedUri),
  });
  const cartItem = ({ tierId, total, price }: (typeof offered)[number]): ShopCartItem => ({
    tierId: BigInt(tierId),
    quantity: total,
    price,
    currency: shop.pricingCurrency,
    name: tierDisplayName(media?.[tierId], tierId),
    imageUri: media?.[tierId]?.image,
    hook: shop.hook,
    chainId,
  });
  const rows = offered.map((row) => {
    const item = cartItem(row);
    return (
      <li key={item.tierId.toString()} className="flex min-w-0 items-center gap-2">
        <span
          aria-hidden="true"
          className={`${PAY_ITEM_ART_FRAME} rounded-sm bg-white text-[10px] text-zinc-500`}
        >
          <ImageWithFallback
            src={item.imageUri}
            alt=""
            loading="lazy"
            className="size-full object-contain"
            fallback={`#${item.tierId}`}
          />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block wrap-anywhere">
            {row.quantity} × {item.name}
          </span>
          <ShopUnitPrice price={row.price} quantity={row.quantity} shop={shop} />
        </span>
        <button
          type="button"
          aria-label={`Add ${item.name}`}
          onClick={() => onAdd([item])}
          className={ADD_CLASS}
        >
          Add
        </button>
      </li>
    );
  });
  return (
    <div className="w-full border-b border-zinc-200 bg-zinc-100 px-4 py-2 text-sm text-zinc-700">
      <p className="font-medium">Paying could get you</p>
      <ul className="mt-1 space-y-1">{rows}</ul>
      {remainder > 0n && (
        <p className="mt-1 text-xs text-zinc-600">
          Additional project payment after adding all: {formatUnits(remainder, token.decimals)}{" "}
          {token.symbol}. {SHOP_CREDIT_NOTE}
        </p>
      )}
      <div className="flex justify-end">
        <button type="button" onClick={() => onAdd(offered.map(cartItem))} className={ADD_CLASS}>
          Add all
        </button>
      </div>
    </div>
  );
}
