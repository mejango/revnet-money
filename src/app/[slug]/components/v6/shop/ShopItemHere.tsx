"use client";

import { COMMUNITY_CATEGORY, splitCommunityTiers } from "@/lib/community-items";
import { parseShopItemHook, parseShopItemId, shopItemPath } from "@/lib/shop-item-link";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams, useSelectedLayoutSegment } from "next/navigation";
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  type ComponentProps,
  type MouseEvent,
  type PropsWithChildren,
} from "react";
import type { ProjectItem } from "../shared";
import { useShopInventory, useTierMedia } from "./shopLib";

const TierDetailModal = dynamic(
  () => import("./TierDetailModal").then((module) => module.TierDetailModal),
  { ssr: false },
);

type ItemLink = { chainId: number; tierId: number; hook: string };
type Here = {
  projects: ProjectItem[];
  open(event: MouseEvent<HTMLAnchorElement>, item: ItemLink): void;
};

const ShopItemsHere = createContext<Here | undefined>(undefined);

/**
 * A link to a shop item. On the item's own project page it opens the item over
 * the tab the visitor is on. Elsewhere, and for another chain's deployment, it
 * navigates to that shop. `projectId` is needed only away from a project page.
 */
export function ShopItemLink({
  chainId,
  projectId,
  tierId,
  hook,
  children,
  ...anchor
}: ItemLink & { projectId?: bigint | number } & Omit<ComponentProps<typeof Link>, "href">) {
  const here = useContext(ShopItemsHere);
  const project = projectId ?? here?.projects.find((entry) => entry.chainId === chainId)?.projectId;
  // No shop to link to: the same box, unlinked.
  if (project === undefined) return <span className={anchor.className}>{children}</span>;
  return (
    <Link
      {...anchor}
      href={shopItemPath(chainId, project, tierId, hook)}
      onClick={(event) => here?.open(event, { chainId, tierId, hook })}
    >
      {children}
    </Link>
  );
}

/** Around a project's page: its item links open here, and an item named in the address shows over any tab. */
export function ShopItemHere({
  chainId,
  projectId,
  projects,
  children,
}: PropsWithChildren<{ chainId: JBChainId; projectId: bigint; projects: ProjectItem[] }>) {
  const open = useCallback<Here["open"]>(
    (event, item) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
        return;
      if (item.chainId !== chainId) return;
      event.preventDefault();
      const url = new URL(window.location.href);
      url.searchParams.set("item", String(item.tierId));
      url.searchParams.set("hook", item.hook.toLowerCase());
      window.history.pushState(null, "", url);
    },
    [chainId],
  );
  const here = useMemo(() => ({ projects, open }), [projects, open]);
  return (
    <ShopItemsHere.Provider value={here}>
      {children}
      <Suspense fallback={null}>
        <LinkedItem chainId={chainId} projectId={projectId} projects={projects} />
      </Suspense>
    </ShopItemsHere.Provider>
  );
}

/** The Shop tab's inventory shows its own linked item, with the actions of whoever manages it. */
function LinkedItem(props: { chainId: JBChainId; projectId: bigint; projects: ProjectItem[] }) {
  const searchParams = useSearchParams();
  const segment = useSelectedLayoutSegment();
  // One item and one collection, as the Shop tab reads them: a repeated value names nothing.
  const one = (name: string) =>
    searchParams.getAll(name).length === 1 ? searchParams.get(name) : null;
  const tierId = parseShopItemId(one("item"));
  const hook = parseShopItemHook(one("hook"));
  const inventory = segment === "shop" && searchParams.get("subtab") !== "customers";
  if (inventory || tierId === null || !hook) return null;
  return <LinkedItemDetail {...props} tierId={tierId} hook={hook} />;
}

function closeItemHere() {
  const url = new URL(window.location.href);
  url.searchParams.delete("item");
  url.searchParams.delete("hook");
  window.history.replaceState(null, "", url);
}

function LinkedItemDetail({
  chainId,
  projectId,
  projects,
  tierId,
  hook,
}: {
  chainId: JBChainId;
  projectId: bigint;
  projects: ProjectItem[];
  tierId: number;
  hook: string;
}) {
  const inventory = useShopInventory(chainId, projectId);
  const shop = inventory.data;
  const media = useTierMedia(chainId, shop).data;
  const tier =
    shop?.hook.toLowerCase() === hook ? shop.tiers.find((entry) => entry.id === tierId) : undefined;
  // An item the shop no longer lists (a kept cart row, an old link) leaves the address as it was.
  const missing = !tier && !inventory.isLoading;
  useEffect(() => {
    if (missing) closeItemHere();
  }, [missing]);
  if (!shop || !tier) return null;
  return (
    <TierDetailModal
      shop={shop}
      chainId={chainId}
      projects={projects}
      sharePath={shopItemPath(chainId, projectId, tier.id, shop.hook)}
      tier={tier}
      communityRank={
        tier.category === COMMUNITY_CATEGORY
          ? splitCommunityTiers(shop.tiers).community.findIndex((entry) => entry.id === tier.id) +
              1 || undefined
          : undefined
      }
      media={media?.[tier.id]}
      onClose={closeItemHere}
    />
  );
}
