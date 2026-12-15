"use client";

import { ProfilesProvider } from "@/components/ProfilesContext";
import { ActivityFeedSkeleton } from "@/components/loading/LoadingSkeletons";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { ChevronDown } from "@/components/ui/icons";
import { useCompleteActivityEvents } from "@/hooks/useCompleteBendystrawLists";
import { useLoadOnReach } from "@/hooks/useLoadOnReach";
import { useNarrowScreen } from "@/hooks/useNarrowScreen";
import { parseActivityLink } from "@/lib/activity-link";
import type { SuckerGroupQuery } from "@/lib/bendystraw/types";
import { useEffect, useState } from "react";
import { ProjectTabIcon } from "../ProjectTabIcon";
import { ActivityItem, type ActivityEvent } from "./ActivityItem";
import { PendingRoutingPayments } from "./PendingRoutingPayments";
import {
  groupCrossChainPoolEvents,
  groupSameTxEvents,
  isProjectFeedActivityEvent,
  mapActivityEvents,
  projectFeedTokenContext,
} from "./mapActivityEvents";
import { displayedAddresses } from "./payRoles";

type Project = NonNullable<
  NonNullable<SuckerGroupQuery["suckerGroup"]>["projects"]
>["items"][number];

interface Props {
  suckerGroupId: string;
  projects: Project[];
}

const INITIAL_ITEMS = 10;
const LOAD_MORE_COUNT = 5;

type ActivityCategory =
  | "pay"
  | "addToBalance"
  | "cashOut"
  | "tokenMint"
  | "autoIssue"
  | "tokenDeploy"
  | "projectCreate"
  | "ownershipTransfer"
  | "ruleset"
  | "payout"
  | "buybackSwap"
  | "buybackPool"
  | "reserved"
  | "bridge"
  | "bridgeClaim"
  | "borrowLoan"
  | "repayLoan"
  | "liquidateLoan";

const ACTIVITY_CATEGORY_LABELS: Record<ActivityCategory, string> = {
  pay: "Payments",
  addToBalance: "Add to balance",
  cashOut: "Cash outs",
  tokenMint: "Token mints",
  autoIssue: "Auto-issuance",
  tokenDeploy: "Token deploys",
  projectCreate: "Project creation",
  ownershipTransfer: "Ownership transfers",
  ruleset: "Ruleset changes",
  payout: "Payouts",
  buybackSwap: "Buyback swaps",
  buybackPool: "Buyback pools",
  reserved: "Splits",
  bridge: "Bridge sends",
  bridgeClaim: "Bridge claims",
  borrowLoan: "Loans",
  repayLoan: "Loan repayments",
  liquidateLoan: "Liquidations",
};

export function activityCategory(event: ActivityEvent): ActivityCategory | null {
  switch (event.type) {
    case "in":
    case "signal":
    case "mintNft":
      return "pay";
    case "out":
      return "cashOut";
    case "addToBalance":
      return "addToBalance";
    case "mint":
    case "issuance":
      return "tokenMint";
    case "autoIssue":
      return "autoIssue";
    case "deployErc20":
      return "tokenDeploy";
    case "projectCreate":
      return "projectCreate";
    case "projectTransfer":
      return "ownershipTransfer";
    case "rulesetQueued":
      return "ruleset";
    case "payout":
      return "payout";
    case "swapBuy":
    case "swapSell":
    case "swap":
      return "buybackSwap";
    case "buybackPool":
      return "buybackPool";
    case "reserved":
    case "reservedSplit":
      return "reserved";
    case "bridgeSend":
      return "bridge";
    case "bridgeClaim":
    case "borrowLoan":
    case "repayLoan":
    case "liquidateLoan":
      return event.type;
    case "operatorPermissionsSet":
      return null;
  }
}

