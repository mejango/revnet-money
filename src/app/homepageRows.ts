import { mergeCrossChainActivityGroups } from "@bananapus/nana-sdk-core";
import {
  crossChainAmount,
  foldSameTxActivities,
  mapActivityEvents,
  type ActivityEventItem,
} from "./[slug]/components/ActivityFeed/mapActivityEvents";
import { payRoles, type RolePart } from "./[slug]/components/ActivityFeed/payRoles";
import type { HomepageRawActivity } from "./getHomepageActivity";
import { homepageRowKey } from "./homepageActivityRows";

// Pure: the server counts these rows to cut a page, and the feed draws them.

type HomepageActivity = ReturnType<typeof mapActivityEvents>[number];

function description(event: HomepageActivity, symbol: string) {
  switch (event.type) {
    case "in":
      // Acquisitions read "bought <amount> <token> <source>". Buyback-routed
      // pays issue nothing themselves — "bought 0" would misread.
      return event.tokenCount && event.tokenCount !== "0"
        ? `bought ${event.tokenCount} ${symbol} from issuance`
        : "paid in";
    case "out":
      return `cashed out ${event.tokenCount} ${symbol}`;
    case "addToBalance":
      return "added to balance";
    case "swapBuy":
      return `bought ${event.tokenCount} ${symbol} via the buyback pool`;
    case "swapSell":
      return `sold ${event.tokenCount} ${symbol} via the buyback pool`;
    case "issuance":
      return `bought ${event.tokenCount} ${symbol} from issuance`;
    case "swap":
      return `swapped ${event.tokenCount} ${symbol} via the buyback pool`;
    case "payout":
      return "sent payouts";
    case "bridgeSend":
      return `sending ${event.tokenCount} ${symbol} to ${event.detail}`;
    case "rulesetQueued":
      return "reconfigured the revnet";
    case "projectCreate":
      return "created the revnet";
    case "buybackPool":
      return "set the buyback pool";
    default:
      return event.type === "autoIssue"
        ? `auto-issued ${event.tokenCount} ${symbol}`
        : "updated the revnet";
  }
}

/**
 * One sentence for a row and its same-tx companions: "bought … via the buyback
 * pool". Each of several pays carries its own roles after its fragment.
 */
export function combinedDescription(
  event: HomepageActivity,
  symbol: string,
  leg: (entry: HomepageActivity) => RolePart[],
): RolePart[] {
  // A zero-issuance pay's "paid in" adds nothing next to the amount + "in"
  // tag — it contributes no fragment when other actions exist, unless it is
  // the only place its roles can be said.
  const entries = [event, ...(event.also ?? [])];
  const visible =
    entries.length > 1
      ? entries.filter(
          (entry) =>
            !(entry.type === "in" && (!entry.tokenCount || entry.tokenCount === "0")) ||
            leg(entry).length > 0,
        )
      : entries;
  const fragments = (visible.length ? visible : entries).map((entry): RolePart[] => {
    const roles = leg(entry);
    return roles.length
      ? [description(entry, symbol), ", ", ...roles]
      : [description(entry, symbol)];
  });
  return fragments.flatMap((fragment, index) =>
    index === 0
      ? fragment
      : [
          fragments.length === 2 ? " and " : index === fragments.length - 1 ? ", and " : ", ",
          ...fragment,
        ],
  );
}

/**
 * The home feed's rows from its events: one per transaction and project, with the
 * same action on a revnet's other chains folded in and every transaction kept.
 */
export function homepageRows(events: HomepageRawActivity[]) {
  const mappedById = new Map(
    mapActivityEvents(events as ActivityEventItem[], (event) => ({
      tokenSymbol: event.project?.tokenSymbol,
      decimals: event.project?.decimals,
      denominateInUsd: false,
    })).map((event) => [event.id, event]),
  );

  // One line item per transaction (per project): fold same-tx rows together.
  const eventGroups: HomepageRawActivity[][] = [];
  {
    const groups = new Map<string, HomepageRawActivity[]>();
    for (const event of events) {
      const key = homepageRowKey(event);
      const group = groups.get(key);
      if (group) group.push(event);
      else {
        const fresh = [event];
        groups.set(key, fresh);
        eventGroups.push(fresh);
      }
    }
  }

  // One row per action: the same action on a revnet's other chains folds in, every transaction kept,
  // and its amount is every chain's added up.
  const byTx = new Map<string, HomepageActivity>();
  const rows = mergeCrossChainActivityGroups(
    eventGroups.flatMap((group) => {
      const event = group[0];
      const project = event.project;
      const activities = group
        .map((member) => mappedById.get(member.id))
        .filter((activity): activity is HomepageActivity => !!activity);
      if (!project || !activities.length) return [];
      const activity = foldSameTxActivities(activities);
      byTx.set(`${event.chainId}:${event.txHash}`, activity);
      // The project ERC-20's ticker. `project.tokenSymbol` names the ACCOUNTING
      // token (ETH, USDC) — labelling a project-token count with it reads as
      // "bought 23.29 ETH" for a revnet that issues MARKEE.
      const symbol = event.tokenTicker?.replace(/^\$+/, "") ?? "tokens";
      // A pay names its verified roles; any other row leads with its actor
      // and adds the roles of a pay folded under it.
      const roles = payRoles(activity);
      const said = (parts: RolePart[]) =>
        parts.map((part) =>
          typeof part === "string" ? part : (part.label ?? part.address.toLowerCase()),
        );
      return [
        {
          value: { event, project, activities, activity, symbol, roles },
          // What the row says, for one revnet: rows of two revnets never fold.
          signature: JSON.stringify([
            project.suckerGroupId ?? `${event.chainId}:${project.projectId}`,
            activity.type,
            activity.beneficiary.toLowerCase(),
            activity.baseAmount,
            activity.baseTokenSymbol,
            said(roles.row),
            said(combinedDescription(activity, symbol, roles.leg)),
          ]),
          chainId: event.chainId,
          txHash: event.txHash,
          timestamp: event.timestamp,
        },
      ];
    }),
  );
  return rows.map((row) =>
    row.chains.length > 1
      ? {
          ...row,
          value: {
            ...row.value,
            activity: crossChainAmount(
              row.value.activity,
              row.chains.map(
                (chain) => byTx.get(`${chain.chainId}:${chain.txHash}`) ?? row.value.activity,
              ),
            ),
          },
        }
      : row,
  );
}

/** How many rows the home feed draws from these events: what a page is cut by. */
export const countHomepageRows = (events: HomepageRawActivity[]) => homepageRows(events).length;
