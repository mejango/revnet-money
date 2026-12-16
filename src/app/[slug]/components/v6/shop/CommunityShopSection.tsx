"use client";

import { COMMUNITY_STATUS_KEY, communityOpen, communitySwitchable } from "@/lib/community-items";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { useQuery } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { useEffect, useState, type ReactNode } from "react";
import type { Address, PublicClient } from "viem";
import { usePublicClient } from "wagmi";

import type { ProjectItem } from "../shared";

const PostCommunityItemModal = dynamic(
  () => import("./CommunityItemModals").then((module) => module.PostCommunityItemModal),
  { ssr: false },
);
const CommunitySettingsModal = dynamic(
  () => import("./CommunityItemModals").then((module) => module.CommunitySettingsModal),
  { ssr: false },
);

const linkClass =
  "text-sm font-medium text-teal-700 underline decoration-teal-400 underline-offset-4 hover:text-teal-900";

/** Items anyone added, apart from the shop's own, ranked by contribution with post and settings controls. */
export function CommunityShopSection<T extends { id: number }>({
  chainId,
  projectId,
  isRevnet,
  canPost,
  projects,
  shop,
  tiers,
  viewer,
  renderTier,
}: {
  chainId: JBChainId;
  projectId: bigint;
  isRevnet: boolean;
  /** True only when payments on this chain currently mint from this collection. */
  canPost: boolean;
  /** Linked project deployments for multichain posting. */
  projects?: ProjectItem[];
  shop: {
    hook: Address;
    pricing: { currency: number; decimals: number; symbol: string };
    preventOverspending: boolean;
  };
  tiers: readonly T[];
  /** The account the tab is shown for; its own authority decides the settings switch. */
  viewer: Address | undefined;
  renderTier: (tier: T, index: number) => ReactNode;
}) {
  const publicClient = usePublicClient({ chainId }) as PublicClient | undefined;
  const { data: status } = useQuery({
    queryKey: [COMMUNITY_STATUS_KEY, chainId, shop.hook, viewer],
    enabled: !!publicClient,
    staleTime: 60_000,
    queryFn: async () =>
      (await import("@/lib/community-items-calls")).readCommunityStatus(publicClient!, {
        chainId,
        projectId,
        hook: shop.hook,
        viewer,
      }),
  });
  const [dialog, setDialog] = useState<"post" | "settings" | null>(null);
  // Overview's "+ Add an item" lands here with ?add=item. The request is spent once read, so a
  // reload or Back doesn't open the dialog again.
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("add") !== "item") return;
    url.searchParams.delete("add");
    window.history.replaceState(window.history.state, "", url);
    setDialog("post");
  }, []);
  const open = communityOpen(status);
  const postable = open && canPost;
  const switchable = communitySwitchable(status, isRevnet);
  if (!tiers.length && !postable && !switchable) return null;
  const ref = { chainId, projectId, hook: shop.hook, pricing: shop.pricing };

  return (
    <section aria-label="Community items" className="bg-melon-50 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-5 gap-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-zinc-500">
          Community items
        </h2>
        <div className="flex gap-x-5">
          {postable ? (
            <button type="button" onClick={() => setDialog("post")} className={linkClass}>
              + Add an item
            </button>
          ) : null}
          {switchable ? (
            <button type="button" onClick={() => setDialog("settings")} className={linkClass}>
              {open ? "Settings" : "Turn on"}
            </button>
          ) : null}
        </div>
      </div>
      {tiers.length ? (
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3">{tiers.map(renderTier)}</div>
      ) : (
        <p className="mt-3 text-sm text-zinc-500">
          {postable ? "Anyone can add an item here." : "Let anyone add items to this shop."}
        </p>
      )}
      {dialog === "post" && status && postable ? (
        <PostCommunityItemModal
          shop={ref}
          status={status}
          preventOverspending={shop.preventOverspending}
          projects={projects}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog === "settings" && status ? (
        <CommunitySettingsModal
          shop={ref}
          status={status}
          isRevnet={isRevnet}
          projects={projects}
          onClose={() => setDialog(null)}
        />
      ) : null}
    </section>
  );
}