function ActivityTypeFilter({
  categories,
  selected,
  onChange,
}: {
  categories: ActivityCategory[];
  selected: Set<ActivityCategory> | null;
  onChange: (next: Set<ActivityCategory> | null) => void;
}) {
  if (categories.length < 2) return null;
  const selectedLabel =
    selected === null
      ? "All"
      : selected.size === 1
        ? ACTIVITY_CATEGORY_LABELS[[...selected][0]]
        : `${selected.size} events`;

  const toggle = (category: ActivityCategory) => {
    const next = selected === null ? new Set(categories) : new Set(selected);
    if (next.has(category)) next.delete(category);
    else next.add(category);
    onChange(next.size === categories.length ? null : next);
  };

  return (
    <details className="group relative z-20">
      <summary className="flex min-h-11 cursor-pointer list-none select-none items-center gap-2 text-sm text-zinc-600 transition-colors hover:text-zinc-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 [&::-webkit-details-marker]:hidden">
        <span>{selectedLabel}</span>
        <ChevronDown
          aria-hidden="true"
          className="h-4 w-4 shrink-0 opacity-60 transition-transform group-open:rotate-180"
        />
      </summary>
      <div className="absolute right-0 top-full mt-1 min-w-56 border border-teal-300 bg-teal-50 p-2 shadow-lg">
        <label className="flex cursor-pointer items-center gap-2 border-b border-teal-200 px-1 py-2 text-sm text-zinc-600">
          <input
            type="checkbox"
            checked={selected === null}
            onChange={() => onChange(selected === null ? new Set() : null)}
          />
          All
        </label>
        {categories.map((category) => (
          <label
            key={category}
            className="flex cursor-pointer items-center gap-2 px-1 py-2 text-sm text-zinc-600"
          >
            <input
              type="checkbox"
              checked={selected === null || selected.has(category)}
              onChange={() => toggle(category)}
            />
            {ACTIVITY_CATEGORY_LABELS[category]}
          </label>
        ))}
      </div>
    </details>
  );
}

/**
 * A shared row's link (`?activity=`) opens that row over the page. The feed already
 * holds every event, so the row is found there. Closing drops the link from the
 * address, so a reload shows the plain page.
 */
function SharedActivity({
  row,
  status,
  onClose,
}: {
  row: ActivityEvent | undefined;
  status: "loading" | "failed" | "ready";
  onClose: () => void;
}) {
  const close = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete("activity");
    window.history.replaceState(window.history.state, "", url);
    onClose();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent className="max-w-xl">
        <DialogTitle className="pr-6 text-xl">Activity</DialogTitle>
        {row ? (
          <ActivityItem event={row} />
        ) : status === "loading" ? (
          <p role="status" className="text-sm text-zinc-500">
            Loading…
          </p>
        ) : status === "failed" ? (
          <p className="text-sm text-red-700">Could not load this activity. Try again later.</p>
        ) : (
          <p className="text-sm text-zinc-700">This activity isn’t part of this project.</p>
        )}
      </DialogContent>
    </Dialog>
  );
}

