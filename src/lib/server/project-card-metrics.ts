import "server-only";

import { usdFromScaled } from "@/app/[slug]/components/v6/extras/projectPayers";
import { participantCountSummary } from "@/app/[slug]/components/v6/owners/accounts/participantsAggregate";
import { ParticipantsOperation } from "@/lib/bendystraw/operations";
import { matchesProjectRef, projectRefsWhere } from "@/lib/bendystraw/projectRefs";
import { PREVIEW_READ, queryBendystraw } from "@/lib/bendystraw/query.server";
import type { SuckerGroupQuery } from "@/lib/bendystraw/types";
import { formatCompact } from "@/lib/number";
import { indexedGroupStatus } from "@/lib/projectIndexStatus";
import { isAddress } from "viem";

type Group = SuckerGroupQuery["suckerGroup"];
// One bounded participant page per rendered PNG. An incomplete page can prove a lower bound.
const OWNER_PAGE_LIMIT = 250;

function paymentVolume(raw: unknown): string | null {
  if (typeof raw !== "bigint" && typeof raw !== "string" && typeof raw !== "number") return null;
  if (typeof raw === "number" && !Number.isSafeInteger(raw)) return null;
  if (!/^\d{1,78}$/u.test(String(raw))) return null;
  const amount = BigInt(String(raw));
  if (amount === 0n) return "$0";
  const usd = usdFromScaled(amount);
  if (usd === null || !Number.isFinite(usd)) return null;
  if (usd < 0.01) return "<$0.01";
  // The compact unit ladder tops out at trillions. Keep extreme values within the card.
  return `$${usd >= 1e15 ? usd.toExponential(2).replace("e+", "e") : formatCompact(usd, 2)}`;
}

export async function getProjectCardMetrics(group: Group, chainId: number, projectId: number) {
  if (!group?.projects || indexedGroupStatus(group, projectId, chainId) !== "available")
    return { volume: null, owners: null };

  const volume = paymentVolume(group.volumeUsd);
  try {
    // Participants on an earlier deployment may still carry a former group ID after a chain was added.
    const refs = group.projects.items.map(({ chainId, projectId, version }) => ({
      chainId,
      projectId,
      version,
    }));
    const where = projectRefsWhere(refs);
    if (!where) return { volume, owners: null };
    const { participants } = await queryBendystraw(
      chainId,
      ParticipantsOperation,
      {
        where: { ...where, balance_gt: "0" },
        orderBy: "balance",
        orderDirection: "desc",
        limit: OWNER_PAGE_LIMIT,
        offset: 0,
      },
      PREVIEW_READ,
    );
    const { items, totalCount } = participants;
    if (
      !Array.isArray(items) ||
      items.length > OWNER_PAGE_LIMIT ||
      !Number.isSafeInteger(totalCount) ||
      totalCount < items.length ||
      (!items.length && totalCount > 0) ||
      items.some(
        (row) =>
          !isAddress(row.address, { strict: false }) ||
          !matchesProjectRef(row, refs) ||
          row.balance == null ||
          BigInt(row.balance) <= 0n,
      )
    )
      return { volume, owners: null };
    const { count, exact } = participantCountSummary(items, totalCount);
    return { volume, owners: `${count.toLocaleString("en-US")}${exact ? "" : "+"}` };
  } catch {
    return { volume, owners: null };
  }
}
