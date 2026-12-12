"use client";

import { EthereumAddress } from "@/components/EthereumAddress";
import { SkeletonLines } from "@/components/ui/skeleton";
import { useViewedAccount } from "@/hooks/useViewedAccount";
import { useAllOwnedShopItems, useAllShopPurchases } from "@/lib/nana/shop";
import { useMemo, useState } from "react";
import { Address } from "viem";
import type { ProjectItem } from "../shared";
import { ShopInventory, TierMedia, tierDisplayName } from "./shopLib";
import { TierMediaPreview } from "./TierMediaPreview";

/**
 * The Customers subtab (juicebox.money parity): You (the connected wallet's
 * owned items, as art), All (customer and sales totals, then each item with its
 * buyers, best sellers first). Purchases themselves show in the Latest feed. Backed by the SDK's indexed shop hooks, which
 * read mint events for the project in context — redemptions surface elsewhere
 * as cash-out events with an item count of 0, so rows without a real tier are
 * filtered out defensively.
 */
export function CustomersSection({
  shop,
  mediaById,
  projects,
}: {
  shop: ShopInventory;
  mediaById: Record<number, TierMedia> | undefined;
  projects: ProjectItem[];
}) {
  const { address } = useViewedAccount();

  const names = useMemo(
    () =>
      Object.fromEntries(
        shop.tiers.map((tier) => [tier.id, tierDisplayName(mediaById?.[tier.id], tier.id)]),
      ) as Record<number, string>,
    [shop.tiers, mediaById],
  );

  const refs = useMemo(
    () => projects.map((project) => ({ chainId: project.chainId, projectId: project.projectId })),
    [projects],
  );
  const owned = useAllOwnedShopItems(refs, address);
  const purchases = useAllShopPurchases(refs);

  // Mint rows only — anything without a real tier/token is a non-purchase
  // artifact (e.g. an indexed redemption) and never counts as a sale.
  const purchaseRows = useMemo(
    () =>
      (purchases.data?.items ?? []).filter((purchase) => purchase.tierId > 0 && !!purchase.tokenId),
    [purchases.data],
  );

  const customers = useMemo(
    () => new Set(purchaseRows.map((purchase) => purchase.beneficiary.toLowerCase())).size,
    [purchaseRows],
  );
  const sold = useMemo(() => soldItems(purchaseRows, names), [purchaseRows, names]);
  const total = purchases.data?.totalCount || purchaseRows.length;

  return (
    <div className="flex flex-col gap-5">
      <section className="bg-melon-50 p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">You</h2>
        {!address ? (
          <p className="mt-2 text-sm text-zinc-500">
            Connect your wallet to see the items you own.
          </p>
        ) : owned.isLoading ? (
          <SkeletonLines lines={2} className="mt-3" />
        ) : owned.isError ||
          ((owned.data?.items.length ?? 0) === 0 &&
            (owned.data?.failedScopes.length ?? 0) === refs.length) ? (
          <p className="mt-2 text-sm text-zinc-600">Couldn&apos;t load your items right now.</p>
        ) : (owned.data?.items.length ?? 0) > 0 ? (
          <>
            <OwnedItems
              items={owned.data!.items}
              total={owned.data!.totalCount || owned.data!.items.length}
              names={names}
              mediaById={mediaById}
            />
            {owned.data!.failedScopes.length > 0 ? (
              <p className="mt-2 text-xs text-amber-700">
                Some chains could not be loaded; this ownership list is partial.
              </p>
            ) : null}
          </>
        ) : (
          <p className="mt-2 text-sm text-zinc-500">
            You don&apos;t own any items from this shop yet.
          </p>
        )}
      </section>

      <section className="bg-melon-50 p-5">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">All</h2>
        {purchases.isLoading ? (
          <SkeletonLines lines={4} className="mt-3" />
        ) : purchases.isError ||
          (purchaseRows.length === 0 &&
            (purchases.data?.failedScopes.length ?? 0) === refs.length) ? (
          <p className="mt-2 text-sm text-zinc-600">Couldn&apos;t load customers right now.</p>
        ) : customers === 0 ? (
          <p className="mt-2 text-sm text-zinc-500">No items have been bought yet.</p>
        ) : (
          <>
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
              <SalesStat value={customers} label={customers === 1 ? "customer" : "customers"} />
              <span aria-hidden className="text-lg text-zinc-300">
                |
              </span>
              <SalesStat value={total} label={total === 1 ? "item sold" : "items sold"} />
            </div>
            <ul className="mt-5 divide-y divide-melon-200">
              {sold.map((item) => (
                <SoldItem key={item.tierId} item={item} media={mediaById?.[item.tierId]} />
              ))}
            </ul>
            {(purchases.data?.failedScopes.length ?? 0) > 0 ? (
              <p className="mt-2 text-xs text-amber-700">
                Some chains could not be loaded; customer totals and item sales are partial.
              </p>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

function tallyItems<T extends { tierId: number }>(
  rows: T[],
  names: Record<number, string>,
): { tierId: number; count: number; label: string }[] {
  const counts = new Map<number, number>();
  for (const row of rows) counts.set(row.tierId, (counts.get(row.tierId) ?? 0) + 1);
  return [...counts.entries()]
    .map(([tierId, count]) => ({
      tierId,
      count,
      label: names[tierId] ?? `Item #${tierId}`,
    }))
    .sort((a, b) => b.count - a.count || a.tierId - b.tierId);
}

/** An item's art, square, with its count as a badge when more than one. */
function ItemThumb({
  media,
  tierId,
  count,
  className,
}: {
  media: TierMedia | undefined;
  tierId: number;
  count?: number;
  className: string;
}) {
  return (
    <span className={`relative block shrink-0 ${className}`}>
      <span
        aria-hidden
        className="block h-full w-full overflow-hidden border border-melon-200 bg-white"
      >
        <TierMediaPreview media={media} tierId={tierId} alt="" />
      </span>
      {count && count > 1 ? (
        <span className="absolute -right-1.5 -top-1.5 bg-zinc-900 px-1.5 py-0.5 text-[11px] font-medium leading-none text-white">
          ×{count}
        </span>
      ) : null}
    </span>
  );
}

function OwnedItems({
  items,
  total,
  names,
  mediaById,
}: {
  items: { tierId: number }[];
  total: number;
  names: Record<number, string>;
  mediaById: Record<number, TierMedia> | undefined;
}) {
  const kinds = tallyItems(items, names);
  return (
    <>
      <p className="mt-1 text-sm text-zinc-600">
        {total.toLocaleString("en-US")} {total === 1 ? "item" : "items"}
        {kinds.length > 1 ? `, ${kinds.length} kinds` : ""}
      </p>
      <ul className="mt-4 grid grid-cols-3 gap-x-4 gap-y-5 sm:grid-cols-4 lg:grid-cols-5">
        {kinds.map((item) => (
          <li key={item.tierId} className="min-w-0">
            <ItemThumb
              media={mediaById?.[item.tierId]}
              tierId={item.tierId}
              count={item.count}
              className="aspect-square w-full"
            />
            <p className="mt-2 line-clamp-2 text-xs font-medium leading-snug text-zinc-900">
              {item.label}
            </p>
          </li>
        ))}
      </ul>
    </>
  );
}

/** A count styled like the header's stats: number, then its label. */
function SalesStat({ value, label }: { value: number; label: string }) {
  return (
    <div className="text-lg">
      <span className="font-medium text-black-500">{value.toLocaleString("en-US")}</span>{" "}
      <span className="text-zinc-500">{label}</span>
    </div>
  );
}

type Buyer = { address: string; count: number };
type SoldItemRow = { tierId: number; label: string; sold: number; buyers: Buyer[] };

/** Sales grouped by item, best sellers first, each with its buyers, most bought first. */
export function soldItems(
  purchases: { tierId: number; beneficiary: string }[],
  names: Record<number, string>,
): SoldItemRow[] {
  const byItem = new Map<number, Map<string, Buyer>>();
  for (const purchase of purchases) {
    let buyers = byItem.get(purchase.tierId);
    if (!buyers) byItem.set(purchase.tierId, (buyers = new Map()));
    const key = purchase.beneficiary.toLowerCase();
    const buyer = buyers.get(key);
    if (buyer) buyer.count += 1;
    else buyers.set(key, { address: purchase.beneficiary, count: 1 });
  }
  return [...byItem.entries()]
    .map(([tierId, buyers]) => {
      const list = [...buyers.values()].sort((a, b) => b.count - a.count);
      return {
        tierId,
        label: names[tierId] ?? `Item #${tierId}`,
        sold: list.reduce((sum, buyer) => sum + buyer.count, 0),
        buyers: list,
      };
    })
    .sort((a, b) => b.sold - a.sold || a.tierId - b.tierId);
}

const BUYERS_SHOWN = 12;

function SoldItem({ item, media }: { item: SoldItemRow; media: TierMedia | undefined }) {
  const [all, setAll] = useState(false);
  const shown = all ? item.buyers : item.buyers.slice(0, BUYERS_SHOWN);
  return (
    <li className="flex gap-4 py-5 first:pt-0 last:pb-0">
      <ItemThumb media={media} tierId={item.tierId} className="size-16 sm:size-20" />
      <div className="min-w-0 flex-1">
        <p className="font-medium text-zinc-900">{item.label}</p>
        <p className="mt-0.5 text-xs text-zinc-500">
          {item.sold.toLocaleString("en-US")} sold
          <span aria-hidden className="mx-2.5 text-zinc-300">
            |
          </span>
          {item.buyers.length.toLocaleString("en-US")}{" "}
          {item.buyers.length === 1 ? "customer" : "customers"}
        </p>
        <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1.5 text-sm">
          {shown.map((buyer) => (
            <li key={buyer.address.toLowerCase()} className="flex items-baseline gap-1">
              <EthereumAddress
                address={buyer.address as Address}
                short
                withEnsName
                className="font-medium"
              />
              {buyer.count > 1 ? (
                <span className="text-xs text-zinc-500">×{buyer.count}</span>
              ) : null}
            </li>
          ))}
          {!all && item.buyers.length > BUYERS_SHOWN ? (
            <li>
              <button
                type="button"
                onClick={() => setAll(true)}
                className="text-sm text-zinc-600 underline underline-offset-2 hover:text-zinc-900"
              >
                +{item.buyers.length - BUYERS_SHOWN} more
              </button>
            </li>
          ) : null}
        </ul>
      </div>
    </li>
  );
}
