import "server-only";

import {
  activityTitleParts,
  activityTitleText,
} from "@/app/[slug]/components/ActivityFeed/activityTitle";
import {
  groupSameTxEvents,
  isProjectFeedActivityEvent,
  mapActivityEvents,
  projectFeedTokenContext,
  truncateAddress,
} from "@/app/[slug]/components/ActivityFeed/mapActivityEvents";
import { getPreviewProject, getProject } from "@/app/[slug]/getProject";
import { getPreviewSuckerGroup, getSuckerGroup } from "@/app/[slug]/getSuckerGroup";
import { ActivityEventsOperation } from "@/lib/bendystraw/operations";
import { PREVIEW_READ, queryBendystraw } from "@/lib/bendystraw/query.server";
import { memoMedia } from "@/lib/memo-media";
import type { JBChainId } from "@bananapus/nana-sdk-core";
import { getShopItemPreview } from "./shop-item-preview";

/**
 * A shared feed row as text for crawlers and its card. A purchase leads with what was
 * bought ("Bought Hat", "By x for 0.01 ETH"); anything else with the title slot
 * ("0.01 ETH in", "By x"). The picture is the note's, else the bought item's, else none:
 * the project's logo would read as an item nobody bought.
 * Null when the project has no feed row in that transaction; throws when the indexer fails.
 */
export async function getActivityPreview(
  projectChainId: number,
  projectId: number,
  link: { chainId: number; txHash: string },
  { card = false }: { card?: boolean } = {},
) {
  const project = await (card ? getPreviewProject : getProject)(projectId, projectChainId);
  if (!project?.suckerGroupId) return null;
  const [group, data] = await Promise.all([
    (card ? getPreviewSuckerGroup : getSuckerGroup)(
      project.suckerGroupId,
      projectChainId,
      projectId,
    ),
    queryBendystraw(
      link.chainId,
      ActivityEventsOperation,
      {
        where: { suckerGroupId: project.suckerGroupId, chainId: link.chainId, txHash: link.txHash },
        limit: 50,
      },
      card ? PREVIEW_READ : {},
    ),
  ]);
  const row = groupSameTxEvents(
    mapActivityEvents(
      data.activityEvents.items.filter(isProjectFeedActivityEvent),
      projectFeedTokenContext(group?.projects?.items ?? [{ ...project, chainId: projectChainId }]),
    ),
  )[0];
  if (!row) return null;

  const symbol = project.tokenSymbol ?? "tokens";
  const entries = [row, ...(row.also ?? [])];
  const pay = entries.find((entry) => entry.type === "in" || entry.type === "signal");
  const lead = pay?.attribution?.lead;
  const actor =
    lead?.kind === "payer" || lead?.kind === "via" ? lead.address : (pay ?? row).beneficiary;
  const note = memoMedia(row.memo ?? "");
  const mints = entries.flatMap((entry) => (entry.type === "mintNft" && entry.item ? [entry] : []));
  const first = mints[0];
  const item = first?.item
    ? await getShopItemPreview(
        first.chainId as JBChainId,
        BigInt(first.item.projectId),
        first.item.tierId,
        first.item.hook,
      ).catch(() => null)
    : null;
  const { amount } = activityTitleParts(row, symbol);
  const name = item
    ? `${item.name}${mints.length > 1 ? ` and ${mints.length - 1} more` : ""}`
    : null;
  return {
    projectName: project.name?.trim() || `Project #${projectId}`,
    title: name ? `Bought ${name}` : activityTitleText(row, symbol),
    // A purchase's card sets "Bought" apart from what was bought.
    label: name ? ("Bought" as const) : null,
    name,
    by: actor ? `By ${truncateAddress(actor)}${item && amount ? ` for ${amount}` : ""}` : null,
    note: note.text || null,
    pictureUri: note.mediaUri ?? item?.image ?? null,
  };
}
