"use client";

import { communityItemContribution, splitCommunityTiers } from "@/lib/community-items";
import { useJBChainId } from "@/lib/nana/project";
import { shopItemPath } from "@/lib/shop-item-link";
import { decodeProjectRouteSlug, slugFor } from "@/lib/slug";
import { formatPayAmount } from "@/lib/v6/pay";
import { JBChainId } from "@bananapus/nana-sdk-core";
import { effectiveTierPrice } from "@bananapus/nana-sdk-core/v6";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useProjectNavigation } from "../../../ProjectRouteContext";
import { useTierMedia } from "../shop/shopLib";
import { TierMediaPreview } from "../shop/TierMediaPreview";
import { useShopCart } from "../ShopCartContext";
import { V6PayShop, V6PayShopTier } from "./usePayShop";

/**
 * The compact selectable NFT strip above About. Selecting items feeds the shared shop cart, which the card turns
 * into 721 tier-mint metadata and a synced pay amount. Item art resolves
 * through the same useTierMedia chain (and query cache) as the Shop tab.
 */
export function V6PayShopStrip({
  shop,
  chainId,
  projectId,
  pricingSymbol,
  busy,
  onSelect,
}: {
  shop: V6PayShop;
  chainId: JBChainId;
  projectId: bigint;
  pricingSymbol: string;
  busy: boolean;
  onSelect: () => void;
}) {
  const cart = useShopCart();
  const { slug } = useParams<{ slug: string }>();
  const pageChainId = useJBChainId();
  const router = useRouter();
  const navigate = useProjectNavigation();
  const shopSlug =
    pageChainId === chainId ? (decodeProjectRouteSlug(slug) ?? slug) : slugFor(chainId, projectId);
  const shopHref = shopSlug ? `/${shopSlug}/shop` : undefined;
  const { data: mediaById } = useTierMedia(chainId, shop);

  const quantityOf = (tierId: number) =>
    cart.items.find((i) => Number(i.tierId) === tierId && i.chainId === chainId)?.quantity ?? 0;

  const setTierQuantity = (tier: V6PayShopTier, quantity: number) => {
    onSelect();
    const existing = cart.items.find((i) => Number(i.tierId) === tier.id && i.chainId === chainId);
    if (!existing && quantity > 0) {
      const media = mediaById?.[tier.id];
      cart.add({
        tierId: BigInt(tier.id),
        quantity,
        price: effectiveTierPrice(tier.price, tier.discountPercent),
        currency: shop.pricingCurrency,
        name: media?.name ?? `Item #${tier.id}`,
        imageUri: media?.image,
        hook: shop.hook,
        chainId,
      });
      return;
    }
    cart.setQuantity(BigInt(tier.id), chainId, quantity);
  };

  if (shop.tiers.length === 0) return null;
  const shopRows = splitCommunityTiers(shop.tiers);

  const renderCard = (tier: V6PayShopTier, rank?: number) => {
    const qty = quantityOf(tier.id);
    const soldOut = !tier.unlimited && tier.remaining === 0;
    const cap = tier.unlimited ? 99 : tier.remaining;
    const price = effectiveTierPrice(tier.price, tier.discountPercent);
    const media = mediaById?.[tier.id];
    const name = media?.name ?? `Item #${tier.id}`;
    const itemHref = shopItemPath(chainId, projectId, tier.id, shop.hook);
    const generated = rank != null ? communityItemContribution(tier) : 0n;
    return (
      <div
        key={tier.id}
        data-nft-checkout-tier={tier.id}
        className={`relative w-32 shrink-0 overflow-hidden border bg-white text-center transition sm:w-36 ${
          qty > 0 ? "border-teal-500" : "border-zinc-200 hover:border-teal-300"
        } ${soldOut ? "opacity-40" : ""}`}
      >
        {rank != null ? (
          <span className="pointer-events-none absolute left-1.5 top-1.5 z-10 rounded-full bg-white/90 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-zinc-900 shadow-sm">
            #{rank}
          </span>
        ) : null}
        {qty > 0 ? (
          <span className="absolute right-1.5 top-1.5 z-10 flex h-5 min-w-5 items-center justify-center rounded-full bg-teal-500 px-1 text-[10px] font-medium text-melon-950">
            {qty}
          </span>
        ) : null}
        <div className="relative aspect-square w-full overflow-hidden">
          <TierMediaPreview media={media} tierId={tier.id} alt={name} />
          <button
            type="button"
            onClick={() => {
              if (soldOut || qty > 0) return;
              setTierQuantity(tier, 1);
            }}
            disabled={busy || soldOut}
            className="absolute inset-0 w-full disabled:cursor-not-allowed"
            title={soldOut ? `${name} is sold out` : `Add ${name} to cart`}
          />
        </div>
        <Link
          href={itemHref}
          prefetch={false}
          onNavigate={(event) => {
            event.preventDefault();
            navigate(() => router.push(itemHref, { scroll: false }), itemHref);
          }}
          className="block truncate px-2 py-1 text-xs font-medium underline-offset-2 hover:underline"
        >
          {name}
        </Link>
        {soldOut ? (
          <p className="px-2 pb-2 text-[10px] text-zinc-500">Sold out</p>
        ) : qty === 0 ? (
          <button
            type="button"
            onClick={() => setTierQuantity(tier, 1)}
            disabled={busy}
            className="w-full px-2 pb-2 text-[11px] text-zinc-600 hover:text-zinc-900"
          >
            {formatPayAmount(price, shop.pricingDecimals)} {pricingSymbol}
          </button>
        ) : (
          <div className="flex items-center justify-center gap-1.5 px-2 pb-2">
            <button
              type="button"
              onClick={() => setTierQuantity(tier, qty - 1)}
              disabled={busy}
              aria-label={`Remove one ${name}`}
              className="flex h-5 w-5 items-center justify-center rounded-full border border-zinc-300 text-xs text-zinc-700 disabled:opacity-40"
            >
              −
            </button>
            <span className="min-w-4 text-center text-xs tabular-nums">{qty}</span>
            <button
              type="button"
              onClick={() => setTierQuantity(tier, Math.min(cap, qty + 1))}
              disabled={busy || qty >= cap}
              aria-label={`Add one ${name}`}
              className="flex h-5 w-5 items-center justify-center rounded-full border border-zinc-300 text-xs text-zinc-700 disabled:opacity-40"
            >
              +
            </button>
          </div>
        )}
        {generated > 0n ? (
          <>
            <hr aria-hidden className="mx-auto w-1/3 border-zinc-100" />
            <p className="truncate px-2 pb-2 pt-1.5 text-[11px] tabular-nums text-zinc-500">
              {formatPayAmount(generated, shop.pricingDecimals)} {pricingSymbol} generated
            </p>
          </>
        ) : null}
      </div>
    );
  };

  return (
    <section aria-label="Shop">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-base font-semibold text-zinc-700">Shop</h3>
        {shopHref && (
          <Link
            href={shopHref}
            aria-label="View all shop items"
            prefetch={false}
            onNavigate={(event) => {
              event.preventDefault();
              navigate(() => router.push(shopHref, { scroll: false }), shopHref);
            }}
            className="text-sm underline underline-offset-2"
          >
            See all
          </Link>
        )}
      </div>
      {shopRows.own.length > 0 ? (
        <div className="flex gap-2 overflow-x-auto pb-2">
          {shopRows.own.slice(0, 12).map((tier) => renderCard(tier))}
        </div>
      ) : null}
      {shopRows.community.length > 0 ? (
        <>
          <div className="mb-2 mt-2 flex items-center justify-between">
            <h4 className="text-sm font-medium text-zinc-600">Community items</h4>
            {shopHref && (
              <Link
                href={`${shopHref}?add=item`}
                prefetch={false}
                onNavigate={(event) => {
                  event.preventDefault();
                  const href = `${shopHref}?add=item`;
                  navigate(() => router.push(href, { scroll: false }), href);
                }}
                className="text-sm underline underline-offset-2"
              >
                + Add an item
              </Link>
            )}
          </div>
          <div className="flex gap-2 overflow-x-auto pb-2">
            {shopRows.community.slice(0, 12).map((tier, index) => renderCard(tier, index + 1))}
          </div>
        </>
      ) : null}
    </section>
  );
}