export function ActivityFeed({ suckerGroupId, projects }: Props) {
  const [sharedLink, setSharedLink] = useState<ReturnType<typeof parseActivityLink>>(null);
  useEffect(() => {
    setSharedLink(parseActivityLink(new URLSearchParams(window.location.search).get("activity")));
  }, []);
  const [visibleCount, setVisibleCount] = useState(INITIAL_ITEMS);
  const [selectedCategories, setSelectedCategories] = useState<Set<ActivityCategory> | null>(null);
  const { data, isLoading, isError } = useCompleteActivityEvents(
    {
      orderBy: "timestamp",
      orderDirection: "desc",
      where: { suckerGroupId },
    },
    Number(projects[0]?.chainId ?? 1),
    Boolean(suckerGroupId),
  );

  const items = data ?? [];

  // Token amounts when every chain shares one accounting-token kind; indexed
  // USD when the sucker group's chains disagree (ecosystem convention).
  const events = mapActivityEvents(
    items.filter(isProjectFeedActivityEvent),
    projectFeedTokenContext(projects),
  );

  const categories: ActivityCategory[] = [];
  events.forEach((event) => {
    const category = activityCategory(event);
    if (category && !categories.includes(category)) categories.push(category);
  });
  // Filter by category first, then collapse same-tx rows — filtering to one
  // category still surfaces that category's own fragment on its own row.
  const filteredEvents = groupCrossChainPoolEvents(
    groupSameTxEvents(
      events.filter((event) => {
        const category = activityCategory(event);
        return selectedCategories === null || (!!category && selectedCategories.has(category));
      }),
    ),
  );
  const visibleEvents = filteredEvents.slice(0, visibleCount);
  const hasMore = filteredEvents.length > visibleCount;
  const phone = useNarrowScreen();
  const showMore = () => setVisibleCount((prev) => prev + LOAD_MORE_COUNT);
  const loadOnReach = useLoadOnReach<HTMLButtonElement>(showMore, phone && hasMore, visibleCount);
  const sharedRow = sharedLink
    ? groupSameTxEvents(events).find(
        (event) =>
          event.chainId === sharedLink.chainId && event.txHash.toLowerCase() === sharedLink.txHash,
      )
    : undefined;
  const addresses = displayedAddresses(sharedRow ? [...visibleEvents, sharedRow] : visibleEvents);
  const activityRows = visibleEvents.map((event) => <ActivityItem key={event.id} event={event} />);

  return (
    <div className="mt-6 min-[801px]:flex min-[801px]:grow min-[801px]:flex-col">
      <PendingRoutingPayments
        key={projects
          .map(({ chainId, projectId, version }) => `${chainId}:${projectId}:${version}`)
          .sort()
          .join(",")}
        projects={projects.map(({ chainId, projectId, version }) => ({
          chainId,
          projectId,
          version,
        }))}
      />
      <div className="mb-2 flex items-center justify-between gap-3">
        {/* Same voice as the project tabs — the icon and type the Latest tab
            uses when the feed collapses into the tab bar. */}
        <h3 className="flex items-center gap-2 text-base font-medium uppercase">
          <ProjectTabIcon label="Activity" />
          Latest
        </h3>
        <ActivityTypeFilter
          categories={categories}
          selected={selectedCategories}
          onChange={(next) => {
            setSelectedCategories(next);
            setVisibleCount(INITIAL_ITEMS);
          }}
        />
      </div>
      <ProfilesProvider addresses={addresses}>
        {sharedLink ? (
          <SharedActivity
            row={sharedRow}
            status={!suckerGroupId || isError ? "failed" : isLoading ? "loading" : "ready"}
            onClose={() => setSharedLink(null)}
          />
        ) : null}
        {/* Phones show the feed as the whole Latest tab: it is part of the page and shows more at its end. */}
        <div data-activity-rows className="pr-1 min-[801px]:grow min-[801px]:overflow-y-auto">
          {!suckerGroupId || isError ? (
            <p className="py-4 text-center text-sm text-red-700">
              Activity is temporarily unavailable. Try again shortly.
            </p>
          ) : visibleEvents.length > 0 ? (
            <div className="relative flex flex-col">
              {activityRows.slice(0, INITIAL_ITEMS)}
              {/* Keep the initial page's natural height on desktop. Additional rows scroll inside it
                  or the space made available by a taller project tab. */}
              {activityRows.length > INITIAL_ITEMS && (
                <div className="flex flex-col min-[801px]:absolute min-[801px]:inset-x-0 min-[801px]:top-full">
                  {activityRows.slice(INITIAL_ITEMS)}
                </div>
              )}
            </div>
          ) : (
            <div className={isLoading ? "py-2" : "py-4 text-center"}>
              {isLoading ? (
                <ActivityFeedSkeleton />
              ) : (
                <p className="text-sm text-zinc-500">
                  {events.length ? "No activity matches this filter." : "No activity yet"}
                </p>
              )}
            </div>
          )}
        </div>

        {hasMore && (
          // Phones show the next rows on reaching the end; the button is for desktop.
          <button
            ref={loadOnReach}
            data-activity-more
            onClick={showMore}
            className="mt-3 min-h-8 self-start text-xs font-medium text-zinc-500 underline underline-offset-2 hover:text-zinc-900 max-[800px]:invisible"
          >
            More activity
          </button>
        )}
      </ProfilesProvider>
    </div>
  );
}
